import type { SupabaseClient } from "@supabase/supabase-js";
import { generateText, tool, type ModelMessage } from "ai";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import type { AssistantAction, AssistantCard, AssistantError, AssistantResult, VoiceResult } from "@/lib/assistant-types";
import { isAction, stageAction } from "@/lib/assistant-actions.server";
import { buildAssistantTools, loadAssistantContext } from "@/lib/assistant-tools.server";
import { checkTenantCap, createAssistantProvider, getGeminiKey, recordUsage, withGoogleModels, type UsageFeature } from "@/lib/ai-provider.server";
import { hasHindiScript } from "@/lib/assistant-history";
import { SHEET_KINDS, sheetLink, type SheetInput } from "@/lib/sheet-import";
import { importSheets, type Ask } from "@/lib/sheet-import.server";

// The assistant always works through the signed-in user's own database session, so school, role and campus
// rules decide what it can see. Changes are only prepared here (assistant-actions.server.ts) and saved after the user confirms.
// Google AI Studio is the only provider: when every Google model is busy the turn stops, it never moves to a paid one.
type Db = SupabaseClient<Database>;
type Row = Record<string, unknown>;
interface ChatMsg { role: "user" | "assistant"; content: string }
interface LooseTool { description?: string; inputSchema: z.ZodType; execute?: (input: unknown, options: unknown) => Promise<unknown> }
type Part = { type: "text"; text: string } | { type: "file"; data: string; mediaType: string };

const MAX_ROUNDS = 8;
const MODEL_TIMEOUT_MS = 20_000;
const VOICE_TIMEOUT_MS = 20_000;
const NO_SPEECH = "[silence]";
const SHEET_TOOL = "import_sheet";

/** Too many requests, an overloaded model or no answer in time all mean "try again in a minute". */
function providerError(error: unknown): AssistantError {
  const status = error && typeof error === "object" && "statusCode" in error ? Number(error.statusCode) : 0;
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  return status === 429 || status === 503 || name === "TimeoutError" || name === "AbortError" ? "busy" : "failed";
}

class Meter {
  input = 0; output = 0; model = "";
  add(model: string, usage: { inputTokens?: number | undefined; outputTokens?: number | undefined }) {
    this.model = model; this.input += usage.inputTokens ?? 0; this.output += usage.outputTokens ?? 0;
  }
  async save(tenantId: string | null, userId: string, feature: UsageFeature) {
    if (this.model) await recordUsage({ tenantId, userId, feature, model: this.model, inputTokens: this.input, outputTokens: this.output });
  }
}

/** One Google call outside the chat loop, trying the model list in order. */
async function generate(key: string, parts: Part[], meter: Meter): Promise<string> {
  const { value, model } = await withGoogleModels((id) => generateText({
    model: createAssistantProvider(key)(id), temperature: 0, maxRetries: 0, abortSignal: AbortSignal.timeout(VOICE_TIMEOUT_MS),
    messages: [{ role: "user", content: parts }],
  }));
  meter.add(model, value.usage);
  return value.text.trim();
}

/** Urdu and English only: text that came out in Hindi letters is rewritten in Urdu script. Null when that fails. */
async function urduOnly(key: string, text: string, meter: Meter): Promise<string | null> {
  if (!hasHindiScript(text)) return text;
  const fixed = await generate(key, [{ type: "text", text: `The text below is Urdu that was wrongly written in Devanagari (Hindi) letters. Write the same words in Urdu script, using Arabic letters like "آج کتنے طلبہ حاضر ہیں". Do not write Urdu words in Latin letters and never use Devanagari letters. Leave words that are already in English letters, and all numbers, exactly as they are. Return only the rewritten text.\n\n${text}` }], meter).catch(() => "");
  return fixed && !hasHindiScript(fixed) ? fixed : null;
}

/** Writes down a recorded question. The recording goes straight to Google and is not stored. */
export async function transcribeVoice(db: Db, userId: string, audio: string, mime: string, lang: "en" | "ur"): Promise<VoiceResult> {
  const key = getGeminiKey();
  if (!key) return { text: "", error: "not_configured" };
  const { tenantId } = await loadAssistantContext(db, userId);
  if (!(await checkTenantCap(db, tenantId)).allowed) return { text: "", error: "limit" };
  const prompt = `Write down this voice note word for word. The speaker works at a Pakistani school or college and speaks only Urdu, English or a mix of the two; ${lang === "ur" ? "Urdu" : "English"} is most likely.
The speaker never speaks Hindi: anything that sounds like Hindi is Urdu. Write Urdu only in Urdu script (Arabic letters, like "آج کتنے طلبہ حاضر ہیں") and never in Devanagari (Hindi) letters. Write English in English letters, with numbers in Western digits.
Expect words such as student, class, section, fee, challan, defaulter, attendance, admission, inquiry, campus, teacher, staff, marks, result, certificate and Pakistani names.
Return only the spoken words: no translation, no notes. If there is no clear speech, return exactly ${NO_SPEECH}`;
  const meter = new Meter();
  try {
    const heard = await generate(key, [{ type: "text", text: prompt }, { type: "file", data: audio, mediaType: mime }], meter);
    if (heard.includes(NO_SPEECH)) return { text: "" };
    const text = await urduOnly(key, heard, meter);
    return text === null ? { text: "", error: "failed" } : { text: text.slice(0, 4000) };
  } catch (error) {
    return { text: "", error: providerError(error) };
  } finally {
    await meter.save(tenantId, userId, "voice");
  }
}

function systemPrompt(school: string, today: string): string {
  return `You are the school assistant inside ${school}'s school management system. Today is ${today} (Pakistan time). Money is in Pakistani rupees (Rs).
Rules:
- Answer only from the tools' results. Never invent numbers, names or records. If nothing matches, say so.
- Always call a tool for anything about system data, even if you answered a similar question before: data changes every minute.
- You only see and change what the signed-in user is allowed to. If something looks missing, say it may be outside their access rather than that it does not exist.
- Reply in the user's language: Urdu in Urdu script when they write or speak Urdu, English otherwise. Keep numbers, student IDs and record numbers in Western digits.
- Use only Urdu (in Urdu script) or English. Never write Hindi or Devanagari letters; treat a question that looks like Hindi as Urdu and answer in Urdu script.
- Be brief. Use a small table for several records. When more than one student matches, list them briefly and ask which one to open.
- You can prepare changes with the action tools (every tool whose name starts with create_, update_, delete_, add_, assign_, issue_, record_, mark_, publish_, revoke_, set_, reset_ or undo_): students, staff, payroll, programs, classes, sections, courses, inquiries, fee structures, challans, payments, scholarships, attendance, assessments, marks, report cards, certificates and screen layouts. An action tool never saves anything: it puts a card in front of the user, who must check it and press "Confirm & Save". After calling one, say in one short sentence what is ready and ask them to confirm on the card.
- Never say something was saved, added, changed, issued, recorded or deleted unless the conversation has a line starting with "✅". If the user says yes or confirm in words, tell them to press the button on the card.
- When an action tool returns an error, or the conversation has a line starting with "❌", do not try again with a value you made up (a class, name or amount the user never gave): tell the user what is missing or was not found, and ask.
- Call an action tool as soon as you have the required details. Pass details the user did not give as an empty string (or 0 for numbers); never invent guardian names, phone numbers, email addresses, notes, sources, dates, amounts or record numbers, and never fill a detail with an example value. Ask one short question only when a required detail is missing or a tool says several records match.
- Before preparing something that belongs to a class, section, course, program or campus, use list_academic_structure, search_students or search_staff to find the exact record the user meant.
- Give tools class, person and campus names in English letters, even when the user wrote or spoke Urdu.
- When a request needs several changes, prepare each one. If one depends on another being saved first, prepare the first and say the next one follows after they confirm.
- A Google Sheets link or an attached spreadsheet is read by the system itself and shown as one card with all its rows. Use ${SHEET_TOOL} only to read a link from earlier in the conversation again, for example as another kind of record.
- Dates: read "2026/07", "2026-07", "07/2026" or "July 26" as the month July 2026 and say it back in words. Pass a month to fees_summary as YYYY-MM.
- Say "marks" rather than "GPA" when talking about results.
- Undo: when the user says "undo" or "take it back", call list_undoable_changes, say in one line what will be reverted, then call undo_change (an empty change_id is the most recent).
- Screen layout: when the user wants a screen arranged differently, call list_module_layout_options first, then set_module_layout with supported values only; default to scope "personal".
- For changes no action tool covers (users, branding, billing, expenses, timetable edits), explain which screen to use.`;
}

/** One assistant turn. sheets: an attached spreadsheet, read in the person's browser. */
export async function runAssistant(db: Db, userId: string, history: ChatMsg[], opt: { sheets?: SheetInput[] } = {}): Promise<AssistantResult> {
  const key = getGeminiKey();
  if (!key) return { reply: "", cards: [], error: "not_configured" };
  const ctx = await loadAssistantContext(db, userId);
  if (!(await checkTenantCap(db, ctx.tenantId)).allowed) return { reply: "", cards: [], error: "limit" };
  const meter = new Meter();
  const askModel: Ask = (prompt) => generate(key, [{ type: "text", text: prompt }], meter).catch(() => "");
  try {
    // A spreadsheet (attached, or a Google Sheets link in the newest message) is read by fixed rules, not left to the model to retype.
    const last = history[history.length - 1];
    const link = last?.role === "user" ? sheetLink(last.content) : null;
    if (opt.sheets?.length || link) {
      const sources = opt.sheets?.length ? opt.sheets : link ? [{ name: "Google Sheet", link }] : [];
      const r = await importSheets(ctx, sources, last?.content ?? "", askModel);
      return { reply: r.reply, cards: [], actions: r.actions };
    }

    const all = buildAssistantTools(ctx) as unknown as Record<string, LooseTool>;
    // The model only ever gets the tools' descriptions: every call comes back here to be run or staged.
    const offered = {
      ...Object.fromEntries(Object.entries(all).map(([name, t]) => [name, tool({ description: t.description ?? name, inputSchema: t.inputSchema })])),
      [SHEET_TOOL]: tool({
        description: "Read a Google Sheets link from earlier in this conversation again and put its rows on one card to confirm. Give kind only when the user said what the rows are.",
        inputSchema: z.object({ url: z.string(), kind: z.enum(["auto", ...SHEET_KINDS]).describe("What the rows are, or auto to work it out from the sheet.") }),
      }),
    };
    const { data: tenant } = ctx.tenantId ? await db.from("tenants").select("name").eq("id", ctx.tenantId).maybeSingle() : { data: null };
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
    const system = systemPrompt(tenant?.name ?? "the school", today);
    const messages: ModelMessage[] = history.map((m) => ({ role: m.role, content: m.content }));
    let cards: AssistantCard[] = [];
    const actions: AssistantAction[] = [];
    let modelIdx = 0;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      // A model that hangs or is overloaded counts as unavailable: the next Google model in the list is tried.
      const { value: step, model, index } = await withGoogleModels((id) => generateText({
        model: createAssistantProvider(key)(id), system, messages, tools: offered, maxRetries: 0, abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      }), modelIdx);
      modelIdx = index;
      meter.add(model, step.usage);
      if (!step.toolCalls.length) {
        const reply = step.text;
        return { reply: (await urduOnly(key, reply, meter)) ?? reply, cards, actions };
      }
      messages.push(...step.response.messages); // passed back unchanged so Google's own call metadata stays attached
      const answered = new Set(step.response.messages.flatMap((m) => (m.role === "tool" ? m.content.map((p) => ("toolCallId" in p ? p.toolCallId : "")) : [])));
      const results: { type: "tool-result"; toolCallId: string; toolName: string; output: { type: "json"; value: never } }[] = [];
      for (const call of step.toolCalls) {
        if (answered.has(call.toolCallId)) continue; // a call with unreadable details already got its error
        let result: unknown;
        try {
          const args = (call.input ?? {}) as Row;
          if (isAction(call.toolName)) {
            const staged = await stageAction(ctx, call.toolName, args);
            const same = staged.action && actions.some((x) => x.action === staged.action?.action && x.args === staged.action?.args);
            if (staged.action && !same) actions.push(staged.action);
            result = staged.action
              ? { prepared: true, saved: false, card: { title: staged.action.title, details: staged.action.fields, notes: staged.action.notes }, next: "Tell the user to check the card and press Confirm & Save." }
              : { error: staged.error, next: "Retry only to correct the format of a value the user gave. Never guess a missing or unknown value: tell the user what is missing or was not found and ask." };
          } else if (call.toolName === SHEET_TOOL) {
            const again = sheetLink(String(args["url"] ?? ""));
            if (!again) result = { error: "This is not a Google Sheets link. Ask the user for the link or the file." };
            else {
              const r = await importSheets(ctx, [{ name: "Google Sheet", link: again }], args["kind"] === "auto" ? "" : String(args["kind"] ?? "").replace("_", " "), askModel);
              actions.push(...r.actions);
              result = { prepared: r.actions.length > 0, saved: false, summary: r.reply, next: r.actions.length ? "Tell the user to check the card and press Confirm & Save." : "Tell the user why it could not be read." };
            }
          } else {
            const t = all[call.toolName];
            result = t?.execute ? await t.execute(args, { toolCallId: call.toolCallId, messages: [] }) : { error: "Unknown tool." };
            if (call.toolName === "search_students") {
              const rows = Array.isArray(result) ? (result as Row[]) : [];
              cards = rows.length > 1 && rows.length <= 15
                ? rows.map((r) => ({ no: String(r["student_code"] ?? ""), name: `${String(r["first_name"] ?? "")} ${String(r["last_name"] ?? "")}`.trim(),
                    detail: [r["grade"], r["guardian_name"]].filter(Boolean).map(String).join(" · "), status: String(r["status"] ?? "") }))
                : [];
            }
          }
        } catch (e) {
          result = { error: e instanceof Error ? e.message : "Tool failed" };
        }
        results.push({ type: "tool-result", toolCallId: call.toolCallId, toolName: call.toolName, output: { type: "json", value: JSON.parse(JSON.stringify(result ?? null)) as never } });
      }
      if (results.length) messages.push({ role: "tool", content: results });
    }
    // The rounds ran out after a card was prepared: show the card rather than an error.
    return actions.length ? { reply: "", cards: [], actions } : { reply: "", cards: [], error: "failed" };
  } catch (error) {
    console.error("[assistant] turn failed", error);
    return { reply: "", cards: [], error: providerError(error) };
  } finally {
    await meter.save(ctx.tenantId, userId, "chat");
  }
}
