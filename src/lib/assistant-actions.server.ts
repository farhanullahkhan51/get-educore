import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import type { ActionLink, ActionResult, AssistantAction } from "@/lib/assistant-types";
import { buildAssistantTools, loadAssistantContext, type AssistantContext } from "@/lib/assistant-tools.server";
import { IMPORT_ACTION, SHEET_FIELDS, SHEET_KINDS, type SheetKind } from "@/lib/sheet-import";

// Changes are two-step. The model's tool call only stages a card (stageAction); nothing is written.
// After the person presses Confirm & Save, executeAction checks the details again and runs the change
// through their own session, so a wrong or injected tool call can never change data by itself.

type Db = SupabaseClient<Database>;
type Row = Record<string, unknown>;
interface LooseTool { description?: string; inputSchema: z.ZodType; execute: (input: unknown, options: unknown) => Promise<unknown> }

interface ActionDef { title: string; done: string; link?: ActionLink }
const L = (href: string, label: string): ActionLink => ({ href, label });
const STUDENTS = L("/students", "Open Students"), STAFF = L("/staff", "Open Staff"), ACADEMICS = L("/academics", "Open Academics"),
  COURSES = L("/courses", "Open Courses"), ADMISSIONS = L("/admissions", "Open Admissions"), FEES = L("/fees", "Open Fees"),
  RESULTS = L("/results", "Open Results"), CERTIFICATES = L("/certificates", "Open Certificates");

/** Every tool that changes something. A tool not listed here can only read. */
export const ACTIONS: Record<string, ActionDef> = {
  create_student: { title: "Enroll a new student", done: "Student enrolled", link: STUDENTS },
  update_student: { title: "Update a student record", done: "Student record updated", link: STUDENTS },
  delete_student: { title: "Delete a student record", done: "Student record deleted", link: STUDENTS },
  create_staff: { title: "Add a new staff member", done: "Staff member added", link: STAFF },
  update_staff: { title: "Update a staff record", done: "Staff record updated", link: STAFF },
  delete_staff: { title: "Delete a staff record", done: "Staff record deleted", link: STAFF },
  add_payroll_entry: { title: "Add a payroll entry", done: "Payroll entry added", link: STAFF },
  create_program: { title: "Create a program", done: "Program created", link: L("/programs", "Open Programs") },
  create_class: { title: "Create a class", done: "Class created", link: L("/classes", "Open Classes") },
  create_section: { title: "Create a section", done: "Section created", link: L("/classes", "Open Classes") },
  create_course: { title: "Create a course", done: "Course created", link: COURSES },
  update_course: { title: "Update a course", done: "Course updated", link: COURSES },
  delete_course: { title: "Delete a course", done: "Course deleted", link: COURSES },
  assign_course_teacher: { title: "Assign a teacher to a course", done: "Teacher assigned", link: COURSES },
  create_inquiry: { title: "Log an admission inquiry", done: "Inquiry logged", link: ADMISSIONS },
  update_inquiry_status: { title: "Move an inquiry to a new stage", done: "Inquiry moved", link: ADMISSIONS },
  create_fee_structure: { title: "Create a fee structure", done: "Fee structure created", link: FEES },
  issue_challan: { title: "Issue a fee challan", done: "Fee challan issued", link: FEES },
  record_payment: { title: "Record a fee payment", done: "Payment recorded", link: FEES },
  create_scholarship: { title: "Grant a scholarship", done: "Scholarship granted", link: FEES },
  mark_attendance: { title: "Mark attendance", done: "Attendance marked", link: ACADEMICS },
  create_assessment: { title: "Create an assessment", done: "Assessment created", link: RESULTS },
  record_marks: { title: "Record marks", done: "Marks recorded", link: RESULTS },
  publish_report_card: { title: "Publish a report card", done: "Report card published", link: RESULTS },
  issue_certificate: { title: "Issue a certificate", done: "Certificate issued", link: CERTIFICATES },
  revoke_certificate: { title: "Revoke a certificate", done: "Certificate revoked", link: CERTIFICATES },
  set_module_layout: { title: "Change a screen's layout", done: "Layout changed" },
  reset_module_layout: { title: "Reset a screen's layout", done: "Layout reset" },
  undo_change: { title: "Undo an earlier change", done: "Change undone" },
};
export const isAction = (name: string) => Object.hasOwn(ACTIONS, name);

/** The single-record action each kind of spreadsheet row runs, with what a row that leaves a detail out gets. */
const IMPORTS: Record<SheetKind, { tool: string; what: string; defaults: Row; link: ActionLink }> = {
  students: { tool: "create_student", what: "students", link: STUDENTS,
    defaults: { first_name: "", last_name: "", campus: "", academic_system: "board", class_name: "", section_name: "", grade: "", gender: "", date_of_birth: "", guardian_name: "", guardian_phone: "", guardian_occupation: "", address: "" } },
  staff: { tool: "create_staff", what: "staff members", link: STAFF,
    defaults: { first_name: "", last_name: "", campus: "", designation: "", department: "", academic_system: "both", email: "", phone: "", qualification: "", date_of_joining: "" } },
  inquiries: { tool: "create_inquiry", what: "admission inquiries", link: ADMISSIONS,
    defaults: { student_name: "", guardian_name: "", guardian_phone: "", guardian_email: "", grade_applying_for: "", academic_system: "both", campus: "", source: "", notes: "" } },
  fee_structures: { tool: "create_fee_structure", what: "fee structures", link: FEES,
    defaults: { name: "", category: "tuition", amount: 0, frequency: "monthly", campus: "", class_name: "", academic_year: "" } },
};
const importSchema = z.object({
  kind: z.enum(SHEET_KINDS), source: z.string().trim().min(1).max(160),
  rows: z.array(z.object({ n: z.coerce.number().int().min(1).max(100_000), d: z.record(z.string(), z.unknown()) })).min(1).max(300),
});

class Fail extends Error {}
const label = (key: string) => key.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const shown = (v: unknown): string => (v === null || v === undefined || v === "" || v === 0 ? "" : typeof v === "object" ? JSON.stringify(v).slice(0, 300) : String(v));
const DESTRUCTIVE = /^(delete_|revoke_)/;

function toolFor(ctx: AssistantContext, name: string): LooseTool {
  const t = (buildAssistantTools(ctx) as unknown as Record<string, LooseTool | undefined>)[name];
  if (!t) throw new Fail("Unknown action.");
  return t;
}
function parse(t: LooseTool, raw: unknown): Row {
  const parsed = t.inputSchema.safeParse(raw);
  if (!parsed.success) throw new Fail(`Details are missing or wrong: ${parsed.error.issues.slice(0, 4).map((i) => `${i.path.join(".") || "value"} (${i.message})`).join("; ")}.`);
  return parsed.data as Row;
}
/** Runs one change and turns the tool's answer into a plain sentence. */
async function run(t: LooseTool, args: Row): Promise<{ error?: string; what: string }> {
  const out = await t.execute(args, { toolCallId: crypto.randomUUID(), messages: [] });
  const r = (out && typeof out === "object" ? out : {}) as Row;
  if (typeof r["error"] === "string") return { error: r["error"], what: "" };
  // The saved record, when the tool hands one back, names what was changed.
  const rec = Object.values(r).find((v): v is Row => Boolean(v) && typeof v === "object" && !Array.isArray(v)) ?? r;
  const full = [rec["first_name"], rec["last_name"]].filter(Boolean).join(" ");
  const name = full || rec["student_name"] || rec["name"] || rec["title"] || rec["challan_no"] || "";
  const no = rec["student_code"] || rec["staff_code"] || rec["code"] || rec["serial_no"] || "";
  return { what: [name, no ? `(${String(no)})` : ""].filter(Boolean).map(String).join(" ") };
}

function prepareImport(raw: unknown): { args: z.infer<typeof importSchema>; action: Omit<AssistantAction, "id" | "action" | "args"> } {
  const parsed = importSchema.safeParse(raw);
  if (!parsed.success) throw new Fail("The rows could not be read.");
  const a = parsed.data, I = IMPORTS[a.kind];
  const ready: typeof a.rows = [], bad: string[] = [];
  const seen = new Set<string>();
  for (const r of a.rows) {
    const key = JSON.stringify(Object.entries(r.d).sort(([x], [y]) => x.localeCompare(y)));
    if (seen.has(key)) { bad.push(`Row ${r.n}: it is in the sheet twice.`); continue; }
    seen.add(key); ready.push(r);
  }
  const labels = new Map(SHEET_FIELDS[a.kind].map((f) => [f.key, f.label]));
  const keys: string[] = [];
  for (const r of ready) for (const k of Object.keys(r.d)) if (shown(r.d[k]) && !keys.includes(k)) keys.push(k);
  const cols = keys.slice(0, 8);
  return {
    args: { ...a, rows: ready },
    action: {
      title: `Import ${ready.length} ${I.what} from "${a.source}"`,
      fields: [{ label: "Rows to save", value: String(ready.length) }],
      notes: ["Details the sheet does not give use the system's standard defaults.", "Class, section and campus names are matched to your own lists when the rows are saved; a row that does not match is reported and left out."],
      ...(bad.length ? { skipped: bad } : {}),
      table: { head: ["Row", ...cols.map((k) => labels.get(k) ?? label(k))], rows: ready.map((r) => [String(r.n), ...cols.map((k) => shown(r.d[k]))]) },
    },
  };
}

/** Step 1: check the request and describe it for the confirmation card. Nothing is saved. */
export async function stageAction(ctx: AssistantContext, name: string, raw: unknown): Promise<{ action?: AssistantAction; error?: string }> {
  try {
    if (name === IMPORT_ACTION) {
      const { args, action } = prepareImport(raw);
      return { action: { id: crypto.randomUUID(), action: name, args: JSON.stringify(args), ...action } };
    }
    const def = ACTIONS[name];
    if (!def) throw new Fail("Unknown action.");
    const args = parse(toolFor(ctx, name), raw);
    return { action: {
      id: crypto.randomUUID(), action: name, args: JSON.stringify(args), title: def.title,
      fields: Object.entries(args).map(([k, v]) => ({ label: label(k), value: shown(v) })).filter((f) => f.value),
      notes: DESTRUCTIVE.test(name) ? ["This cannot be reversed from here once it is saved."] : [],
    } };
  } catch (e) {
    if (!(e instanceof Fail)) console.error("assistant action could not be prepared", name, e);
    return { error: e instanceof Fail ? e.message : "This change could not be prepared." };
  }
}

/** Step 2, after the person confirmed: check everything again with their own session, then save. */
export async function executeAction(db: Db, userId: string, name: string, argsJson: string): Promise<ActionResult> {
  try {
    const ctx = await loadAssistantContext(db, userId);
    if (name === IMPORT_ACTION) {
      const { args } = prepareImport(JSON.parse(argsJson));
      const I = IMPORTS[args.kind], t = toolFor(ctx, I.tool);
      let saved = 0;
      const failed: string[] = [];
      for (const r of args.rows) {
        try {
          const done = await run(t, parse(t, { ...I.defaults, ...r.d }));
          if (done.error) failed.push(`Row ${r.n}: ${done.error}`); else saved++;
        } catch (e) {
          failed.push(`Row ${r.n}: ${e instanceof Fail ? e.message : "could not be saved."}`);
        }
      }
      return { ok: saved > 0, message: `${saved} of ${args.rows.length} rows saved.`, saved, failed, ...(saved ? { link: I.link } : {}) };
    }
    const def = ACTIONS[name];
    if (!def) throw new Fail("Unknown action.");
    const t = toolFor(ctx, name);
    const done = await run(t, parse(t, JSON.parse(argsJson)));
    if (done.error) return { ok: false, message: done.error };
    return { ok: true, message: `${def.done}${done.what ? `: ${done.what}` : ""}.`, ...(def.link ? { link: def.link } : {}) };
  } catch (e) {
    if (!(e instanceof Fail)) console.error("assistant action failed", name, e);
    return { ok: false, message: e instanceof Fail ? e.message : "The change could not be saved. Nothing was changed." };
  }
}
