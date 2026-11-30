import { describe, expect, it } from "vitest";
import { defaulters, outstanding, promotionEligibility, type DebtVoucher } from "./fee-rules";
const voucher = (changes: Partial<DebtVoucher> = {}): DebtVoucher => ({
  id: "1",
  challan_no: "C1",
  student_id: "S1",
  due_date: "2026-08-10",
  period_label: "2026-08",
  gross_amount: 1000,
  discount_amount: 100,
  fine_amount: 50,
  paid_amount: 200,
  status: "partial",
  ...changes,
});
describe("school fee and promotion rules", () => {
  it("subtracts scholarships and partial payments and adds fines", () => {
    expect(outstanding(voucher())).toBe(750);
  });
  it("flags three distinct unpaid months, not three challans in one month", () => {
    expect(
      defaulters([voucher(), voucher({ id: "2" }), voucher({ id: "3" })], "2026-11-30")[0]
        ?.critical,
    ).toBe(false);
    expect(
      defaulters(
        [
          voucher(),
          voucher({ id: "2", period_label: "2026-09" }),
          voucher({ id: "3", period_label: "2026-10" }),
        ],
        "2026-11-30",
      )[0]?.critical,
    ).toBe(true);
  });
  it("does not double-count carried debt and includes its original month", () => {
    const old = voucher({ merged_into: "2", status: "waived", gross_amount: 250 });
    const next = voucher({
      id: "2",
      challan_no: "C2",
      period_label: "2026-09",
      gross_amount: 1750,
      discount_amount: 0,
      fine_amount: 0,
      paid_amount: 0,
      line_items: [{ label: "Arrears", amount: 750, ref: "C1" }],
    });
    expect(defaulters([old, next], "2026-11-30")[0]).toMatchObject({
      balance: 1750,
      months: ["2026-08", "2026-09"],
    });
  });
  it("excludes future, paid and waived vouchers", () => {
    expect(
      defaulters(
        [
          voucher({ paid_amount: 950 }),
          voucher({ status: "waived" }),
          voucher({ due_date: "2026-12-10" }),
        ],
        "2026-11-30",
      ),
    ).toEqual([]);
  });
  it("uses each tenant passing threshold", () => {
    expect(promotionEligibility(45, 40, 0, true)).toBe("Eligible");
    expect(promotionEligibility(45, 50, 0, true)).toBe("Academic hold");
  });
  it("keeps overdue months visible when their debt is carried into a future-due voucher", () => {
    const old = voucher({ merged_into: "2", status: "waived" });
    const next = voucher({ id: "2", challan_no: "C2", due_date: "2026-12-10", period_label: "2026-12", gross_amount: 1750, discount_amount: 0, fine_amount: 0, paid_amount: 0, line_items: [{ label: "Arrears", amount: 750, ref: "C1" }] });
    expect(defaulters([old, next], "2026-11-30")[0]).toMatchObject({ months: ["2026-08"], balance: 1750 });
  });
  it("requires cleared fees when the institute enables the criterion", () => {
    expect(promotionEligibility(80, 50, 1, true)).toBe("Fee clearance hold");
    expect(promotionEligibility(80, 50, 1, false)).toBe("Eligible");
  });
  it("does not promote without a published result", () => {
    expect(promotionEligibility(null, 0, 0, true)).toBe("Missing published result");
  });
});
