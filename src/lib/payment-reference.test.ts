import { describe, expect, it } from "vitest";
import { paymentReferenceError } from "./payment-reference";

describe("paymentReferenceError", () => {
  it("rejects keyboard mash without numbers", () => {
    expect(paymentReferenceError("hguugu")).not.toBeNull();
  });
  it("rejects blank and repeated input", () => {
    expect(paymentReferenceError("   ")).not.toBeNull();
    expect(paymentReferenceError("1111111")).not.toBeNull();
  });
  it("accepts real-looking bank and wallet references", () => {
    expect(paymentReferenceError("FT24335XK9QW")).toBeNull();
    expect(paymentReferenceError("TID 039482716553")).toBeNull();
  });
});
