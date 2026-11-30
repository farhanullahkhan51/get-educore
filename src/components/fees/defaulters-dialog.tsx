import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Printer } from "lucide-react";
import { defaulters, type DebtVoucher } from "@/lib/fee-rules";
import { escapeHtml } from "@/lib/html-escape";
import { getActiveTenantName } from "@/lib/tenant-context";
type Student = {
  code: string;
  name: string;
  campus_id: string;
  class_id: string | null;
  sectionName?: string;
};
const money = (n: number) => `PKR ${n.toLocaleString("en-PK")}`;
const month = (v: string) =>
  new Date(`${v}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
export function DefaultersDialog({
  vouchers,
  students,
  campuses,
  classes,
  onClose,
}: {
  vouchers: DebtVoucher[];
  students: Map<string, Student>;
  campuses: { id: string; name: string }[];
  classes: { id: string; name: string }[];
  onClose: () => void;
}) {
  const [campus, setCampus] = useState("all");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  const rows = useMemo(
    () =>
      defaulters(vouchers, today).filter(
        (r) => campus === "all" || students.get(r.studentId)?.campus_id === campus,
      ),
    [vouchers, today, campus, students],
  );
  const grade = (id: string) =>
    classes.find((c) => c.id === students.get(id)?.class_id)?.name ?? "—";
  const print = () => {
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(
      `<html><head><title>Fee Defaulters</title><style>body{font:12px Arial}table{width:100%;border-collapse:collapse}th,td{padding:8px;border:1px solid #ccc;text-align:left}thead{display:table-header-group}tr{break-inside:avoid}.critical{font-weight:bold}</style></head><body><h1>${escapeHtml(getActiveTenantName())}</h1><h2>Fee defaulters · ${escapeHtml(today)}</h2><p>${escapeHtml(campuses.find((c) => c.id === campus)?.name ?? "All campuses")} · ${rows.length} students · Total ${money(rows.reduce((t, r) => t + r.balance, 0))}</p><table><thead><tr><th>Student ID</th><th>Student</th><th>Grade / Section</th><th>Unpaid months</th><th>Outstanding</th><th>Flag</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${escapeHtml(students.get(r.studentId)?.code)}</td><td>${escapeHtml(students.get(r.studentId)?.name)}</td><td>${escapeHtml(grade(r.studentId))} / ${escapeHtml(students.get(r.studentId)?.sectionName ?? "—")}</td><td>${r.months.map(month).join(", ")}</td><td>${money(r.balance)}</td><td class="critical">${r.critical ? "3+ months unpaid" : ""}</td></tr>`).join("")}</tbody></table></body></html>`,
    );
    w.document.close();
    w.print();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-5xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Fee defaulters</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Select value={campus} onValueChange={setCampus}>
            <SelectTrigger className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All campuses</SelectItem>
              {campuses.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-sm font-medium">
            {rows.length} students · {money(rows.reduce((t, r) => t + r.balance, 0))}
          </span>
          <Button variant="outline" onClick={print} disabled={!rows.length}>
            <Printer className="mr-2 h-4 w-4" />
            Print report
          </Button>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Student</TableHead>
              <TableHead>Grade / Section</TableHead>
              <TableHead>Unpaid months</TableHead>
              <TableHead>Outstanding</TableHead>
              <TableHead>Flag</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.studentId}>
                <TableCell>
                  {students.get(r.studentId)?.name}
                  <div className="text-xs text-muted-foreground">
                    {students.get(r.studentId)?.code}
                  </div>
                </TableCell>
                <TableCell>
                  {grade(r.studentId)} / {students.get(r.studentId)?.sectionName ?? "—"}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {r.months.map(month).join(", ")}
                </TableCell>
                <TableCell className="tabular-nums whitespace-nowrap">{money(r.balance)}</TableCell>
                <TableCell>
                  {r.critical && <Badge variant="destructive">3+ months unpaid</Badge>}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">
                  No overdue fees.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </DialogContent>
    </Dialog>
  );
}
