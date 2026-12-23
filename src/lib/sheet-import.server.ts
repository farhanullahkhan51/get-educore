import type { AssistantAction } from "@/lib/assistant-types";
import { stageAction } from "@/lib/assistant-actions.server";
import type { AssistantContext } from "@/lib/assistant-tools.server";
import {
  IMPORT_ACTION, SHEET_FIELDS, SHEET_KINDS, buildRows, detectSheet, finishMapping, kindFromHint, needsHelp, parseCsv, sheetCsvUrl,
  type Detection, type ModelMapping, type SheetKind, type SheetLink,
} from "@/lib/sheet-import";

// Reads a spreadsheet for the assistant and puts its rows on one card. Nothing is saved here:
// the card goes through the same confirm step, permission checks and defaults as a single change.

/** Asks the school's own Google key one question; an empty answer means it could not help and the fixed rules are used alone. */
export type Ask = (prompt: string) => Promise<string>;
export interface SheetSource { name: string; rows?: string[][]; link?: SheetLink }
const MAX_BYTES = 3_000_000;
const PRIVATE = 'I could not open this Google Sheet: Google says it is not shared or the link is wrong. In Google Sheets press Share and set "Anyone with the link" to Viewer, then send the link again — or download it (File → Download → Excel) and attach the file here.';

/** Downloads a shared Google Sheet as plain rows. Only Google's own address is ever requested. */
export async function fetchSheet(link: SheetLink): Promise<{ name?: string; rows?: string[][]; error?: string }> {
  const res = await fetch(sheetCsvUrl(link), { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) return { error: "Google Sheets did not answer. Please try again in a minute." };
  if (!res.ok || !/csv/i.test(res.headers.get("content-type") ?? "")) return { error: PRIVATE };
  const text = await res.text();
  if (text.length > MAX_BYTES) return { error: "This sheet is too large to read in one go. Split it into sheets of up to 300 rows." };
  const file = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get("content-disposition") ?? "")?.[1];
  let name = "Google Sheet";
  try { if (file) name = decodeURIComponent(file).replace(/\.csv$/i, "").slice(0, 120) || name; } catch { /* keep the plain name */ }
  return { name, rows: parseCsv(text) };
}

function json(text: string): Record<string, unknown> | null {
  const from = text.indexOf("{"), to = text.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  try { const v: unknown = JSON.parse(text.slice(from, to + 1)); return v && typeof v === "object" ? (v as Record<string, unknown>) : null; } catch { return null; }
}

async function askMapping(ask: Ask, grid: string[][], d: Detection, known: SheetKind | null, hint: string): Promise<ModelMapping | null> {
  const kinds = (known ? [known] : [...SHEET_KINDS]).map((k) => `- ${k}: ${SHEET_FIELDS[k].map((f) => `${f.key} (${f.label}${f.req ? ", required" : ""})`).join(", ")}`).join("\n");
  const samples = grid.slice(d.headerRow + 1, d.headerRow + 5);
  const cols = d.headers.map((h, i) => `${i}: ${h || "(no heading)"} | ${samples.map((r) => (r[i] ?? "").trim().slice(0, 40)).filter(Boolean).join("; ")}`).join("\n");
  const answer = await ask(`You match spreadsheet columns to the fields of a Pakistani school management system. Headings and values may be in English, Urdu or Roman Urdu.
Record types and their fields:
${kinds}
${known ? `This sheet holds ${known}.` : "Decide which one record type this sheet holds."}${hint ? `\nThe user wrote: "${hint.slice(0, 300)}"` : ""}
Columns (index: heading | sample values):
${cols}
Return only JSON: {"kind":"<record type>","columns":{"<column index>":"<field key>"}}. List only columns that clearly are one of the fields, use each field once, and never guess.`);
  return answer ? json(answer) : null;
}

async function importOne(c: AssistantContext, name: string, grid: string[][], hint: string, hintKind: SheetKind | null, ask: Ask): Promise<{ action?: AssistantAction; error?: string }> {
  const d = detectSheet(grid);
  if (!d) return { error: "The sheet is empty." };
  const known = hintKind ?? (d.certain ? d.best : null);
  const model = needsHelp(d, hintKind) ? await askMapping(ask, grid, d, known, hint) : null;
  const { mapping, error } = finishMapping(d, hintKind, model);
  if (!mapping) return { error: error ?? "The sheet could not be read." };
  const built = buildRows(grid, mapping);
  if (!built.rows.length) return { error: `No rows could be read. ${built.problems.slice(0, 5).join(" ")}`.trim() };
  const staged = await stageAction(c, IMPORT_ACTION, { kind: mapping.kind, source: name, rows: built.rows });
  if (!staged.action) return { error: staged.error ?? "The rows could not be prepared." };
  const skipped = [...built.problems, ...(staged.action.skipped ?? [])];
  const notes = [...staged.action.notes];
  if (mapping.unused.length) notes.push(`Columns not used: ${mapping.unused.slice(0, 12).join(", ")}.`);
  if (built.truncated) notes.push("Only the first 300 rows are on this card. Send the rest as another sheet.");
  return { action: { ...staged.action, notes, ...(skipped.length ? { skipped } : {}) } };
}

/** Every sheet becomes one card (or one plain reason why it could not be read). */
export async function importSheets(c: AssistantContext, sources: SheetSource[], hint: string, ask: Ask): Promise<{ reply: string; actions: AssistantAction[] }> {
  const urdu = /[\u0600-\u06ff]/.test(hint);
  const hintKind = kindFromHint(hint);
  const actions: AssistantAction[] = [], lines: string[] = [];
  for (const s of sources.slice(0, 5)) {
    let name = s.name, grid = s.rows;
    if (!grid && s.link) {
      const got = await fetchSheet(s.link);
      if (!got.rows) { lines.push(got.error ?? PRIVATE); continue; }
      grid = got.rows; name = got.name ?? name;
    }
    const r = await importOne(c, name, (grid ?? []).slice(0, 400), hint, hintKind, ask);
    if (!r.action) { lines.push(`**${name}**: ${r.error ?? "could not be read."}`); continue; }
    actions.push(r.action);
    const left = r.action.skipped?.length ?? 0;
    lines.push(urdu
      ? `**${name}** پڑھ لی گئی: ${r.action.title}۔${left ? ` ${left} قطاریں شامل نہیں ہیں، وجہ کارڈ پر درج ہے۔` : ""} کارڈ دیکھ کر "Confirm & Save" دبائیں؛ اس سے پہلے کچھ محفوظ نہیں ہوگا۔`
      : `I read **${name}**: ${r.action.title}.${left ? ` ${left} ${left === 1 ? "row is" : "rows are"} left out, with the reason on the card.` : ""} Check the card and press Confirm & Save — nothing is saved before that.`);
  }
  return { reply: lines.join("\n\n"), actions };
}
