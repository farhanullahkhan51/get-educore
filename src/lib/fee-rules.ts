export type FeeLine = {
  label: string;
  amount: number;
  structure_id?: string;
  frequency?: string;
  billing_period?: string;
  ref?: string;
};
export type DebtVoucher = {
  id: string;
  challan_no: string;
  student_id: string;
  due_date: string;
  period_label: string | null;
  gross_amount: number;
  discount_amount: number;
  fine_amount: number;
  paid_amount: number;
  status: string;
  merged_into?: string | null;
  line_items?: unknown;
};
export function feeLines(value: unknown): FeeLine[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (v): v is FeeLine =>
        !!v &&
        typeof v === "object" &&
        typeof v.label === "string" &&
        Number.isFinite(Number(v.amount)),
    )
    .map((v) => ({ ...v, amount: Number(v.amount) }));
}
export function outstanding(
  c: Pick<DebtVoucher, "gross_amount" | "discount_amount" | "fine_amount" | "paid_amount">,
): number {
  return Math.max(
    0,
    Math.round(
      (Number(c.gross_amount) -
        Number(c.discount_amount) +
        Number(c.fine_amount) -
        Number(c.paid_amount)) *
        100,
    ) / 100,
  );
}
export function defaulters(vouchers: DebtVoucher[], today: string) {
  const byNumber = new Map(vouchers.map((v) => [v.challan_no, v]));
  const groups = new Map<
    string,
    { studentId: string; months: string[]; balance: number; critical: boolean }
  >();
  for (const c of vouchers) {
    if (c.merged_into || c.status === "waived" || outstanding(c) <= 0)
      continue;
    const months = new Set<string>();
    const visit = (v: DebtVoucher, seen = new Set<string>()) => {
      if (seen.has(v.id)) return;
      seen.add(v.id);
      if (v.due_date < today)
        months.add(
          /^\d{4}-\d{2}$/.test(v.period_label ?? "")
            ? String(v.period_label)
            : v.due_date.slice(0, 7),
        );
      for (const l of feeLines(v.line_items)) {
        const original = l.ref ? byNumber.get(l.ref) : undefined;
        if (original) visit(original, seen);
      }
    };
    visit(c);
    if (!months.size) continue;
    const g = groups.get(c.student_id) ?? {
      studentId: c.student_id,
      months: [],
      balance: 0,
      critical: false,
    };
    g.months = [...new Set([...g.months, ...months])].sort();
    g.critical = g.months.length >= 3;
    groups.set(c.student_id, g);
  }
  for (const c of vouchers) {
    const g = groups.get(c.student_id);
    if (g && !c.merged_into && c.status !== "waived") {
      g.balance = Math.round((g.balance + outstanding(c)) * 100) / 100;
    }
  }
  return [...groups.values()].sort(
    (a, b) => b.months.length - a.months.length || b.balance - a.balance,
  );
}
export function promotionEligibility(
  score: number | null,
  cutoff: number,
  balance: number,
  requireFees: boolean,
) {
  if (score === null) return "Missing published result";
  if (score < cutoff) return "Academic hold";
  if (requireFees && balance > 0) return "Fee clearance hold";
  return "Eligible";
}
