import { describe, expect, it } from "vitest";
import { cardReply } from "./assistant-reply";

describe("typed or spoken reply to a waiting change card", () => {
  it("a plain yes or no answers the card", () => {
    for (const t of ["yes", "Ok.", "okay, save it", "go ahead please", "haan ji", "جی ہاں", "ٹھیک ہے", "Confirm!"]) expect(cardReply(t), t).toBe("yes");
    for (const t of ["no", "Cancel it", "nahi", "نہیں", "no thanks", "stop"]) expect(cardReply(t), t).toBe("no");
  });
  it("a reply that carries a correction never saves or cancels the card", () => {
    for (const t of ["ok but make it class 5", "yes, change father name to Ali", "save it for Grade 6 instead", "no, section is B", "ok cancel", "yes 12", ""]) expect(cardReply(t), t).toBeNull();
  });
});
