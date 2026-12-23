import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
import { ACTIONS, isAction, stageAction } from "./assistant-actions.server";
import { buildAssistantTools, type AssistantContext } from "./assistant-tools.server";

/** A database that fails the test the moment anything touches it. */
const untouchable = new Proxy({}, { get: (_t, prop) => { throw new Error(`database touched: ${String(prop)}`); } });
const ctx = { supabase: untouchable, userId: "u1", tenantId: "t1", campusId: "c1" } as unknown as AssistantContext;

describe("assistant changes are confirm-before-save", () => {
  it("lists every tool that can change data as an action", () => {
    const changing = Object.keys(buildAssistantTools(ctx)).filter((n) => /^(create|update|delete|add|assign|issue|record|mark|publish|revoke|set|reset|undo)_/.test(n));
    expect(changing.length).toBeGreaterThan(20);
    expect(changing.filter((n) => !isAction(n))).toEqual([]);
    expect(Object.keys(ACTIONS).filter((n) => !changing.includes(n))).toEqual([]);
  });
  it("only prepares a card when the model asks for a change: nothing is read or written", async () => {
    const staged = await stageAction(ctx, "create_inquiry", { student_name: "Ayesha Khan", guardian_name: "Bilal", guardian_phone: "0300-1234567", guardian_email: "", grade_applying_for: "Grade 3", academic_system: "board", campus: "", source: "", notes: "" });
    expect(staged.action?.title).toBe("Log an admission inquiry");
    expect(staged.action?.fields).toContainEqual({ label: "Student name", value: "Ayesha Khan" });
    expect(staged.action?.fields.some((f) => f.label === "Notes")).toBe(false);
  });
  it("refuses a change with missing details or an unknown name", async () => {
    expect((await stageAction(ctx, "create_inquiry", { student_name: "Ayesha" })).error).toContain("Details are missing");
    expect((await stageAction(ctx, "drop_everything", {})).error).toBe("Unknown action.");
  });
  it("puts spreadsheet rows on one card and leaves out a repeated row", async () => {
    const staged = await stageAction(ctx, "import_rows", { kind: "students", source: "Roster", rows: [{ n: 2, d: { first_name: "Ali", class_name: "Grade 5" } }, { n: 3, d: { first_name: "Ali", class_name: "Grade 5" } }] });
    expect(staged.action?.title).toBe('Import 1 students from "Roster"');
    expect(staged.action?.table).toEqual({ head: ["Row", "First name", "Class"], rows: [["2", "Ali", "Grade 5"]] });
    expect(staged.action?.skipped).toEqual(["Row 3: it is in the sheet twice."]);
  });
});
