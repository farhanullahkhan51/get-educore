import { describe, expect, it } from "vitest";
import { getReadableTextColor } from "./color-contrast";

describe("getReadableTextColor", () => {
  it("uses dark text on light secondary colours", () => {
    expect(getReadableTextColor("#e2e8f0")).toBe("#0f172a");
    expect(getReadableTextColor("#fef3c7")).toBe("#0f172a");
  });
  it("uses white text on dark brand colours", () => {
    expect(getReadableTextColor("#0f172a")).toBe("#ffffff");
    expect(getReadableTextColor("#475569")).toBe("#ffffff");
  });
});
