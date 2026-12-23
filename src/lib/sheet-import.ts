// Reading a spreadsheet for the assistant: which records it holds, which column is which field, and the rows to save.
// Headers may be English, Urdu or Roman Urdu. Nothing here saves anything; the rows end up on one card the person confirms.

export const SHEET_KINDS = ["students", "staff", "inquiries", "fee_structures"] as const;
export type SheetKind = (typeof SHEET_KINDS)[number];
export const MAX_SHEET_ROWS = 300;
export interface SheetInput { name: string; rows: string[][] }

type FieldType = "text" | "num" | "date" | "system" | "category" | "frequency";
export interface SheetField { key: string; label: string; type: FieldType; req?: true; sig?: true; syn: string[] }

/** Western digits, one spelling for Urdu letters that have two, no vowel marks. */
export const western = (s: string) => s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
export const sheetNorm = (s: string) => western(s).toLowerCase().replace(/[\u064b-\u0652\u0640]/g, "").replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/[هة]/g, "ہ").replace(/[^a-z0-9\u0600-\u06ff]/g, "");

const PHONE = ["phone", "phone no", "phone number", "mobile", "mobile no", "mobile number", "contact", "contact no", "cell", "whatsapp", "فون", "فون نمبر", "موبائل", "موبائل نمبر", "رابطہ"];
const CAMPUS: SheetField = { key: "campus", label: "Campus", type: "text", syn: ["campus", "branch", "campus name", "کیمپس", "برانچ"] };
const SYSTEM: SheetField = { key: "academic_system", label: "Track", type: "system", syn: ["track", "system", "academic system", "board cambridge", "stream", "نظام"] };
const FIRST: SheetField = { key: "first_name", label: "First name", type: "text", syn: ["first name", "firstname", "given name", "پہلا نام"] };
const LAST: SheetField = { key: "last_name", label: "Last name", type: "text", syn: ["last name", "lastname", "surname", "family name", "آخری نام"] };
const GUARDIAN = ["father", "father name", "fathers name", "guardian", "guardian name", "parent", "parent name", "walid", "walid ka naam", "والد", "والد کا نام", "سرپرست", "سرپرست کا نام"];

export const SHEET_FIELDS: Record<SheetKind, SheetField[]> = {
  students: [
    { key: "name", label: "Name", type: "text", syn: ["name", "student", "student name", "full name", "naam", "talib e ilm", "نام", "طالب علم", "طالب علم کا نام"] },
    FIRST, LAST,
    { key: "guardian_name", label: "Father / guardian", type: "text", syn: GUARDIAN },
    { key: "guardian_phone", label: "Guardian phone", type: "text", syn: ["guardian phone", "father phone", "father mobile", "parent phone", "guardian mobile", "guardian contact", ...PHONE] },
    { key: "class_name", label: "Class", type: "text", sig: true, syn: ["class", "grade", "class name", "jamaat", "darja", "کلاس", "جماعت", "درجہ"] },
    { key: "section_name", label: "Section", type: "text", sig: true, syn: ["section", "sec", "سیکشن"] },
    { key: "gender", label: "Gender", type: "text", sig: true, syn: ["gender", "sex", "jins", "جنس"] },
    { key: "date_of_birth", label: "Date of birth", type: "date", sig: true, syn: ["date of birth", "dob", "birth date", "birthday", "tareekh e paidaish", "تاریخ پیدائش"] },
    { key: "guardian_occupation", label: "Guardian occupation", type: "text", sig: true, syn: ["occupation", "father occupation", "guardian occupation", "profession", "پیشہ"] },
    { key: "address", label: "Address", type: "text", syn: ["address", "home address", "pata", "پتہ", "ایڈریس"] },
    SYSTEM, CAMPUS,
  ],
  staff: [
    { key: "name", label: "Name", type: "text", syn: ["name", "staff", "staff name", "teacher", "teacher name", "employee", "employee name", "full name", "naam", "نام", "استاد", "استاد کا نام", "ملازم"] },
    FIRST, LAST,
    { key: "designation", label: "Designation", type: "text", sig: true, syn: ["designation", "post", "position", "job title", "role", "عہدہ"] },
    { key: "department", label: "Department", type: "text", sig: true, syn: ["department", "dept", "subject", "شعبہ"] },
    { key: "qualification", label: "Qualification", type: "text", sig: true, syn: ["qualification", "education", "degree", "taleem", "تعلیم", "قابلیت"] },
    { key: "date_of_joining", label: "Joining date", type: "date", sig: true, syn: ["date of joining", "joining date", "joined", "doj", "تاریخ شمولیت"] },
    { key: "email", label: "Email", type: "text", syn: ["email", "e mail", "email address", "ای میل"] },
    { key: "phone", label: "Phone", type: "text", syn: PHONE },
    SYSTEM, CAMPUS,
  ],
  inquiries: [
    { key: "student_name", label: "Student", type: "text", req: true, syn: ["student name", "student", "name", "child name", "child", "applicant", "applicant name", "naam", "نام", "طالب علم", "بچے کا نام"] },
    { key: "guardian_name", label: "Father / guardian", type: "text", syn: GUARDIAN },
    { key: "guardian_phone", label: "Guardian phone", type: "text", syn: ["guardian phone", "father phone", "parent phone", ...PHONE] },
    { key: "guardian_email", label: "Guardian email", type: "text", syn: ["email", "guardian email", "parent email", "ای میل"] },
    { key: "grade_applying_for", label: "Applying for", type: "text", sig: true, syn: ["grade applying for", "applying for", "class applying for", "admission in", "admission class", "required class", "داخلہ کلاس", "مطلوبہ کلاس"] },
    { key: "source", label: "Source", type: "text", sig: true, syn: ["source", "how did you hear", "reference", "referred by", "ذریعہ", "حوالہ"] },
    { key: "notes", label: "Notes", type: "text", syn: ["notes", "note", "remarks", "remark", "comments", "نوٹ", "ریمارکس"] },
    SYSTEM, CAMPUS,
  ],
  fee_structures: [
    { key: "name", label: "Fee name", type: "text", req: true, syn: ["fee name", "fee", "fee head", "head", "name", "title", "fee title", "فیس", "فیس کا نام", "مد"] },
    { key: "amount", label: "Amount", type: "num", req: true, sig: true, syn: ["amount", "fee amount", "rate", "rupees", "rs", "raqam", "رقم", "فیس کی رقم"] },
    { key: "frequency", label: "Frequency", type: "frequency", sig: true, syn: ["frequency", "cycle", "period", "billing", "مدت"] },
    { key: "category", label: "Category", type: "category", sig: true, syn: ["category", "type", "fee type", "قسم"] },
    { key: "class_name", label: "Class", type: "text", syn: ["class", "grade", "class name", "کلاس", "جماعت"] },
    { key: "academic_year", label: "Academic year", type: "text", sig: true, syn: ["academic year", "year", "session", "سال", "سیشن"] },
    CAMPUS,
  ],
};
const hasName = (has: (k: string) => boolean) => has("name") || has("first_name");
/** What a sheet must have besides its required columns before it counts as that kind of record. */
const NEEDS: Partial<Record<SheetKind, (has: (k: string) => boolean) => boolean>> = {
  students: hasName,
  // A plain list of names is students unless the sheet clearly describes employees.
  staff: (has) => hasName(has) && ["designation", "department", "qualification", "date_of_joining"].some(has),
  // A list of children with fathers is an admissions sheet only when it says what they are applying for or where they came from.
  inquiries: (has) => has("grade_applying_for") || has("source"),
};
const SYN: Record<SheetKind, { field: SheetField; syn: string[] }[]> = Object.fromEntries(
  SHEET_KINDS.map((k) => [k, SHEET_FIELDS[k].map((field) => ({ field, syn: field.syn.map(sheetNorm) }))]),
) as Record<SheetKind, { field: SheetField; syn: string[] }[]>;

// ---------- reading the file or link ----------
export interface SheetLink { id: string; published: boolean; gid?: string }
/** A Google Sheets address inside a message, if there is one. */
export function sheetLink(text: string): SheetLink | null {
  const m = /https?:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/(e\/)?([A-Za-z0-9_-]{20,})([^\s]*)/.exec(text);
  if (!m?.[2]) return null;
  const gid = /[#?&]gid=(\d+)/.exec(m[3] ?? "")?.[1];
  return { id: m[2], published: Boolean(m[1]), ...(gid ? { gid } : {}) };
}
export const sheetCsvUrl = (l: SheetLink) => l.published
  ? `https://docs.google.com/spreadsheets/d/e/${l.id}/pub?output=csv${l.gid ? `&gid=${l.gid}` : ""}`
  : `https://docs.google.com/spreadsheets/d/${l.id}/export?format=csv${l.gid ? `&gid=${l.gid}` : ""}`;

export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const src = text.replace(/^\ufeff/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); out.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}

// ---------- which records, which columns ----------
interface KindGuess { columns: (string | null)[]; score: number; valid: boolean }
export interface Detection { headerRow: number; headers: string[]; byKind: Record<SheetKind, KindGuess>; best: SheetKind | null; certain: boolean }
export interface Mapping { kind: SheetKind; headerRow: number; columns: (string | null)[]; unused: string[] }

function guess(kind: SheetKind, headers: string[]): KindGuess {
  const defs = SYN[kind];
  const columns: (string | null)[] = headers.map(() => null);
  const h = headers.map(sheetNorm);
  const free = (key: string) => !columns.includes(key);
  // A header that is exactly a known name wins over one that only contains it.
  h.forEach((name, i) => { if (name) columns[i] = defs.find((d) => free(d.field.key) && d.syn.includes(name))?.field.key ?? null; });
  h.forEach((name, i) => {
    if (columns[i] || name.length < 4) return;
    let hit: { key: string; len: number } | undefined;
    for (const d of defs) for (const s of d.syn) if (s.length >= 4 && name.includes(s) && free(d.field.key) && s.length > (hit?.len ?? 0)) hit = { key: d.field.key, len: s.length };
    if (hit) columns[i] = hit.key;
  });
  const has = (key: string) => columns.includes(key);
  const matched = defs.filter((d) => has(d.field.key));
  return { columns, score: matched.length + 2 * matched.filter((d) => d.field.sig).length, valid: isComplete(kind, has) };
}
const isComplete = (kind: SheetKind, has: (k: string) => boolean) => SHEET_FIELDS[kind].every((f) => !f.req || has(f.key)) && (NEEDS[kind]?.(has) ?? true);

/** Finds the header row (within the first ten) and how well each kind of record fits it. */
export function detectSheet(grid: string[][]): Detection | null {
  let pick: Detection | null = null, top = -1;
  const filled = grid.findIndex((r) => r.some((c) => c.trim()));
  if (filled < 0) return null;
  for (let r = filled; r < Math.min(grid.length, filled + 10); r++) {
    const headers = (grid[r] ?? []).map((c) => c.trim());
    const byKind = Object.fromEntries(SHEET_KINDS.map((k) => [k, guess(k, headers)])) as Record<SheetKind, KindGuess>;
    const ranked = SHEET_KINDS.filter((k) => byKind[k].valid).sort((a, b) => byKind[b].score - byKind[a].score);
    const best = ranked[0] ?? null;
    const rowScore = Math.max(...SHEET_KINDS.map((k) => byKind[k].score + (byKind[k].valid ? 100 : 0)));
    if (rowScore > top) {
      top = rowScore;
      const second = ranked[1];
      pick = { headerRow: r, headers, byKind, best, certain: Boolean(best && (!second || byKind[second].score < byKind[best].score)) };
    }
  }
  return pick;
}

/** Whether the AI should take a look: the kind is unsure, or a headed column was not recognised. */
export function needsHelp(d: Detection, hint: SheetKind | null): boolean {
  const kind = hint ?? (d.certain ? d.best : null);
  if (!kind || !d.byKind[kind].valid) return true;
  return d.headers.some((h, i) => h && !d.byKind[kind].columns[i]);
}

export interface ModelMapping { kind?: unknown; columns?: unknown }
export function finishMapping(d: Detection, hint: SheetKind | null, model: ModelMapping | null): { mapping?: Mapping; error?: string } {
  const modelKind = SHEET_KINDS.find((k) => k === model?.kind);
  const fill = (kind: SheetKind) => {
    const columns = [...d.byKind[kind].columns];
    if (model?.columns && typeof model.columns === "object" && (!modelKind || modelKind === kind)) {
      for (const [i, key] of Object.entries(model.columns as Record<string, unknown>)) {
        const at = Number(i);
        if (!Number.isInteger(at) || at < 0 || at >= columns.length || columns[at] || !d.headers[at]) continue;
        if (typeof key === "string" && SHEET_FIELDS[kind].some((f) => f.key === key) && !columns.includes(key)) columns[at] = key;
      }
    }
    return { kind, columns, complete: isComplete(kind, (key) => columns.includes(key)) };
  };
  // What the person said wins when the sheet can be read that way; otherwise what the columns clearly show.
  const sure = d.certain ? d.best : null;
  const tries = [hint, sure, modelKind, d.best].filter((k): k is SheetKind => Boolean(k)).map(fill);
  const got = tries.find((t) => t.complete) ?? tries[0];
  if (!got) return { error: `I could not tell what this sheet holds. Send it again and say what the rows are, for example "these are students" (students, staff, inquiries or fee structures).` };
  const has = (key: string) => got.columns.includes(key);
  if (!got.complete) {
    const missing = SHEET_FIELDS[got.kind].filter((f) => f.req && !has(f.key)).map((f) => f.label);
    if ((got.kind === "students" || got.kind === "staff") && !hasName(has)) missing.push("Name");
    else if (got.kind === "staff" && !missing.length) missing.push("Designation or Department");
    else if (got.kind === "inquiries" && !missing.length) missing.push("Applying for");
    return { error: `This looks like ${got.kind.replace("_", " ")}, but I could not find a column for: ${missing.join(", ")}.` };
  }
  return { mapping: { kind: got.kind, headerRow: d.headerRow, columns: got.columns, unused: d.headers.filter((h, i) => h && !got.columns[i]) } };
}

const HINTS: Record<SheetKind, string[]> = {
  students: ["student", "students", "pupil", "roster", "enrol", "enroll", "طالب علم", "طلبہ", "طلباء"],
  staff: ["staff", "teacher", "teachers", "employee", "employees", "استاد", "اساتذہ", "عملہ"],
  inquiries: ["inquiry", "inquiries", "enquiry", "enquiries", "lead", "leads", "admission inquir", "انکوائری"],
  fee_structures: ["fee structure", "fee structures", "fee head", "fee heads", "fees list", "فیس"],
};
/** The kind the person named in their own words, when they named exactly one. */
export function kindFromHint(text: string): SheetKind | null {
  const t = text.replace(/https?:\/\/\S+/g, " ").toLowerCase();
  const hits = SHEET_KINDS.filter((k) => HINTS[k].some((w) => t.includes(w)));
  return hits.length === 1 ? hits[0] ?? null : null;
}

// ---------- cell values ----------
export function sheetNumber(v: string): number | null {
  const s = western(v).toLowerCase().replace(/rs\.?|pkr|kgs?|tons?|\/-|[,\s]/g, "");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Dates as written in Pakistan: day first. Returns YYYY-MM-DD. */
export function sheetDate(v: string): string | null {
  const s = western(v).trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s), dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s), named = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s,-]+(\d{2}|\d{4})$/i.exec(s);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else if (named) [d, m, y] = [Number(named[1]), MONTHS.indexOf((named[2] ?? "").toLowerCase()) + 1, Number(named[3])];
  else return null;
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || y < 2000 || y > 2100 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}
const pick = (table: Record<string, string[]>) => Object.fromEntries(Object.entries(table).flatMap(([value, words]) => words.map((w) => [sheetNorm(w), value])));
const ENUMS: Record<"system" | "category" | "frequency", Record<string, string>> = {
  system: pick({ board: ["board", "matric", "fsc", "inter", "local", "بورڈ"], cambridge: ["cambridge", "o level", "a level", "olevel", "alevel", "igcse", "کیمبرج"], both: ["both", "دونوں"] }),
  category: pick({ tuition: ["tuition", "tuition fee", "monthly fee", "ٹیوشن"], admission: ["admission", "admission fee", "registration", "داخلہ"], exam: ["exam", "examination", "exam fee", "امتحان"], transport: ["transport", "van", "bus", "ٹرانسپورٹ"], hostel: ["hostel", "boarding", "ہاسٹل"], other: ["other", "misc", "دیگر"] }),
  frequency: pick({ monthly: ["monthly", "month", "per month", "ماہانہ"], term: ["term", "termly", "quarterly", "ٹرم"], annual: ["annual", "annually", "yearly", "per year", "سالانہ"], one_time: ["one time", "onetime", "once", "one off", "ایک بار"] }),
};

export interface SheetRow { n: number; d: Record<string, unknown> }
export interface BuiltRows { rows: SheetRow[]; problems: string[]; truncated: boolean }
const TOTAL_ROW = new Set(["total", "grandtotal", "subtotal", "ٹوٹل", "کل", "میزان"]);

/** Turns the sheet's data rows into the details each record needs. A row with an unreadable value is left out and named. */
export function buildRows(grid: string[][], m: Mapping): BuiltRows {
  const fields = new Map(SHEET_FIELDS[m.kind].map((f) => [f.key, f]));
  const rows: SheetRow[] = [], problems: string[] = [];
  let truncated = false;
  for (let r = m.headerRow + 1; r < grid.length; r++) {
    const cells = grid[r] ?? [];
    const flat: Record<string, string | number> = {};
    let bad = "";
    if (TOTAL_ROW.has(sheetNorm(cells.find((c) => c.trim()) ?? ""))) continue;
    m.columns.forEach((key, i) => {
      const f = key ? fields.get(key) : undefined;
      const raw = western((cells[i] ?? "").trim());
      if (!f || !raw || bad) return;
      if (f.type === "num") {
        const n = sheetNumber(raw);
        if (n === null || n < 0) bad = `${f.label} "${raw}" is not a number`;
        else flat[f.key] = n;
      } else if (f.type === "date") {
        const d = sheetDate(raw);
        if (d) flat[f.key] = d; else bad = `${f.label} "${raw}" is not a date I can read (use 31/12/2026)`;
      } else if (f.type === "system" || f.type === "category" || f.type === "frequency") {
        const v = ENUMS[f.type][sheetNorm(raw)];
        if (v) flat[f.key] = v; // an unknown word falls back to the standard default
      }
      else flat[f.key] = raw.slice(0, 200);
    });
    if (!bad && !Object.keys(flat).length) continue;
    const missing = SHEET_FIELDS[m.kind].find((f) => f.req && flat[f.key] === undefined);
    if (!bad && missing) bad = `no ${missing.label.toLowerCase()}`;
    if (!bad && (m.kind === "students" || m.kind === "staff") && !flat["name"] && !flat["first_name"]) bad = "no name";
    if (bad) { problems.push(`Row ${r + 1}: ${bad}.`); continue; }
    if (rows.length >= MAX_SHEET_ROWS) { truncated = true; break; }
    rows.push({ n: r + 1, d: toArgs(m.kind, flat) });
  }
  return { rows, problems, truncated };
}

/** The details in the shape the matching single-record action takes: one "Name" cell becomes first and last name. */
function toArgs(kind: SheetKind, f: Record<string, string | number>): Record<string, unknown> {
  if (kind !== "students" && kind !== "staff") return f;
  const { name, ...rest } = f;
  const { first_name, last_name, ...other } = rest;
  if (first_name || typeof name !== "string") return { ...(first_name ? { first_name } : {}), ...(last_name ? { last_name } : {}), ...other };
  const words = name.trim().split(/\s+/);
  return { first_name: words[0] ?? "", last_name: last_name ?? words.slice(1).join(" "), ...other };
}

// ---------- saving a confirmed import in small batches ----------
export const IMPORT_ACTION = "import_rows";
export const IMPORT_BATCH = 15;
interface ImportArgs { kind: string; source: string; rows: unknown[] }
/** Splits a confirmed import into batches, each small enough to save in one request. */
export function splitImport(args: string, size = IMPORT_BATCH): string[] {
  const a = JSON.parse(args) as ImportArgs;
  const out: string[] = [];
  for (let i = 0; i < a.rows.length; i += size) out.push(JSON.stringify({ ...a, rows: a.rows.slice(i, i + size) }));
  return out;
}
export function joinImport(parts: string[]): string {
  const all = parts.map((p) => JSON.parse(p) as ImportArgs);
  return JSON.stringify({ ...all[0], rows: all.flatMap((a) => a.rows) });
}
export const importCount = (args: string) => (JSON.parse(args) as ImportArgs).rows.length;
