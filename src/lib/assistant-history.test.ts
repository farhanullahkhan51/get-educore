import { describe, expect, it } from "vitest";
import { assistantHistorySchema, hasHindiScript } from "./assistant-history";

describe("assistant conversation sent to Google", () => {
  it("bounds a long earlier answer instead of rejecting the next question", () => {
    const reply = "| Student | Class | Dues |\n" + "| 01234 | Grade 5 | Rs 100,000 |\n".repeat(300);
    const parsed = assistantHistorySchema.parse({ messages: [{ role: "user", content: "List defaulters" }, { role: "assistant", content: reply }, { role: "user", content: "Who crossed 3 months?" }] });
    expect(parsed.messages[1]?.content.length).toBe(4000);
  });
  it("never accepts more than the last 40 messages or an over-long question", () => {
    const many = Array.from({ length: 41 }, () => ({ role: "user" as const, content: "hi" }));
    expect(assistantHistorySchema.safeParse({ messages: many }).success).toBe(false);
    expect(assistantHistorySchema.safeParse({ messages: [{ role: "user", content: "x".repeat(4001) }] }).success).toBe(false);
  });
  it("spots Hindi letters so answers stay Urdu or English", () => {
    expect(hasHindiScript("आज कितने छात्र")).toBe(true);
    expect(hasHindiScript("آج کتنے طلبہ حاضر ہیں")).toBe(false);
  });
});
