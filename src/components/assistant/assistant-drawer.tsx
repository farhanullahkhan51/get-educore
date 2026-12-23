import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bot, Check, ExternalLink, FileSpreadsheet, History, Mic, Paperclip, Plus, Printer, Send, Square, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { askAssistant, confirmAssistantAction, transcribeAssistantVoice } from "@/lib/assistant.functions";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { ActionLink, AssistantAction, AssistantCard } from "@/lib/assistant-types";
import { useTenant } from "@/lib/tenant-context";
import { cardReply } from "@/lib/assistant-reply";
import { IMPORT_ACTION, importCount, joinImport, splitImport, type SheetInput } from "@/lib/sheet-import";
import { readSheetFile } from "@/lib/sheet-file";

// The answer formatter is fetched only when the first answer is shown.
const Markdown = lazy(() => import("./assistant-markdown"));

interface Past { id: string | null; title: string; at: string; count: number }
// A prepared change waits on its card until the person confirms or cancels it.
interface Staged extends AssistantAction { state: "pending" | "saving" | "done" | "cancelled" | "failed"; result?: string; link?: ActionLink; unsaved?: string[] }
interface Attached { name: string; sheets: SheetInput[] }
interface Msg { role: "user" | "assistant"; content: string; cards?: AssistantCard[]; actions?: Staged[] }

/** Opens the browser's print box for one answer, where it can be printed or saved as a PDF. */
function printAnswer(body: Element, company: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument, win = frame.contentWindow;
  if (!doc || !win) { frame.remove(); return; }
  const stamp = new Date().toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" });
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title></title><style>body{font:13px/1.5 system-ui,sans-serif;color:#111;margin:24px}h1{font-size:18px;margin:0}small{color:#555}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #999;padding:4px 8px;text-align:left}th{background:#eee}</style></head><body><h1></h1><small></small><hr><div dir="auto"></div></body></html>`);
  doc.close();
  doc.title = company;
  doc.querySelector("h1")!.textContent = company;
  doc.querySelector("small")!.textContent = stamp;
  doc.querySelector("div")!.innerHTML = body.innerHTML;
  win.onafterprint = () => frame.remove();
  win.focus(); win.print();
}
type Lang = "en" | "ur";

const MIC_BLOCKED = "The microphone is blocked. Allow microphone access for this site in your browser (the icon beside the address bar), or open the app in its own browser tab, then tap the microphone again.";
const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: MIC_BLOCKED, SecurityError: MIC_BLOCKED,
  NotFoundError: "No microphone was found. Please connect one and try again.",
  NotReadableError: "The microphone is being used by another app. Close it and try again.",
};
const NOT_HEARD = "I didn't hear anything. Tap the microphone and speak again.";
const SILENCE_MS = 2000; // a pause this long after speaking ends the question
const NO_SPEECH_MS = 8000; // give up when nobody speaks at all
const MAX_RECORD_MS = 60_000;
const LOUD = 0.02; // microphone level that counts as speech
const HISTORY_LISTED = 500; // questions read to build the list of past conversations
const CHAT_SHOWN = 200; // messages shown when a past conversation is opened
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

const ERRORS: Record<string, string> = {
  not_configured: "The assistant is not connected yet. The system owner needs to add the AI key first.",
  busy: "The AI service is busy right now. Please try again in a minute.",
  failed: "The assistant could not answer this time. Please try again.",
  limit: "Your institution has reached its monthly AI allowance. Please contact your administrator.",
};

export function AssistantDrawer() {
  const { tenant } = useTenant();
  const school = tenant?.name ?? "EduCore";
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [voice, setVoice] = useState<"idle" | "recording" | "transcribing">("idle");
  const [secs, setSecs] = useState(0);
  const [view, setView] = useState<"chat" | "history">("chat");
  const [past, setPast] = useState<Past[] | null>(null);
  const [attached, setAttached] = useState<Attached | null>(null); // a spreadsheet waiting to go with the next message
  const fileRef = useRef<HTMLInputElement>(null);
  const convRef = useRef(""); // the conversation new messages are saved under
  const cancelRef = useRef(false); // a recording stopped by closing or starting over is thrown away
  const recRef = useRef<MediaRecorder | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const msgsRef = useRef<Msg[]>([]);
  msgsRef.current = msgs;
  const ask = useServerFn(askAssistant);
  const transcribe = useServerFn(transcribeAssistantVoice);
  const confirmFn = useServerFn(confirmAssistantAction);
  const say = (content: string) => setMsgs((m) => [...m, { role: "assistant", content }]);
  // Questions and real answers are kept per person, so the conversation is still there after closing or reloading.
  const keep = (m: Msg, conv: string) => {
    void supabase.from("assistant_messages").insert({ conversation_id: conv, role: m.role, content: m.content.slice(0, 60000), cards: (m.cards ?? []) as unknown as NonNullable<Json> })
      .then(({ error }) => { if (error) console.error("assistant history not saved", error.message); });
  };
  const { mutate, isPending, reset } = useMutation({
    mutationFn: (v: { conv: string; history: Msg[]; sheets?: SheetInput[] }) => ask({ data: { messages: v.history.map(({ role, content }) => ({ role, content })), ...(v.sheets ? { sheets: v.sheets } : {}) } }),
    // An answer that arrives after the person moved to another chat is still saved with its own conversation.
    onSuccess: (r, v) => {
      const here = v.conv === convRef.current;
      const staged = (r.actions ?? []).map((a): Staged => ({ ...a, state: "pending" }));
      if (r.error || (!r.reply && !staged.length)) { if (here) say(r.error ? ERRORS[r.error] ?? ERRORS["failed"]! : "No answer."); return; }
      const reply: Msg = { role: "assistant", content: r.reply || "Please check the details below and confirm.", cards: r.cards, ...(staged.length ? { actions: staged } : {}) };
      if (here) setMsgs((m) => [...m, reply]);
      keep(reply, v.conv);
    },
    onError: (_e, v) => { if (v.conv === convRef.current) say(ERRORS["failed"]!); },
  });
  const heard = useMutation({
    mutationFn: async (blob: Blob) => transcribe({ data: { audio: await toBase64(blob), mime: (blob.type.split(";")[0] || "audio/webm") as "audio/webm", lang } }),
    onSuccess: (r) => { if (r.error) say(ERRORS[r.error] ?? ERRORS["failed"]!); else if (r.text) send(r.text); else say(NOT_HEARD); },
    onError: () => say("I could not understand the recording. Please try again or type your question."),
    onSettled: () => setVoice("idle"),
  });

  const setAction = (id: string, patch: Partial<Staged>) =>
    setMsgs((list) => list.map((m) => (m.actions?.some((a) => a.id === id) ? { ...m, actions: m.actions.map((a) => (a.id === id ? { ...a, ...patch } : a)) } : m)));
  // The outcome is added to the chat (and kept) so the assistant knows what was really saved.
  const outcome = (content: string, conv: string) => {
    const m: Msg = { role: "assistant", content };
    if (conv === convRef.current) setMsgs((list) => [...list, m]);
    keep(m, conv);
  };
  // A sheet is saved a few rows at a time, so a long one cannot time out halfway through a single request.
  async function confirmImport(a: Staged) {
    const conv = convRef.current;
    const parts = splitImport(a.args), total = importCount(a.args);
    let saved = 0, link: ActionLink | undefined;
    const unsaved = new Set<string>();
    for (const [i, part] of parts.entries()) {
      setAction(a.id, { state: "saving", result: `Saving… ${saved} of ${total} done` });
      const r = await confirmFn({ data: { action: a.action, args: part } }).catch(() => null);
      if (!r) {
        // The rows not sent yet stay on the card for "Try again".
        setAction(a.id, { state: "failed", args: joinImport(parts.slice(i)), result: `${saved} saved so far. The connection dropped, so the rest is not saved. Some of the next ${importCount(part)} rows may already be in: check the list before pressing Try again.` });
        if (saved) outcome(`✅ ${saved} of ${total} rows saved (${a.title}). The rest is not saved yet.`, conv);
        return;
      }
      saved += r.saved ?? 0;
      for (const f of r.failed ?? (r.ok ? [] : [r.message])) unsaved.add(f);
      if (r.link) link = r.link;
    }
    const left = [...unsaved];
    if (!saved) { setAction(a.id, { state: "failed", result: `Nothing was saved. ${left.slice(0, 3).join(" ")}` }); return; }
    const message = `${saved} of ${total} rows saved${left.length ? `, ${total - saved} not saved` : ""}.`;
    setAction(a.id, { state: "done", result: message, ...(left.length ? { unsaved: left } : {}), ...(link ? { link } : {}) });
    outcome(`✅ ${a.title}: ${message}${left.length ? ` ${left.slice(0, 5).join(" ")}` : ""}`, conv);
  }
  async function confirmAction(a: Staged) {
    if (a.state !== "pending" && a.state !== "failed") return;
    if (a.action === IMPORT_ACTION) return confirmImport(a);
    const conv = convRef.current;
    setAction(a.id, { state: "saving" });
    const r = await confirmFn({ data: { action: a.action, args: a.args } }).catch(() => null);
    if (!r) { setAction(a.id, { state: "failed", result: "The change could not be saved. Please try again." }); return; }
    // A refusal is kept in the chat too, so a typed correction reaches the assistant with the reason.
    if (!r.ok) { setAction(a.id, { state: "failed", result: r.message }); outcome(`❌ Not saved (${a.title}): ${r.message}`, conv); return; }
    setAction(a.id, { state: "done", result: r.message, ...(r.link ? { link: r.link } : {}) });
    outcome(`✅ ${r.message}`, conv);
  }
  function cancelAction(a: Staged) {
    if (a.state !== "pending" && a.state !== "failed") return;
    setAction(a.id, { state: "cancelled" });
    outcome(`Cancelled, nothing was changed: ${a.title}.`, convRef.current);
  }

  async function attach(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    try { setAttached({ name: file.name, sheets: await readSheetFile(file) }); }
    catch (e) { toast.error(e instanceof Error ? e.message : "This file could not be read."); }
  }

  function send(q: string) {
    if (isPending) return;
    if (attached) {
      // The file's rows go with this one message only; the chat keeps its name.
      const mine: Msg = { role: "user", content: `📎 ${attached.name}\n${q.trim() || "Read this spreadsheet and add its rows."}`.slice(0, 4000) };
      const next = [...msgsRef.current, mine];
      setMsgs(next); setText(""); setAttached(null); keep(mine, convRef.current);
      mutate({ conv: convRef.current, history: next.slice(-30), sheets: attached.sheets });
      return;
    }
    const content = q.trim().slice(0, 4000);
    if (!content) return;
    // "Yes" or "no" said or typed while cards are waiting answers those cards.
    // Only the newest answer's cards: an older card the person has since corrected must not be saved with it.
    const waiting = ([...msgsRef.current].reverse().find((m) => m.actions?.length)?.actions ?? []).filter((a) => a.state === "pending");
    // A reply with anything more in it is a correction and goes to the assistant instead.
    const answer = waiting.length ? cardReply(content) : null;
    if (answer) {
      const mine: Msg = { role: "user", content };
      setMsgs((list) => [...list, mine]); setText(""); keep(mine, convRef.current);
      for (const a of waiting) { if (answer === "yes") void confirmAction(a); else cancelAction(a); }
      return;
    }
    const mine: Msg = { role: "user", content };
    const next = [...msgsRef.current, mine];
    setMsgs(next); setText(""); keep(mine, convRef.current);
    mutate({ conv: convRef.current, history: next.slice(-30) });
  }

  function stopVoice() {
    if (recRef.current) { cancelRef.current = true; recRef.current.stop(); }
  }
  // Every opening starts a fresh chat; earlier ones stay under "Past conversations".
  function newChat() {
    stopVoice(); reset();
    convRef.current = crypto.randomUUID();
    setMsgs([]); setText(""); setView("chat"); setAttached(null);
  }
  function close() { stopVoice(); setOpen(false); }

  async function openHistory() {
    setView("history"); setPast(null);
    const { data, error } = await supabase.from("assistant_messages").select("conversation_id,content,created_at").eq("role", "user").order("id", { ascending: false }).limit(HISTORY_LISTED);
    if (error) { setPast([]); toast.error("Past conversations could not be loaded. Please try again."); return; }
    const byId = new Map<string, Past>(); // newest conversation first; its title is its first question
    for (const r of data ?? []) {
      const p = byId.get(r.conversation_id ?? "");
      if (p) { p.title = r.content; p.count++; } else byId.set(r.conversation_id ?? "", { id: r.conversation_id, title: r.content, at: r.created_at, count: 1 });
    }
    setPast([...byId.values()]);
  }

  async function openPast(p: Past) {
    const rows = supabase.from("assistant_messages").select("role,content,cards");
    const { data, error } = await (p.id ? rows.eq("conversation_id", p.id) : rows.is("conversation_id", null)).order("id", { ascending: false }).limit(CHAT_SHOWN);
    if (error || !data) { toast.error("This conversation could not be opened. Please try again."); return; }
    stopVoice(); reset();
    convRef.current = p.id ?? crypto.randomUUID();
    setMsgs(data.reverse().map((r): Msg => ({ role: r.role === "user" ? "user" : "assistant", content: r.content, cards: (r.cards ?? []) as unknown as AssistantCard[] })));
    setView("chat");
  }

  async function deletePast(p: Past) {
    if (!window.confirm("Delete this conversation? This cannot be undone.")) return;
    const del = supabase.from("assistant_messages").delete();
    const { error } = await (p.id ? del.eq("conversation_id", p.id) : del.is("conversation_id", null));
    if (error) { toast.error("The conversation could not be deleted. Please try again."); return; }
    setPast((list) => (list ?? []).filter((x) => x.id !== p.id));
    if (p.id === convRef.current) { convRef.current = crypto.randomUUID(); setMsgs([]); }
  }

  // Records the question itself and sends the audio to the company's own AI key, so no browser speech service is involved.
  async function toggleMic() {
    if (voice === "recording") { recRef.current?.stop(); return; }
    if (voice !== "idle" || isPending) return;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) { say("Voice input is not supported in this browser. Please type your question."); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { say(MIC_ERRORS[e instanceof Error ? e.name : ""] ?? MIC_BLOCKED); return; }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : {});
    const chunks: Blob[] = [];
    const started = Date.now();
    let spoke = false, lastLoud = started, ctx: AudioContext | undefined, level = () => 0;
    try {
      ctx = new AudioContext();
      const analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      level = () => { analyser.getFloatTimeDomainData(buf); return Math.sqrt(buf.reduce((sum, v) => sum + v * v, 0) / buf.length); };
    } catch { spoke = true; /* no level meter: the stop button or the time limit ends the recording */ }
    const hasMeter = !spoke;
    const watch = setInterval(() => {
      const now = Date.now();
      setSecs(Math.floor((now - started) / 1000));
      if (hasMeter && level() > LOUD) { spoke = true; lastLoud = now; }
      const done = now - started > MAX_RECORD_MS || (hasMeter && (spoke ? now - lastLoud > SILENCE_MS : now - started > NO_SPEECH_MS));
      if (done && rec.state === "recording") rec.stop();
    }, 100);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      clearInterval(watch); recRef.current = null;
      stream.getTracks().forEach((t) => t.stop());
      void ctx?.close();
      if (cancelRef.current) { cancelRef.current = false; setVoice("idle"); return; }
      const blob = new Blob(chunks, { type: rec.mimeType || type || "audio/webm" });
      if (!spoke || blob.size < 1000) { setVoice("idle"); say(NOT_HEARD); return; }
      setVoice("transcribing"); heard.mutate(blob);
    };
    recRef.current = rec; setSecs(0); setVoice("recording");
    rec.start();
  }

  useEffect(() => () => { if (recRef.current) { cancelRef.current = true; recRef.current.stop(); } }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs, isPending, open, voice, view]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { if (recRef.current) { cancelRef.current = true; recRef.current.stop(); } setOpen(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const listening = voice === "recording";
  const prompts = lang === "ur"
    ? ["آج کتنے طلبہ حاضر ہیں؟", "کن طلبہ کی فیس باقی ہے؟", "اس مہینے کل کتنی فیس جمع ہوئی؟"]
    : ["How many students are enrolled per campus?", "Which students have unpaid fees?", "What is today's attendance?", "Total fee collected this month"];

  return (
    <>
      <Button type="button" variant="ghost" size="icon" onClick={() => { if (open) close(); else { newChat(); setOpen(true); } }} aria-label="Open assistant" aria-expanded={open} title="Assistant">
        <Bot className="h-5 w-5" />
      </Button>
      {open && createPortal(
        <aside role="dialog" aria-label="Assistant" className="fixed inset-y-0 right-0 z-50 w-full sm:w-[440px] border-l border-border flex flex-col bg-popover text-popover-foreground shadow-xl">
          <div className="h-14 shrink-0 flex items-center gap-2 px-4 border-b border-border">
            <Bot className="h-4 w-4 text-primary" />
            <h2 className="font-semibold text-sm truncate">{view === "history" ? "Past conversations" : "Assistant"}</h2>
            <div className="ml-auto flex rounded-md border border-border overflow-hidden text-xs" role="group" aria-label="Language">
              {(["en", "ur"] as const).map((l) => (
                <button key={l} onClick={() => setLang(l)} aria-pressed={lang === l} className={`px-2.5 py-1 ${lang === l ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>{l === "en" ? "English" : "اردو"}</button>
              ))}
            </div>
            <button onClick={newChat} aria-label="New chat" title="New chat" className="p-1 text-muted-foreground hover:text-foreground"><Plus className="h-4 w-4" /></button>
            <button onClick={() => (view === "history" ? setView("chat") : void openHistory())} aria-label="Past conversations" aria-pressed={view === "history"} title="Past conversations"
              className={`p-1 hover:text-foreground ${view === "history" ? "text-primary" : "text-muted-foreground"}`}><History className="h-4 w-4" /></button>
            <button onClick={close} aria-label="Close assistant" className="p-1 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
          </div>
          {view === "history" ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {past === null && <p className="text-sm text-muted-foreground animate-pulse">Loading…</p>}
              {past?.length === 0 && <p className="text-sm text-muted-foreground">No past conversations yet. Every chat is saved here by itself.</p>}
              {past?.map((p) => (
                <div key={p.id ?? "earlier"} className="flex items-center gap-1 rounded-lg border border-border hover:bg-accent">
                  <button onClick={() => void openPast(p)} className="flex-1 min-w-0 text-left px-3 py-2">
                    <span dir="auto" className="block truncate text-sm font-medium">{p.title}</span>
                    <span className="block text-xs text-muted-foreground">{when(p.at)} · {p.count} {p.count === 1 ? "question" : "questions"}</span>
                  </button>
                  <button onClick={() => void deletePast(p)} aria-label="Delete conversation" title="Delete conversation" className="p-2 text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {msgs.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">Ask about anything in the system, or tell it what to add or change — type or tap the microphone. Every change is shown to you first and saved only when you confirm.</p>
                <p className="text-sm text-muted-foreground flex items-start gap-2"><FileSpreadsheet className="h-4 w-4 shrink-0 mt-0.5" />To add many students, staff, inquiries or fee structures at once, paste a Google Sheets link or attach an Excel file with the paperclip. Headings can be in English or Urdu.</p>
                <div className="flex flex-wrap gap-2">
                  {prompts.map((p) => <button key={p} dir="auto" onClick={() => send(p)} className="text-xs rounded-full border border-border px-3 py-1.5 text-left hover:bg-accent">{p}</button>)}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
                <div dir="auto" className={`rounded-xl px-3 py-2 text-sm max-w-[92%] ${m.role === "user" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"}`}>
                  {m.role === "user" ? m.content : (
                    <div data-answer className="space-y-2 overflow-x-auto [&_table]:w-full [&_table]:text-xs [&_th]:text-left [&_th]:font-semibold [&_th]:px-2 [&_th]:py-1 [&_td]:px-2 [&_td]:py-1 [&_td]:border-t [&_td]:border-border [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold">
                      <Suspense fallback={<p className="whitespace-pre-wrap">{m.content}</p>}><Markdown text={m.content} /></Suspense>
                    </div>
                  )}
                </div>
                {m.role === "assistant" && (m.content.includes("|") || m.content.length > 400) && (
                  <button type="button" onClick={(e) => { const body = e.currentTarget.parentElement?.querySelector("[data-answer]"); if (body) printAnswer(body, school); }}
                    className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><Printer className="h-3.5 w-3.5" />Print / Save as PDF</button>
                )}
                {m.actions?.map((a) => (
                  <div key={a.id} role="group" aria-label={a.title} className="mt-2 rounded-lg border border-border bg-card p-3 text-xs space-y-2">
                    <div className="font-semibold text-sm">{a.title}</div>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                      {a.fields.map((f) => (<div key={f.label} className="contents"><dt className="text-muted-foreground">{f.label}</dt><dd dir="auto" className="font-medium break-words">{f.value}</dd></div>))}
                    </dl>
                    {a.notes.map((n) => <p key={n} className="text-muted-foreground">{n}</p>)}
                    {a.table && (
                      <details className="rounded-md border border-border">
                        <summary className="cursor-pointer px-2 py-1.5 font-medium">Review all {a.table.rows.length} rows</summary>
                        <div className="max-h-72 overflow-auto border-t border-border">
                          <table className="w-max min-w-full text-left">
                            <thead className="sticky top-0 bg-card"><tr>{a.table.head.map((h) => <th key={h} className="px-2 py-1 font-semibold whitespace-nowrap">{h}</th>)}</tr></thead>
                            <tbody>{a.table.rows.map((r) => <tr key={r[0]} className="border-t border-border">{r.map((c, j) => <td key={j} dir="auto" className="px-2 py-1 whitespace-nowrap max-w-48 truncate" title={c}>{c}</td>)}</tr>)}</tbody>
                          </table>
                        </div>
                      </details>
                    )}
                    {a.skipped && a.skipped.length > 0 && (
                      <details className="rounded-md border border-border" open={a.skipped.length <= 3}>
                        <summary className="cursor-pointer px-2 py-1.5 font-medium text-destructive">{a.skipped.length} {a.skipped.length === 1 ? "row" : "rows"} left out</summary>
                        <ul className="max-h-40 overflow-auto border-t border-border px-2 py-1.5 space-y-1">{a.skipped.map((x) => <li key={x} dir="auto">{x}</li>)}</ul>
                      </details>
                    )}
                    {a.state === "done" ? (
                      <div className="space-y-2">
                        <p className="flex items-start gap-1.5 font-medium text-primary"><Check className="h-4 w-4 shrink-0" />{a.result}</p>
                        {a.unsaved && <ul role="alert" className="text-destructive space-y-1">{a.unsaved.map((x) => <li key={x} dir="auto">{x}</li>)}</ul>}
                        {/* A full page load, so the opened screen shows the record that was just saved. */}
                        {a.link && <Button asChild size="sm" variant="outline"><a href={a.link.href}><ExternalLink className="h-3.5 w-3.5 mr-1" />{a.link.label}</a></Button>}
                      </div>
                    ) : a.state === "cancelled" ? <p className="text-muted-foreground">Cancelled. Nothing was changed.</p> : (
                      <div className="space-y-2">
                        {a.state === "failed" && <p role="alert" className="text-destructive">{a.result}</p>}
                        {a.state === "saving" && a.result && <p role="status" className="text-muted-foreground">{a.result}</p>}
                        <div className="flex gap-2">
                          <Button size="sm" disabled={a.state === "saving"} onClick={() => void confirmAction(a)}><Check className="h-3.5 w-3.5 mr-1" />{a.state === "saving" ? "Saving…" : a.state === "failed" ? "Try again" : "Confirm & Save"}</Button>
                          <Button size="sm" variant="outline" disabled={a.state === "saving"} onClick={() => cancelAction(a)}>Cancel</Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                {m.cards && m.cards.length > 0 && i === msgs.length - 1 && (
                  <div className="mt-2 grid gap-2">
                    {m.cards.map((c) => (
                      <button key={c.no} onClick={() => send(`Show full details of student ${c.no}`)}
                        className="text-left rounded-lg border border-border p-2.5 text-xs hover:bg-accent grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
                        <span dir="auto" className="font-semibold truncate">{c.name}</span>
                        <span className="font-semibold">{c.no}</span>
                        <span dir="auto" className="text-muted-foreground truncate">{c.detail}</span>
                        <span className="text-muted-foreground">{c.status}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {voice === "transcribing" && <div className="text-xs text-muted-foreground animate-pulse">Listening to your recording…</div>}
            {isPending && <div className="text-xs text-muted-foreground animate-pulse">Looking it up…</div>}
            <div ref={endRef} />
          </div>
          )}
          {view === "chat" && attached && (
            <div className="shrink-0 px-3 pt-2 flex items-center gap-2 text-xs border-t border-border">
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0 truncate font-medium">{attached.name}</span>
              <span className="shrink-0 text-muted-foreground">{attached.sheets.length > 1 ? `${attached.sheets.length} sheets` : `${Math.max(0, (attached.sheets[0]?.rows.length ?? 1) - 1)} rows`} · press Send</span>
              <button type="button" onClick={() => setAttached(null)} aria-label="Remove the attached file" className="ml-auto p-1 text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}
          {view === "chat" && <form onSubmit={(e) => { e.preventDefault(); send(text); }} className={`shrink-0 p-3 flex items-center gap-2 ${attached ? "" : "border-t border-border"}`}>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" aria-label="Spreadsheet file" onChange={(e) => void attach(e.target.files?.[0])} />
            <Button type="button" size="icon" variant="outline" disabled={isPending} onClick={() => fileRef.current?.click()} aria-label="Attach a spreadsheet" title="Attach an Excel or CSV file"><Paperclip className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant={listening ? "destructive" : "outline"} disabled={voice === "transcribing"} onClick={() => void toggleMic()} aria-label={listening ? "Stop listening" : "Speak your question"}>
              {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </Button>
            <input dir="auto" value={text} onChange={(e) => setText(e.target.value)} aria-label="Your question"
              placeholder={listening ? `Listening… ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} — tap the square when done` : attached ? "Add a note, or just press Send" : lang === "ur" ? "اپنا سوال لکھیں…" : "Type your question…"}
              className="flex-1 min-w-0 h-9 rounded-md border border-input bg-background px-3 text-sm outline-hidden focus:ring-2 focus:ring-ring" />
            <Button type="submit" size="icon" disabled={isPending || (!text.trim() && !attached)} aria-label="Send"><Send className="h-4 w-4" /></Button>
          </form>}
        </aside>,
        document.body,
      )}
    </>
  );
}
