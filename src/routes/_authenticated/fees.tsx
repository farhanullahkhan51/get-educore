import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";
import { BatchGenerator } from "@/components/fees/batch-generator";
import { DefaultersDialog } from "@/components/fees/defaulters-dialog";
import { feeLines } from "@/lib/fee-rules";
import { getChallanVerifyToken } from "@/lib/challan-verify.functions";
import { escapeDeep, escapeHtml } from "@/lib/html-escape";
import { getActiveTenant, getActiveTenantName } from "@/lib/tenant-context";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetch-all";
import { parseStatement, statementKey } from "@/lib/bank-statement";
import { PageHeader } from "@/components/layout/page-header";
import { LayoutMenu } from "@/components/layout/layout-menu";
import { useModuleLayout } from "@/lib/ui-prefs";
import { useArranged, byText, densityCell } from "@/lib/ui-arrange";
import { ActiveFilterChip, FilteredEmptyState } from "@/components/layout/filter-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { EditableTabs } from "@/components/layout/editable";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import QRCode from "qrcode";
import {
  Plus,
  Pencil,
  Trash2,
  Wallet,
  AlertTriangle,
  CheckCircle2,
  Upload,
  Link2,
  Eye,
  Printer,
} from "lucide-react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { FeatureGate } from "@/components/layout/feature-gate";

export const Route = createFileRoute("/_authenticated/fees")({
  head: () => ({
    meta: [
      { title: "Fees & Finance | EduCore" },
      {
        name: "description",
        content: "Manage itemized student fees, payment accounts, and overdue balances.",
      },
      { property: "og:title", content: "Fees & Finance | EduCore" },
      { property: "og:description", content: "Manage student fees and outstanding balances." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: GatedFeesPage,
});

type FeeStructure = {
  id: string;
  campus_id: string;
  program_id: string | null;
  class_id: string | null;
  name: string;
  category: "tuition" | "admission" | "exam" | "transport" | "hostel" | "other";
  amount: number;
  frequency: "monthly" | "term" | "annual" | "one_time";
  academic_year: string | null;
  active: boolean;
  notes: string | null;
};

type Challan = {
  id: string;
  challan_no: string;
  campus_id: string;
  student_id: string;
  category: FeeStructure["category"];
  period_label: string | null;
  issue_date: string;
  due_date: string;
  gross_amount: number;
  discount_amount: number;
  fine_amount: number;
  paid_amount: number;
  status: "unpaid" | "partial" | "paid" | "waived" | "overdue";
  paid_on: string | null;
  scholarship_id: string | null;
  fee_structure_id: string | null;
  notes: string | null;
  line_items?: unknown;
  is_new_admission?: boolean;
  officer_edited_at?: string | null;
};

type Scholarship = {
  id: string;
  campus_id: string;
  student_id: string;
  name: string;
  scholarship_type: "percentage" | "fixed";
  value: number;
  status: "active" | "expired" | "revoked";
  reason: string | null;
  starts_on: string | null;
  ends_on: string | null;
};

type BankTxn = {
  id: string;
  campus_id: string;
  bank_account_id: string | null;
  txn_date: string;
  reference: string | null;
  description: string | null;
  amount: number;
  matched_challan_id: string | null;
};

type BankAccount = {
  id: string;
  campus_id: string;
  bank_name: string;
  account_title: string;
  account_number: string;
  iban: string | null;
  branch: string | null;
  active: boolean;
};

const PKR = new Intl.NumberFormat("en-PK", {
  style: "currency",
  currency: "PKR",
  maximumFractionDigits: 0,
});

function statusBadge(s: Challan["status"]) {
  const cls: Record<string, string> = {
    unpaid: "bg-muted text-foreground",
    partial: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
    paid: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
    waived: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
    overdue: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  };
  return <Badge className={cls[s]}>{s}</Badge>;
}

function FeesPage() {
  const { data: user } = useCurrentUser();
  const canManage = !!user?.roles.some((r) =>
    [
      "super_admin",
      "campus_admin",
      "finance_officer",
      "admissions_officer",
      "educore_ceo",
    ].includes(r),
  );

  const { data: campuses } = useQuery({
    queryKey: ["campuses"],
    queryFn: async () =>
      (await supabase.from("campuses").select("id, name, code").order("name")).data ?? [],
  });
  const { data: programs } = useQuery({
    queryKey: ["programs"],
    queryFn: async () => (await supabase.from("programs").select("id, name, campus_id")).data ?? [],
  });
  const { data: classes } = useQuery({
    queryKey: ["classes"],
    queryFn: async () => (await supabase.from("classes").select("id, name, campus_id")).data ?? [],
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fees & Finance"
        description="Fee structures, challan generation, bank reconciliation, and scholarships."
      />
      {!canManage && (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            You have view-only access to this module.
          </CardContent>
        </Card>
      )}

      <EditableTabs scope="module:fees" fallback="challans" className="space-y-4">
        <TabsContent value="challans">
          <ChallansTab canManage={canManage} campuses={campuses ?? []} classes={classes ?? []} />
        </TabsContent>
        <TabsContent value="structures">
          <StructuresTab
            canManage={canManage}
            campuses={campuses ?? []}
            programs={programs ?? []}
            classes={classes ?? []}
          />
        </TabsContent>
        <TabsContent value="scholarships">
          <ScholarshipsTab canManage={canManage} campuses={campuses ?? []} />
        </TabsContent>
        <TabsContent value="bank">
          <BankTab canManage={canManage} campuses={campuses ?? []} />
        </TabsContent>
      </EditableTabs>
    </div>
  );
}

/* --------------------------------- STRUCTURES ---------------------------------- */

function StructuresTab({
  canManage,
  campuses,
  programs,
  classes,
}: {
  canManage: boolean;
  campuses: Array<{ id: string; name: string }>;
  programs: Array<{ id: string; name: string; campus_id: string }>;
  classes: Array<{ id: string; name: string; campus_id: string }>;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<FeeStructure | null>(null);
  const [campusFilter, setCampusFilter] = useState<string>("all");

  const { data: rows, isLoading } = useQuery({
    queryKey: ["fee_structures"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("fee_structures")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as FeeStructure[];
    },
  });

  const filtered = (rows ?? []).filter(
    (r) => campusFilter === "all" || r.campus_id === campusFilter,
  );

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      campus_id: String(fd.get("campus_id")),
      program_id: (fd.get("program_id") ? String(fd.get("program_id")) : null) as string | null,
      class_id: (fd.get("class_id") ? String(fd.get("class_id")) : null) as string | null,
      name: String(fd.get("name")),
      category: String(fd.get("category")) as FeeStructure["category"],
      amount: Number(fd.get("amount")),
      frequency: String(fd.get("frequency")) as FeeStructure["frequency"],
      academic_year: String(fd.get("academic_year") || "") || null,
      notes: String(fd.get("notes") || "") || null,
      active: fd.get("active") === "on",
    };
    const res = editing
      ? await supabase.from("fee_structures").update(payload).eq("id", editing.id)
      : await supabase.from("fee_structures").insert(payload);
    if (res.error) return toast.error(res.error.message);
    toast.success(editing ? "Fee structure updated" : "Fee structure created");
    setOpen(false);
    setEditing(null);
    qc.invalidateQueries({ queryKey: ["fee_structures"] });
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this fee structure?")) return;
    const { error } = await supabase.from("fee_structures").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted");
    qc.invalidateQueries({ queryKey: ["fee_structures"] });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Fee Structures</CardTitle>
        </div>
        <div className="flex items-center gap-2">
          <Select value={campusFilter} onValueChange={setCampusFilter}>
            <SelectTrigger className="w-48">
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
          {canManage && (
            <Dialog
              open={open}
              onOpenChange={(o) => {
                setOpen(o);
                if (!o) setEditing(null);
              }}
            >
              <DialogTrigger asChild>
                <Button>
                  <Plus className="mr-2 h-4 w-4" /> New Structure
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg">
                <DialogHeader>
                  <DialogTitle>{editing ? "Edit fee structure" : "New fee structure"}</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-3">
                  <div>
                    <Label>Campus</Label>
                    <Select name="campus_id" defaultValue={editing?.campus_id} required>
                      <SelectTrigger>
                        <SelectValue placeholder="Select campus" />
                      </SelectTrigger>
                      <SelectContent>
                        {campuses.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label>Program (optional)</Label>
                      <Select name="program_id" defaultValue={editing?.program_id ?? undefined}>
                        <SelectTrigger>
                          <SelectValue placeholder="Any" />
                        </SelectTrigger>
                        <SelectContent>
                          {programs.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {p.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>Class (optional)</Label>
                      <Select name="class_id" defaultValue={editing?.class_id ?? undefined}>
                        <SelectTrigger>
                          <SelectValue placeholder="Any" />
                        </SelectTrigger>
                        <SelectContent>
                          {classes.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <Label>Name</Label>
                    <Input
                      name="name"
                      defaultValue={editing?.name}
                      required
                      placeholder="e.g. Monthly Tuition — Grade 9"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <Label>Category</Label>
                      <Select name="category" defaultValue={editing?.category ?? "tuition"}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {["tuition", "admission", "exam", "transport", "hostel", "other"].map(
                            (c) => (
                              <SelectItem key={c} value={c}>
                                {c}
                              </SelectItem>
                            ),
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>Amount (PKR)</Label>
                      <Input
                        name="amount"
                        type="number"
                        min="0"
                        step="1"
                        defaultValue={editing?.amount}
                        required
                      />
                    </div>
                    <div>
                      <Label>Frequency</Label>
                      <Select name="frequency" defaultValue={editing?.frequency ?? "monthly"}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {["monthly", "term", "annual", "one_time"].map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <Label>Academic Year</Label>
                    <Input
                      name="academic_year"
                      defaultValue={editing?.academic_year ?? ""}
                      placeholder="2025-26"
                    />
                  </div>
                  <div>
                    <Label>Notes</Label>
                    <Textarea name="notes" defaultValue={editing?.notes ?? ""} rows={2} />
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="active" defaultChecked={editing?.active ?? true} />{" "}
                    Active
                  </label>
                  <DialogFooter>
                    <Button type="submit">{editing ? "Update" : "Create"}</Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">No fee structures yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Frequency</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Year</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell>{r.category}</TableCell>
                  <TableCell>{r.frequency}</TableCell>
                  <TableCell className="text-right">{PKR.format(r.amount)}</TableCell>
                  <TableCell>{r.academic_year ?? "—"}</TableCell>
                  <TableCell>
                    {r.active ? <Badge>Active</Badge> : <Badge variant="secondary">Inactive</Badge>}
                  </TableCell>
                  <TableCell className="text-right">
                    {canManage && (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => {
                            setEditing(r);
                            setOpen(true);
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="ghost" onClick={() => handleDelete(r.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/* --------------------------------- CHALLANS ------------------------------------ */

function ChallansTab({
  canManage,
  campuses,
  classes,
}: {
  canManage: boolean;
  campuses: Array<{ id: string; name: string; code: string }>;
  classes: Array<{ id: string; name: string; campus_id: string }>;
}) {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [campusFilter, setCampusFilter] = useState<string>("all");
  const { data: currentUser } = useCurrentUser();
  const unrestricted = !!currentUser?.roles.some((r) => ["super_admin", "educore_ceo"].includes(r));
  const [defaultersOpen, setDefaultersOpen] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [payingFor, setPayingFor] = useState<Challan | null>(null);
  const [viewing, setViewing] = useState<Challan | null>(null);
  const [editing, setEditing] = useState<Challan | null>(null);

  const { data: challans, isLoading } = useQuery({
    queryKey: ["fee_challans"],
    queryFn: async () =>
      (await fetchAllRows<Challan>(
        (from, to) =>
          supabase
            .from("fee_challans")
            .select("*")
            .order("due_date", { ascending: false })
            .range(from, to) as any,
      )) as Challan[],
  });

  const { data: students } = useQuery({
    queryKey: ["students-min"],
    queryFn: async () =>
      await fetchAllRows<any>(
        (from, to) =>
          supabase
            .from("students")
            .select(
              "id, student_code, first_name, last_name, campus_id, class_id, section_id, status, is_new_admission, sections(name)",
            )
            .order("first_name")
            .range(from, to) as any,
      ),
  });
  const { data: structures } = useQuery({
    queryKey: ["fee_structures"],
    queryFn: async () =>
      (await supabase.from("fee_structures").select("*").eq("active", true)).data ?? [],
  });
  const { data: scholarships } = useQuery({
    queryKey: ["scholarships"],
    queryFn: async () =>
      (await supabase.from("scholarships").select("*").eq("status", "active")).data ?? [],
  });

  const studentMap = useMemo(() => {
    const m = new Map<
      string,
      {
        code: string;
        name: string;
        campus_id: string;
        class_id: string | null;
        sectionName?: string;
      }
    >();
    (students ?? []).forEach((s: any) =>
      m.set(s.id, {
        code: s.student_code,
        name: `${s.first_name} ${s.last_name}`,
        campus_id: s.campus_id,
        class_id: s.class_id,
        sectionName: s.sections?.name ?? "—",
      }),
    );
    return m;
  }, [students]);

  const filtered = (challans ?? []).filter((c) => {
    if (statusFilter !== "all" && c.status !== statusFilter) return false;
    if (campusFilter !== "all" && c.campus_id !== campusFilter) return false;
    return true;
  });

  const { layout } = useModuleLayout("fees");
  const showCol = (k: string) => !layout.hidden.includes(k);
  const cellCls = densityCell(layout.density);
  const structMap = useMemo(
    () => new Map((structures ?? []).map((s: any) => [s.id, s])),
    [structures],
  );
  const netOf = (c: Challan) =>
    Number(c.gross_amount) - Number(c.discount_amount) + Number(c.fine_amount);
  const today = new Date().toISOString().slice(0, 10);
  const effStatus = (c: Challan) =>
    c.status !== "waived" && netOf(c) - Number(c.paid_amount) > 0 && c.due_date < today
      ? "overdue"
      : c.status;
  const categoryOf = (c: Challan) =>
    (structMap.get((c as any).fee_structure_id) as any)?.category ?? "Uncategorised";
  const campusName = (id: string) => campuses.find((x) => x.id === id)?.name ?? "—";
  const arranged = useArranged<Challan>(filtered, layout, {
    group: {
      status: (c) => effStatus(c),
      category: (c) => String(categoryOf(c)),
      campus: (c) => campusName(c.campus_id),
    },
    filter: {
      unpaid: (c) => effStatus(c) !== "paid" && c.status !== "waived",
      paid: (c) => c.status === "paid",
    },
    sort: {
      due: (a, b) => (a.due_date < b.due_date ? 1 : a.due_date > b.due_date ? -1 : 0),
      amount: (a, b) => netOf(b) - netOf(a),
      student: byText((c) => studentMap.get(c.student_id)?.name ?? ""),
    },
  });
  const inView = arranged.reduce((n, g) => n + g.rows.length, 0);

  const { data: totals } = useQuery({
    queryKey: ["fee-totals", campusFilter],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fee_totals", {
        _campus: campusFilter === "all" ? undefined : campusFilter,
      });
      if (error) throw error;
      return (data ?? {}) as unknown as {
        billed?: number;
        collected?: number;
        outstanding?: number;
        overdue?: number;
        defaulters?: number;
      };
    },
  });

  const kpi = useMemo(
    () => ({
      totalDue: Number(totals?.billed ?? 0),
      totalCollected: Number(totals?.collected ?? 0),
      outstanding: Number(totals?.outstanding ?? 0),
      defaulters: Number(totals?.defaulters ?? 0),
    }),
    [totals],
  );

  async function markPaid(c: Challan, amount: number, ref: string) {
    const net = Number(c.gross_amount) - Number(c.discount_amount) + Number(c.fine_amount);
    const newPaid = Number(c.paid_amount) + amount;
    const status: Challan["status"] = newPaid >= net ? "paid" : newPaid > 0 ? "partial" : "unpaid";
    const { error } = await supabase
      .from("fee_challans")
      .update({
        paid_amount: newPaid,
        status,
        paid_on: status === "paid" ? new Date().toISOString().slice(0, 10) : c.paid_on,
      })
      .eq("id", c.id);
    if (error) return toast.error(error.message);
    await supabase.from("fee_ledger").insert({
      campus_id: c.campus_id,
      challan_id: c.id,
      entry_type: "payment",
      amount,
      notes: ref || null,
    });
    toast.success("Payment recorded");
    setPayingFor(null);
    qc.invalidateQueries({ queryKey: ["fee_challans"] });
    qc.invalidateQueries({ queryKey: ["fee-totals"] });
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this challan?")) return;
    const { error } = await supabase.from("fee_challans").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted");
    qc.invalidateQueries({ queryKey: ["fee_challans"] });
    qc.invalidateQueries({ queryKey: ["fee-totals"] });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-4">
        <KpiCard
          icon={<Wallet className="h-4 w-4" />}
          label="Total Billed"
          value={PKR.format(kpi.totalDue)}
        />
        <KpiCard
          icon={<CheckCircle2 className="h-4 w-4" />}
          label="Collected"
          value={PKR.format(kpi.totalCollected)}
        />
        <KpiCard
          icon={<Wallet className="h-4 w-4" />}
          label="Outstanding"
          value={PKR.format(kpi.outstanding)}
        />
        <KpiCard
          icon={<AlertTriangle className="h-4 w-4" />}
          label="Defaulters"
          value={String(kpi.defaulters)}
          tone="danger"
        />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
          <CardTitle>Challans</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={campusFilter} onValueChange={setCampusFilter}>
              <SelectTrigger className="w-40">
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
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {["unpaid", "partial", "paid", "overdue", "waived"].map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={() => setDefaultersOpen(true)}>
              <AlertTriangle className="mr-2 h-4 w-4" />
              Fee defaulters
            </Button>
            <ActiveFilterChip module="fees" />
            <LayoutMenu module="fees" />
            {canManage && (
              <LateFineButton campuses={campuses} onDone={() => qc.invalidateQueries()} />
            )}
            {canManage && (
              <CombineVouchersButton
                challans={challans ?? []}
                studentMap={studentMap}
                onDone={(c) => {
                  qc.invalidateQueries({ queryKey: ["fee_challans"] });
                  const cp = campuses.find((x) => x.id === c.campus_id);
                  void printChallan(c, studentMap.get(c.student_id), cp);
                }}
              />
            )}
            {canManage && (
              <Button onClick={() => setGeneratorOpen(true)}>
                <Plus className="mr-2 h-4 w-4" /> Generate Challans
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">No challans yet.</p>
          ) : inView === 0 ? (
            <div className="text-sm text-muted-foreground">
              <FilteredEmptyState module="fees" noun="challans" />
            </div>
          ) : (
            arranged.map((group) => (
              <div key={group.key || "all"} className="space-y-2">
                {group.label && (
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                      {group.label}
                    </h3>
                    <span className="text-xs text-muted-foreground">{group.rows.length}</span>
                    <div className="h-px flex-1 bg-border" />
                  </div>
                )}
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Challan #</TableHead>
                      <TableHead>Student</TableHead>
                      {showCol("category") && <TableHead>Category</TableHead>}
                      {showCol("campus") && <TableHead>Campus</TableHead>}
                      {showCol("period") && <TableHead>Period</TableHead>}
                      <TableHead>Due</TableHead>
                      <TableHead className="text-right">Net</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.rows.map((c) => {
                      const s = studentMap.get(c.student_id);
                      const net = netOf(c);
                      const isOverdue = effStatus(c) === "overdue";
                      return (
                        <TableRow key={c.id}>
                          <TableCell className={`font-mono text-xs ${cellCls}`}>
                            {c.challan_no}
                            {c.is_new_admission && (
                              <Badge className="mt-1 block w-fit bg-info/10 text-info border-info/20">
                                New Admission
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className={cellCls}>
                            <div className="text-sm">{s?.name ?? "—"}</div>
                            <div className="text-xs text-muted-foreground">{s?.code ?? ""}</div>
                          </TableCell>
                          {showCol("category") && (
                            <TableCell className={cellCls}>{String(categoryOf(c))}</TableCell>
                          )}
                          {showCol("campus") && (
                            <TableCell className={cellCls}>{campusName(c.campus_id)}</TableCell>
                          )}
                          {showCol("period") && (
                            <TableCell className={cellCls}>{c.period_label ?? "—"}</TableCell>
                          )}
                          <TableCell className={cellCls}>
                            <span className={isOverdue ? "text-red-600 font-medium" : ""}>
                              {c.due_date}
                            </span>
                          </TableCell>
                          <TableCell className={`text-right ${cellCls}`}>
                            {PKR.format(net)}
                          </TableCell>
                          <TableCell className={`text-right ${cellCls}`}>
                            {PKR.format(Number(c.paid_amount))}
                          </TableCell>
                          <TableCell className={cellCls}>
                            {(c as any).merged_into ? (
                              <Badge variant="outline">merged</Badge>
                            ) : (
                              statusBadge(isOverdue ? "overdue" : c.status)
                            )}
                          </TableCell>
                          <TableCell className={`text-right ${cellCls}`}>
                            <div className="flex justify-end gap-1">
                              <Button
                                size="icon"
                                variant="ghost"
                                title="View"
                                onClick={() => setViewing(c)}
                              >
                                <Eye className="h-4 w-4" />
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                title="Print"
                                onClick={() =>
                                  printChallan(
                                    c,
                                    studentMap.get(c.student_id),
                                    campuses.find((x) => x.id === c.campus_id),
                                  )
                                }
                              >
                                <Printer className="h-4 w-4" />
                              </Button>
                              {canManage && (
                                <>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    disabled={!unrestricted && !!c.officer_edited_at}
                                    title={
                                      !unrestricted && c.officer_edited_at
                                        ? "Locked · Contact Super Admin"
                                        : "Edit"
                                    }
                                    onClick={() => setEditing(c)}
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                  {c.status !== "paid" && c.status !== "waived" && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => setPayingFor(c)}
                                    >
                                      Record Payment
                                    </Button>
                                  )}
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    title="Delete"
                                    onClick={() => handleDelete(c.id)}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {defaultersOpen && (
        <DefaultersDialog
          vouchers={challans ?? []}
          students={studentMap}
          campuses={campuses}
          classes={classes}
          onClose={() => setDefaultersOpen(false)}
        />
      )}
      {generatorOpen && (
        <BatchGenerator
          open={generatorOpen}
          onOpenChange={setGeneratorOpen}
          campuses={campuses}
          classes={classes}
          students={(students ?? []).filter((s: any) => s.status === "active")}
          structures={(structures ?? []) as any}
          onDone={() => { for (const key of ["fee_challans", "fee-totals", "students", "students-min", "dashboard"]) qc.invalidateQueries({ queryKey: [key] }); }}
        />
      )}

      {payingFor && (
        <Dialog open={!!payingFor} onOpenChange={(o) => !o && setPayingFor(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record Payment — {payingFor.challan_no}</DialogTitle>
              <DialogDescription>
                Net:{" "}
                {PKR.format(
                  Number(payingFor.gross_amount) -
                    Number(payingFor.discount_amount) +
                    Number(payingFor.fine_amount),
                )}
                {" · "}Already paid: {PKR.format(Number(payingFor.paid_amount))}
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                markPaid(payingFor, Number(fd.get("amount")), String(fd.get("reference") || ""));
              }}
              className="space-y-3"
            >
              <div>
                <Label>Amount (PKR)</Label>
                <Input
                  name="amount"
                  type="number"
                  min="1"
                  step="1"
                  required
                  defaultValue={
                    Number(payingFor.gross_amount) -
                    Number(payingFor.discount_amount) +
                    Number(payingFor.fine_amount) -
                    Number(payingFor.paid_amount)
                  }
                />
              </div>
              <div>
                <Label>Reference / Note</Label>
                <Input name="reference" placeholder="Bank txn ID, cash receipt #, etc." />
              </div>
              <DialogFooter>
                <Button type="submit">Save Payment</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {viewing && (
        <ViewChallanDialog
          challan={viewing}
          student={studentMap.get(viewing.student_id)}
          campus={campuses.find((c) => c.id === viewing.campus_id)}
          onClose={() => setViewing(null)}
          onPrint={() =>
            printChallan(
              viewing,
              studentMap.get(viewing.student_id),
              campuses.find((c) => c.id === viewing.campus_id),
            )
          }
        />
      )}

      {editing && (
        <EditChallanDialog
          challan={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            qc.invalidateQueries({ queryKey: ["fee_challans"] });
            qc.invalidateQueries({ queryKey: ["fee-totals"] });
          }}
        />
      )}
    </div>
  );
}

async function printChallan(
  c: Challan,
  student: { code: string; name: string } | undefined,
  campus: { name: string; code: string } | undefined,
) {
  const w = window.open("", "_blank", "width=1100,height=800");
  if (!w) return;
  const [{ t }, stRes, cpRes, bankRes, fsRes] = await Promise.all([
    getChallanVerifyToken({ data: { id: c.id } }),
    supabase
      .from("students")
      .select("classes(name), sections(name)")
      .eq("id", c.student_id)
      .maybeSingle(),
    supabase.from("campuses").select("address, phone, email").eq("id", c.campus_id).maybeSingle(),
    supabase
      .from("bank_accounts")
      .select("bank_name, account_title, account_number, iban, branch")
      .eq("campus_id", c.campus_id)
      .eq("active", true)
      .limit(1),
    c.fee_structure_id
      ? supabase.from("fee_structures").select("name").eq("id", c.fee_structure_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const tenant = getActiveTenant();
  const st = stRes.data as {
    classes?: { name?: string } | null;
    sections?: { name?: string } | null;
  } | null;
  const info = escapeDeep({
    school: getActiveTenantName(),
    campus: campus?.name ?? "",
    address: cpRes.data?.address ?? "",
    phone: cpRes.data?.phone ?? "",
    email: cpRes.data?.email ?? "",
    cls: st?.classes?.name ?? "—",
    sec: st?.sections?.name ?? "—",
    bank: bankRes.data?.[0] ?? null,
    feeName: (fsRes.data as { name?: string } | null)?.name ?? "",
  });
  const logo =
    tenant?.logo_url && /^(https?:|data:image\/)/.test(tenant.logo_url)
      ? escapeHtml(tenant.logo_url)
      : "";
  c = escapeDeep(c);
  student = escapeDeep(student);
  const verifyUrl = `${window.location.origin}/verify/challan/${c.id}?t=${t}`;
  const qr = await QRCode.toDataURL(verifyUrl, {
    margin: 0,
    width: 140,
    errorCorrectionLevel: "M",
  });
  const net = Number(c.gross_amount) - Number(c.discount_amount) + Number(c.fine_amount);
  const balance = net - Number(c.paid_amount);
  const fmt = (n: number) => new Intl.NumberFormat("en-PK", { maximumFractionDigits: 0 }).format(n);
  const monthYear =
    c.period_label ||
    new Date(c.due_date + "T00:00:00").toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
    });
  const lines = (Array.isArray((c as any).line_items) ? (c as any).line_items : []) as {
    label: string;
    amount: number;
  }[];
  const extra = lines.reduce((t, l) => t + Number(l.amount || 0), 0);
  const base = Number(c.gross_amount) - extra;
  const headName = info.feeName || CATEGORY_LABEL[c.category] || `${c.category} fee`;
  const rows = [
    ...(base > 0 || lines.length === 0 ? [[`${headName} — ${monthYear}`, base]] : []),
    ...lines.map((l) => [escapeHtml(String(l.label)), Number(l.amount)]),
  ] as [string, number][];
  const copies = ["Bank Copy", "School Copy", "Student Copy"];
  const bank = info.bank as {
    bank_name: string;
    account_title: string;
    account_number: string;
    iban?: string | null;
    branch?: string | null;
  } | null;
  const copy = (title: string) => `
    <section class="copy">
      <div class="copytag">${title}</div>
      <header>
        ${logo ? `<img class="logo" src="${logo}" alt=""/>` : ""}
        <div class="brand">
          <div class="school">${info.school}</div>
          <div class="sub">${info.campus}</div>
          ${info.address ? `<div class="sub">${info.address}</div>` : ""}
          <div class="sub">${[info.phone, info.email].filter(Boolean).join(" · ")}</div>
        </div>
      </header>
      <div class="bank">${
        bank
          ? `<b>${bank.bank_name}</b>${bank.branch ? ` · ${bank.branch}` : ""}<br/>A/C Title: ${bank.account_title}<br/>A/C No: <b>${bank.account_number}</b>${bank.iban ? `<br/>IBAN: ${bank.iban}` : ""}`
          : "Bank account not set — add it under Fees → Bank"
      }</div>
      <div class="meta">
        <div><span>Voucher #</span>${c.challan_no}${c.is_new_admission ? " · New Admission" : ""}</div>
        <div><span>Student ID</span>${student?.code ?? "—"}</div>
        <div class="w"><span>Student</span>${student?.name ?? "—"}</div>
        <div><span>Class</span>${info.cls}</div>
        <div><span>Section</span>${info.sec}</div>
        <div><span>Issue date</span>${c.issue_date}</div>
        <div><span>Due date</span>${c.due_date}</div>
      </div>
      <table>
        <tbody>
          ${rows.map(([l, a]) => `<tr><td>${l}</td><td class="r">${fmt(a)}</td></tr>`).join("")}
          ${Number(c.discount_amount) > 0 ? `<tr><td>Scholarship</td><td class="r">− ${fmt(Number(c.discount_amount))}</td></tr>` : ""}
          ${Number(c.fine_amount) > 0 ? `<tr><td>Late fee</td><td class="r">${fmt(Number(c.fine_amount))}</td></tr>` : ""}
          <tr class="tot"><td>Total payable (PKR)</td><td class="r">${fmt(net)}</td></tr>
          ${Number(c.paid_amount) > 0 ? `<tr><td>Paid</td><td class="r">${fmt(Number(c.paid_amount))}</td></tr><tr class="tot"><td>Balance</td><td class="r">${fmt(balance)}</td></tr>` : ""}
        </tbody>
      </table>
      <div class="foot"><img class="qr" src="${qr}" alt="Scan to verify"/><div>Scan to check this voucher.<br/>Pay on or before the due date; late payment carries a fine.<br/><br/>Bank stamp & signature</div></div>
    </section>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Voucher ${c.challan_no}</title>
    <style>
      @page{size:A4 landscape;margin:6mm}
      *{box-sizing:border-box}
      body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;margin:0;background:#fff}
      .page{display:grid;grid-template-columns:repeat(3,1fr);gap:0;height:calc(210mm - 12mm)}
      .copy{border-right:1px dashed #64748b;padding:4mm;font-size:9.5px;overflow:hidden;page-break-inside:avoid;break-inside:avoid}
      .copy:last-child{border-right:0}
      .copytag{text-align:center;font-size:8.5px;font-weight:700;text-transform:uppercase;letter-spacing:.15em;border:1px solid #0f172a;padding:1px;margin-bottom:4px}
      header{display:flex;gap:6px;align-items:center;border-bottom:1.5px solid #0f172a;padding-bottom:4px;margin-bottom:4px}
      .logo{width:34px;height:34px;object-fit:contain}
      .school{font-size:12px;font-weight:700;font-family:Georgia,serif;line-height:1.1}
      .sub{font-size:8px;color:#475569;line-height:1.25}
      .bank{font-size:8.5px;background:#f1f5f9;padding:3px 5px;margin-bottom:4px;line-height:1.35}
      .meta{display:grid;grid-template-columns:1fr 1fr;gap:2px 6px;margin-bottom:4px}
      .meta .w{grid-column:span 2}
      .meta span{color:#64748b;display:block;font-size:7px;text-transform:uppercase;letter-spacing:.05em}
      table{width:100%;border-collapse:collapse}
      td{border-bottom:1px solid #e2e8f0;padding:2px 2px}
      .r{text-align:right;white-space:nowrap}
      .tot{font-weight:700;background:#f8fafc}
      .foot{display:flex;gap:6px;align-items:center;margin-top:5px;font-size:7.5px;color:#475569}
      .qr{width:52px;height:52px}
    </style></head><body>
    <div class="page">${copies.map(copy).join("")}</div>
    <script>window.onload=()=>{window.print()}</script>
    </body></html>`;
  w.document.write(html);
  w.document.close();
}

const CATEGORY_LABEL: Record<string, string> = {
  tuition: "Tuition fee",
  admission: "Admission fee",
  exam: "Exam fee",
  transport: "Transport fee",
  hostel: "Hostel fee",
  other: "Fee",
};

function ViewChallanDialog({
  challan,
  student,
  campus,
  onClose,
  onPrint,
}: {
  challan: Challan;
  student: { code: string; name: string } | undefined;
  campus: { name: string; code: string } | undefined;
  onClose: () => void;
  onPrint: () => void;
}) {
  const net =
    Number(challan.gross_amount) - Number(challan.discount_amount) + Number(challan.fine_amount);
  const balance = net - Number(challan.paid_amount);
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between border-b py-1.5 text-sm">
      <span className="text-muted-foreground">{k}</span>
      <span className="font-medium">{v}</span>
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="break-all">Challan {challan.challan_no}</DialogTitle>
          <DialogDescription>{campus?.name ?? ""}</DialogDescription>
        </DialogHeader>
        <div className="space-y-0">
          {row("Student", student?.name ?? "—")}
          {row("Student ID", student?.code ?? "—")}
          {row("Category", challan.category)}
          {row("Period", challan.period_label ?? "—")}
          {row("Issue Date", challan.issue_date)}
          {row("Due Date", challan.due_date)}
          {challan.is_new_admission && (
            <Badge className="bg-info/10 text-info border-info/20">New Admission</Badge>
          )}
          {feeLines(challan.line_items).map((l, i) =>
            row(
              `${l.label}${l.frequency ? ` · ${l.frequency.replace("_", " ")}` : ""}`,
              <span key={i}>{PKR.format(l.amount)}</span>,
            ),
          )}
          {row("Gross", PKR.format(Number(challan.gross_amount)))}
          {row("Scholarship", PKR.format(Number(challan.discount_amount)))}
          {row("Fine", PKR.format(Number(challan.fine_amount)))}
          {row("Net", <strong>{PKR.format(net)}</strong>)}
          {row("Paid", PKR.format(Number(challan.paid_amount)))}
          {row("Balance", <strong>{PKR.format(balance)}</strong>)}
          {row("Status", statusBadge(challan.status))}
          {challan.notes && row("Notes", challan.notes)}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={onPrint}>
            <Printer className="mr-2 h-4 w-4" />
            Print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditChallanDialog({
  challan,
  onClose,
  onDone,
}: {
  challan: Challan;
  onClose: () => void;
  onDone: () => void;
}) {
  const { data: user } = useCurrentUser();
  const unrestricted = !!user?.roles.some((r) => ["super_admin", "educore_ceo"].includes(r));
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState(() => feeLines(challan.line_items));
  const [pending, setPending] = useState<
    Database["public"]["Tables"]["fee_challans"]["Update"] | null
  >(null);
  const gross = lines.reduce((t, l) => t + l.amount, 0);
  async function save(payload: Database["public"]["Tables"]["fee_challans"]["Update"]) {
    setBusy(true);
    const { error } = await supabase.rpc("edit_fee_challan", {
      _id: challan.id,
      _changes: payload as Database["public"]["Tables"]["fee_challans"]["Row"]["line_items"],
    });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Challan updated");
    onDone();
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const amount = lines.length ? gross : Number(fd.get("gross_amount"));
    const discount = Number(fd.get("discount_amount"));
    if (discount > amount) return toast.error("Scholarship cannot exceed fee amount");
    setPending({
      period_label: String(fd.get("period_label")),
      due_date: String(fd.get("due_date")),
      gross_amount: amount,
      discount_amount: discount,
      fine_amount: Number(fd.get("fine_amount")),
      notes: String(fd.get("notes") || "") || null,
      ...(lines.length ? { line_items: lines.map((l) => ({ ...l })) } : {}),
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-all">Edit Challan {challan.challan_no}</DialogTitle>
        </DialogHeader>
        {challan.is_new_admission && (
          <Badge className="bg-info/10 text-info border-info/20">New Admission</Badge>
        )}
        {pending ? (
          <div className="space-y-4">
            <p className="text-sm">
              {unrestricted
                ? "Confirm these fee changes?"
                : "Confirm your one-time edit. After saving, this challan will be locked; contact your Super Admin for further changes."}
            </p>
            <p className="font-medium">
              Fee: {PKR.format(Number(pending["gross_amount"]))} · Scholarship:{" "}
              {PKR.format(Number(pending["discount_amount"]))}
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPending(null)}>
                Back
              </Button>
              <Button disabled={busy} onClick={() => save(pending)}>
                {busy ? "Saving…" : "Confirm & save"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Period</Label>
                <Input name="period_label" defaultValue={challan.period_label ?? ""} />
              </div>
              <div>
                <Label>Due date</Label>
                <Input type="date" name="due_date" required defaultValue={challan.due_date} />
              </div>
            </div>
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_120px] items-center gap-3">
                <Label>
                  {l.label}
                  <span className="block text-xs text-muted-foreground">
                    {l.frequency?.replace("_", " ")}
                  </span>
                </Label>
                <Input
                  aria-label={l.label}
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={l.amount}
                  onChange={(e) =>
                    setLines((p) =>
                      p.map((v, n) => (n === i ? { ...v, amount: Number(e.target.value) } : v)),
                    )
                  }
                />
              </div>
            ))}
            <div>
              <Label>Gross (PKR)</Label>
              <Input
                name="gross_amount"
                type="number"
                min="0"
                step="0.01"
                required
                {...(lines.length
                  ? { value: gross, readOnly: true }
                  : { defaultValue: Number(challan.gross_amount) })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Scholarship (PKR)</Label>
                <Input
                  name="discount_amount"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={Number(challan.discount_amount)}
                  required
                />
              </div>
              <div>
                <Label>Fine (PKR)</Label>
                <Input
                  name="fine_amount"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={Number(challan.fine_amount)}
                  required
                />
              </div>
            </div>
            <div>
              <Label>Notes</Label>
              <Textarea name="notes" defaultValue={challan.notes ?? ""} />
            </div>
            <DialogFooter>
              <Button variant="outline" type="button" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!unrestricted && !!challan.officer_edited_at}>
                Review changes
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function KpiCard({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: "danger";
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground">
          {icon} {label}
        </div>
        <div
          className={`mt-2 font-serif text-2xl font-semibold ${tone === "danger" ? "text-red-600" : ""}`}
        >
          {value}
        </div>
      </CardContent>
    </Card>
  );
}

/* -------------------------- CHALLAN BULK GENERATOR ----------------------------- */

/* --------------------------------- SCHOLARSHIPS -------------------------------- */

function ScholarshipsTab({
  canManage,
  campuses,
}: {
  canManage: boolean;
  campuses: Array<{ id: string; name: string }>;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Scholarship | null>(null);

  const { data: rows, isLoading } = useQuery({
    queryKey: ["scholarships"],
    queryFn: async () =>
      ((await supabase.from("scholarships").select("*").order("created_at", { ascending: false }))
        .data as Scholarship[]) ?? [],
  });
  const { data: students } = useQuery({
    queryKey: ["students-min"],
    queryFn: async () =>
      await fetchAllRows<any>(
        (from, to) =>
          supabase
            .from("students")
            .select("id, student_code, first_name, last_name, campus_id")
            .order("first_name")
            .range(from, to) as any,
      ),
  });

  const studentMap = useMemo(() => {
    const m = new Map<string, string>();
    (students ?? []).forEach((s: any) =>
      m.set(s.id, `${s.first_name} ${s.last_name} (${s.student_code})`),
    );
    return m;
  }, [students]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const student_id = String(fd.get("student_id"));
    const student = (students ?? []).find((s: any) => s.id === student_id) as any;
    if (!student) return toast.error("Pick a student");
    const payload = {
      campus_id: student.campus_id,
      student_id,
      name: String(fd.get("name")),
      scholarship_type: String(fd.get("scholarship_type")) as Scholarship["scholarship_type"],
      value: Number(fd.get("value")),
      reason: String(fd.get("reason") || "") || null,
      status: String(fd.get("status")) as Scholarship["status"],
      starts_on: String(fd.get("starts_on") || "") || null,
      ends_on: String(fd.get("ends_on") || "") || null,
    };
    const res = editing
      ? await supabase.from("scholarships").update(payload).eq("id", editing.id)
      : await supabase.from("scholarships").insert(payload);
    if (res.error) return toast.error(res.error.message);
    toast.success(editing ? "Scholarship updated" : "Scholarship granted");
    setOpen(false);
    setEditing(null);
    qc.invalidateQueries({ queryKey: ["scholarships"] });
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this scholarship?")) return;
    const { error } = await supabase.from("scholarships").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted");
    qc.invalidateQueries({ queryKey: ["scholarships"] });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle>Scholarships</CardTitle>
        {canManage && (
          <Dialog
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (!o) setEditing(null);
            }}
          >
            <DialogTrigger asChild>
              <Button>
                <Plus className="mr-2 h-4 w-4" /> Grant Scholarship
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{editing ? "Edit scholarship" : "Grant scholarship"}</DialogTitle>
              </DialogHeader>
              <form onSubmit={handleSubmit} className="space-y-3">
                <div>
                  <Label>Student</Label>
                  <Select name="student_id" defaultValue={editing?.student_id} required>
                    <SelectTrigger>
                      <SelectValue placeholder="Pick a student" />
                    </SelectTrigger>
                    <SelectContent>
                      {(students ?? []).map((s: any) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.first_name} {s.last_name} ({s.student_code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Name / Title</Label>
                  <Input
                    name="name"
                    defaultValue={editing?.name}
                    required
                    placeholder="Merit-based, Need-based, etc."
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Type</Label>
                    <Select
                      name="scholarship_type"
                      defaultValue={editing?.scholarship_type ?? "percentage"}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="percentage">Percentage (%)</SelectItem>
                        <SelectItem value="fixed">Fixed (PKR)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Value</Label>
                    <Input
                      name="value"
                      type="number"
                      min="0"
                      step="0.01"
                      defaultValue={editing?.value}
                      required
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Starts on</Label>
                    <Input name="starts_on" type="date" defaultValue={editing?.starts_on ?? ""} />
                  </div>
                  <div>
                    <Label>Ends on</Label>
                    <Input name="ends_on" type="date" defaultValue={editing?.ends_on ?? ""} />
                  </div>
                </div>
                <div>
                  <Label>Status</Label>
                  <Select name="status" defaultValue={editing?.status ?? "active"}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["active", "expired", "revoked"].map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Reason / Notes</Label>
                  <Textarea name="reason" defaultValue={editing?.reason ?? ""} rows={2} />
                </div>
                <DialogFooter>
                  <Button type="submit">{editing ? "Update" : "Grant"}</Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (rows ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No scholarships yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(rows ?? []).map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-sm">{studentMap.get(r.student_id) ?? "—"}</TableCell>
                  <TableCell>{r.name}</TableCell>
                  <TableCell>{r.scholarship_type}</TableCell>
                  <TableCell className="text-right">
                    {r.scholarship_type === "percentage" ? `${r.value}%` : PKR.format(r.value)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.status === "active" ? "default" : "secondary"}>
                      {r.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {canManage && (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => {
                            setEditing(r);
                            setOpen(true);
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="ghost" onClick={() => handleDelete(r.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/* --------------------------------- BANK RECON ---------------------------------- */

const RECON_LABEL: Record<string, { label: string; cls: string }> = {
  matched: { label: "settled", cls: "bg-emerald-100 text-emerald-800" },
  partial: { label: "partial", cls: "bg-amber-100 text-amber-800" },
  overpaid: { label: "overpaid", cls: "bg-amber-100 text-amber-800" },
  duplicate: { label: "already credited", cls: "bg-muted text-muted-foreground" },
  review: { label: "needs review", cls: "bg-destructive/10 text-destructive" },
  ambiguous: { label: "needs review", cls: "bg-destructive/10 text-destructive" },
  unknown: { label: "unknown deposit", cls: "bg-destructive/10 text-destructive" },
  unmatched: { label: "unmatched", cls: "" },
};

function ReconBadge({ status }: { status: string }) {
  const s = RECON_LABEL[status] ?? RECON_LABEL.unmatched;
  return s.cls ? (
    <Badge className={s.cls}>{s.label}</Badge>
  ) : (
    <Badge variant="secondary">{s.label}</Badge>
  );
}

function BankTab({
  canManage,
  campuses,
}: {
  canManage: boolean;
  campuses: Array<{ id: string; name: string }>;
}) {
  const qc = useQueryClient();
  const [campusId, setCampusId] = useState<string>("");
  const [importOpen, setImportOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<BankAccount | null>(null);
  const [matching, setMatching] = useState<BankTxn | null>(null);

  const { data: accounts } = useQuery({
    queryKey: ["bank_accounts"],
    queryFn: async () =>
      ((await supabase.from("bank_accounts").select("*").order("bank_name"))
        .data as BankAccount[]) ?? [],
  });

  const { data: txns, isLoading } = useQuery({
    queryKey: ["bank_transactions"],
    queryFn: async () =>
      (await fetchAllRows<BankTxn>(
        (from, to) =>
          supabase
            .from("bank_transactions")
            .select("*")
            .order("txn_date", { ascending: false })
            .range(from, to) as any,
      )) as BankTxn[],
  });

  const filteredTxns = (txns ?? []).filter((t) => !campusId || t.campus_id === campusId);
  const filteredAccounts = (accounts ?? []).filter((a) => !campusId || a.campus_id === campusId);

  async function handleAccountSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {
      campus_id: String(fd.get("campus_id")),
      bank_name: String(fd.get("bank_name")),
      account_title: String(fd.get("account_title")),
      account_number: String(fd.get("account_number")),
      iban: String(fd.get("iban") || "") || null,
      branch: String(fd.get("branch") || "") || null,
      active: fd.get("active") === "on",
    };
    const res = editingAccount
      ? await supabase.from("bank_accounts").update(payload).eq("id", editingAccount.id)
      : await supabase.from("bank_accounts").insert(payload);
    if (res.error) return toast.error(res.error.message);
    toast.success(editingAccount ? "Bank account updated" : "Bank account added");
    setAccountOpen(false);
    setEditingAccount(null);
    qc.invalidateQueries({ queryKey: ["bank_accounts"] });
  }

  async function handleAccountDelete(id: string) {
    if (!confirm("Delete this bank account?")) return;
    const { error } = await supabase.from("bank_accounts").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted");
    qc.invalidateQueries({ queryKey: ["bank_accounts"] });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>Bank Accounts</CardTitle>
          <div className="flex items-center gap-2">
            <Select
              value={campusId || "all"}
              onValueChange={(v) => setCampusId(v === "all" ? "" : v)}
            >
              <SelectTrigger className="w-44">
                <SelectValue placeholder="All campuses" />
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
            {canManage && (
              <Dialog
                open={accountOpen}
                onOpenChange={(o) => {
                  setAccountOpen(o);
                  if (!o) setEditingAccount(null);
                }}
              >
                <DialogTrigger asChild>
                  <Button variant="outline" onClick={() => setEditingAccount(null)}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add Account
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>
                      {editingAccount ? "Edit bank account" : "Add bank account"}
                    </DialogTitle>
                  </DialogHeader>
                  <form onSubmit={handleAccountSubmit} className="space-y-3">
                    <div>
                      <Label>Campus</Label>
                      <Select name="campus_id" required defaultValue={editingAccount?.campus_id}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select campus" />
                        </SelectTrigger>
                        <SelectContent>
                          {campuses.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label>Bank Name</Label>
                        <Input
                          name="bank_name"
                          required
                          defaultValue={editingAccount?.bank_name ?? ""}
                        />
                      </div>
                      <div>
                        <Label>Branch</Label>
                        <Input name="branch" defaultValue={editingAccount?.branch ?? ""} />
                      </div>
                    </div>
                    <div>
                      <Label>Account Title</Label>
                      <Input
                        name="account_title"
                        required
                        defaultValue={editingAccount?.account_title ?? ""}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label>Account Number</Label>
                        <Input
                          name="account_number"
                          required
                          defaultValue={editingAccount?.account_number ?? ""}
                        />
                      </div>
                      <div>
                        <Label>IBAN</Label>
                        <Input name="iban" defaultValue={editingAccount?.iban ?? ""} />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="active"
                        defaultChecked={editingAccount?.active ?? true}
                      />{" "}
                      Active
                    </label>
                    <DialogFooter>
                      <Button type="submit">{editingAccount ? "Update" : "Add"}</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
            {canManage && (
              <Button onClick={() => setImportOpen(true)}>
                <Upload className="mr-2 h-4 w-4" /> Import CSV
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0 sm:p-6">
          {filteredAccounts.length === 0 ? (
            <p className="text-sm text-muted-foreground p-6">No bank accounts yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="whitespace-nowrap">Bank</TableHead>
                    <TableHead className="whitespace-nowrap">Title</TableHead>
                    <TableHead className="whitespace-nowrap">Number</TableHead>
                    <TableHead className="whitespace-nowrap">Branch</TableHead>
                    <TableHead className="whitespace-nowrap">Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredAccounts.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="max-w-[160px] truncate whitespace-nowrap">
                        {a.bank_name}
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate whitespace-nowrap">
                        {a.account_title}
                      </TableCell>
                      <TableCell className="font-mono text-xs max-w-[180px] truncate whitespace-nowrap">
                        {a.account_number}
                      </TableCell>
                      <TableCell className="max-w-[160px] truncate whitespace-nowrap">
                        {a.branch ?? "—"}
                      </TableCell>
                      <TableCell>
                        {a.active ? (
                          <Badge>Active</Badge>
                        ) : (
                          <Badge variant="secondary">Inactive</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {canManage && (
                          <div className="flex justify-end gap-1">
                            <Button
                              size="icon"
                              variant="ghost"
                              title="Edit"
                              onClick={() => {
                                setEditingAccount(a);
                                setAccountOpen(true);
                              }}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              title="Delete"
                              onClick={() => handleAccountDelete(a.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>Bank Transactions</CardTitle>
          {canManage && (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                const { data, error } = await supabase.rpc(
                  "auto_reconcile_bank_transactions" as any,
                  { _batch: null },
                );
                if (error) return toast.error(error.message);
                const r = (data ?? {}) as Record<string, number>;
                toast.success(
                  `${r.matched ?? 0} settled · ${r.partial ?? 0} partial · ${(r.review ?? 0) + (r.unknown ?? 0)} need review`,
                );
                qc.invalidateQueries({ queryKey: ["bank_transactions"] });
                qc.invalidateQueries({ queryKey: ["fee_challans"] });
                qc.invalidateQueries({ queryKey: ["fee-totals"] });
              }}
            >
              <CheckCircle2 className="mr-1 h-3 w-3" /> Auto-match pending
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-0 sm:p-6">
          {isLoading ? (
            <p className="text-sm text-muted-foreground p-6">Loading…</p>
          ) : filteredTxns.length === 0 ? (
            <p className="text-sm text-muted-foreground p-6">No transactions imported yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="whitespace-nowrap">Date</TableHead>
                    <TableHead className="whitespace-nowrap">Reference</TableHead>
                    <TableHead className="whitespace-nowrap">Description</TableHead>
                    <TableHead className="whitespace-nowrap text-right">Amount</TableHead>
                    <TableHead className="whitespace-nowrap">Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredTxns.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="whitespace-nowrap">{t.txn_date}</TableCell>
                      <TableCell className="font-mono text-xs max-w-[180px] truncate whitespace-nowrap">
                        {t.reference ?? "—"}
                      </TableCell>
                      <TableCell className="max-w-xs truncate">{t.description ?? "—"}</TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {PKR.format(Number(t.amount))}
                      </TableCell>
                      <TableCell title={(t as any).match_note ?? ""}>
                        <ReconBadge
                          status={
                            (t as any).match_status ??
                            (t.matched_challan_id ? "matched" : "unmatched")
                          }
                        />
                        {(t as any).source === "webhook" && (
                          <Badge variant="outline" className="ml-1">
                            instant
                          </Badge>
                        )}
                        {(t as any).match_note && (
                          <div className="text-[11px] text-muted-foreground max-w-[220px] truncate">
                            {(t as any).match_note}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {canManage &&
                          !t.matched_challan_id &&
                          (t as any).match_status !== "duplicate" && (
                            <Button size="sm" variant="outline" onClick={() => setMatching(t)}>
                              <Link2 className="mr-1 h-3 w-3" /> Match
                            </Button>
                          )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {importOpen && (
        <ImportCsvDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          campuses={campuses}
          accounts={accounts ?? []}
          onDone={() => qc.invalidateQueries({ queryKey: ["bank_transactions"] })}
        />
      )}

      {matching && (
        <MatchDialog
          txn={matching}
          onClose={() => setMatching(null)}
          onDone={() => {
            qc.invalidateQueries({ queryKey: ["bank_transactions"] });
            qc.invalidateQueries({ queryKey: ["fee_challans"] });
            qc.invalidateQueries({ queryKey: ["fee-totals"] });
          }}
        />
      )}
    </div>
  );
}

function ImportCsvDialog({
  open,
  onOpenChange,
  campuses,
  accounts,
  onDone,
}: {
  open: boolean;
  onOpenChange: (b: boolean) => void;
  campuses: Array<{ id: string; name: string }>;
  accounts: BankAccount[];
  onDone: () => void;
}) {
  const [campusId, setCampusId] = useState("");
  const [accountId, setAccountId] = useState<string>("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function onFile(f: File) {
    if (!/\.csv$/i.test(f.name))
      return void toast.error("Only CSV bank statements can be uploaded.");
    const t = await f.text();
    if (/\uFFFD|[\x00-\x08\x0E-\x1F]/.test(t.slice(0, 4000)))
      return void toast.error(
        "That file isn't a readable CSV. Export the statement as CSV and try again.",
      );
    setText(t);
  }

  async function submit() {
    if (!campusId) return toast.error("Pick campus");
    const { rows, skipped } = parseStatement(text);
    if (rows.length === 0)
      return toast.error(
        "No incoming payments found. The file needs a date column and a credit/amount column.",
      );
    setBusy(true);
    const batch = `batch-${Date.now()}`;
    const payload = rows.map((r) => ({
      campus_id: campusId,
      bank_account_id: accountId || null,
      ...r,
      source: "statement",
      external_txn_id: statementKey(r, accountId || null),
      import_batch: batch,
    }));
    const { data: inserted, error } = await supabase
      .from("bank_transactions")
      .upsert(payload as any, { onConflict: "tenant_id,external_txn_id", ignoreDuplicates: true })
      .select("id");
    if (error) {
      setBusy(false);
      return toast.error(error.message);
    }
    const { data: rec, error: e2 } = await supabase.rpc("auto_reconcile_bank_transactions" as any, {
      _batch: batch,
    });
    setBusy(false);
    if (e2) toast.error(`Imported, but auto-matching failed: ${e2.message}`);
    const r = (rec ?? {}) as Record<string, number>;
    const dupes = payload.length - (inserted?.length ?? 0);
    toast.success(
      `${inserted?.length ?? 0} imported · ${r.matched ?? 0} auto-settled · ${r.partial ?? 0} partial · ${(r.review ?? 0) + (r.unknown ?? 0)} need review` +
        (dupes ? ` · ${dupes} already imported` : "") +
        ((r.duplicate ?? 0) ? ` · ${r.duplicate} already credited` : "") +
        (skipped ? ` · ${skipped} non-credit lines skipped` : ""),
      { duration: 10000 },
    );
    onOpenChange(false);
    onDone();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import Bank Statement</DialogTitle>
          <DialogDescription>
            Upload the CSV export from HBL, Meezan, UBL, MCB or any bank. Incoming payments whose
            reference or narration contains a challan number are settled automatically; the rest are
            flagged for review. Re-uploading the same file is safe.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Campus</Label>
            <Select value={campusId} onValueChange={setCampusId}>
              <SelectTrigger>
                <SelectValue placeholder="Select campus" />
              </SelectTrigger>
              <SelectContent>
                {campuses.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Bank Account (optional)</Label>
            <Select value={accountId} onValueChange={setAccountId} disabled={!campusId}>
              <SelectTrigger>
                <SelectValue placeholder="Any" />
              </SelectTrigger>
              <SelectContent>
                {accounts
                  .filter((a) => a.campus_id === campusId)
                  .map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.bank_name} — {a.account_number}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Upload CSV</Label>
            <Input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
            />
          </div>
          <div>
            <Label>Or paste CSV</Label>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              placeholder="date,reference,description,amount&#10;2025-08-05,TX9012,STD-001 tuition,15000"
            />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={busy || !text.trim()}>
            {busy ? "Importing…" : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MatchDialog({
  txn,
  onClose,
  onDone,
}: {
  txn: BankTxn;
  onClose: () => void;
  onDone: () => void;
}) {
  const [query, setQuery] = useState<string>(txn.reference ?? "");
  const { data: candidates } = useQuery({
    queryKey: ["challan-candidates", txn.campus_id],
    queryFn: async () =>
      (await fetchAllRows<Challan>(
        (from, to) =>
          supabase
            .from("fee_challans")
            .select("*")
            .eq("campus_id", txn.campus_id)
            .neq("status", "paid")
            .neq("status", "waived")
            .order("due_date", { ascending: false })
            .range(from, to) as any,
      )) as Challan[],
  });

  const q = query.toLowerCase();
  const list = (candidates ?? []).filter((c) => !q || c.challan_no.toLowerCase().includes(q));

  async function match(c: Challan) {
    const { data, error } = await supabase.rpc("apply_bank_payment" as any, {
      _txn_id: txn.id,
      _challan_id: c.id,
    });
    if (error) return toast.error(error.message);
    const st = (data as any)?.status;
    toast.success(
      st === "partial"
        ? "Partial payment recorded"
        : st === "overpaid"
          ? "Matched — overpayment flagged for review"
          : "Matched",
    );
    onClose();
    onDone();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Match Transaction</DialogTitle>
          <DialogDescription>
            {txn.txn_date} · {PKR.format(Number(txn.amount))} · {txn.description ?? "—"}
          </DialogDescription>
        </DialogHeader>
        <Input
          placeholder="Search challan #"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="max-h-80 overflow-y-auto rounded-md border">
          <Table>
            <TableBody>
              {list.slice(0, 50).map((c) => {
                const net =
                  Number(c.gross_amount) - Number(c.discount_amount) + Number(c.fine_amount);
                return (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-xs">{c.challan_no}</TableCell>
                    <TableCell className="text-right">
                      {PKR.format(net - Number(c.paid_amount))}
                    </TableCell>
                    <TableCell className="w-24 text-right">
                      <Button size="sm" onClick={() => match(c)}>
                        Match
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GatedFeesPage() {
  return (
    <FeatureGate feature="fees" title="Fees & Finance">
      <FeesPage />
    </FeatureGate>
  );
}

function LateFineButton({
  campuses,
  onDone,
}: {
  campuses: { id: string; name: string }[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [campusId, setCampusId] = useState("");
  const [mode, setMode] = useState<"flat" | "percent">("flat");
  const [value, setValue] = useState("500");
  const [busy, setBusy] = useState(false);
  async function run() {
    const v = Number(value);
    if (!campusId) return toast.error("Pick a campus");
    if (!(v > 0) || (mode === "percent" && v > 100)) return toast.error("Enter a valid fine");
    setBusy(true);
    const { data, error } = await supabase.rpc("apply_late_fines", {
      _campus: campusId,
      _mode: mode,
      _value: v,
    });
    setBusy(false);
    if (error) return toast.error(error.message);
    const n = (data as { updated?: number } | null)?.updated ?? 0;
    toast.success(
      n ? `Late fine added to ${n} overdue challan(s)` : "No overdue challans without a fine",
    );
    setOpen(false);
    onDone();
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Apply late fines
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Apply late fines</DialogTitle>
            <DialogDescription>
              Adds a one-time fine to unpaid or partly paid challans past their due date that don't
              have a fine yet.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Campus</Label>
              <Select value={campusId} onValueChange={setCampusId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select campus" />
                </SelectTrigger>
                <SelectContent>
                  {campuses.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Fine type</Label>
                <Select value={mode} onValueChange={(v) => setMode(v as "flat" | "percent")}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="flat">Fixed amount (PKR)</SelectItem>
                    <SelectItem value="percent">% of net fee</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{mode === "flat" ? "Amount (PKR)" : "Percent"}</Label>
                <Input
                  type="number"
                  min="1"
                  max={mode === "percent" ? 100 : undefined}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={run} disabled={busy}>
              {busy ? "Applying…" : "Apply fines"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ------------------------------ COMBINE VOUCHERS ------------------------------- */
function CombineVouchersButton({
  challans,
  studentMap,
  onDone,
}: {
  challans: Challan[];
  studentMap: Map<string, { code: string; name: string }>;
  onDone: (c: Challan) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [studentId, setStudentId] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [due, setDue] = useState(() => new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const open_ = (c: Challan) =>
    !(c as any).merged_into && ["unpaid", "partial", "overdue"].includes(c.status);
  const bal = (c: Challan) =>
    Number(c.gross_amount) -
    Number(c.discount_amount) +
    Number(c.fine_amount) -
    Number(c.paid_amount);
  const owing = useMemo(() => {
    const ids = new Set(challans.filter(open_).map((c) => c.student_id));
    const term = q.trim().toLowerCase();
    return [...ids]
      .map((id) => ({ id, ...(studentMap.get(id) ?? { code: "", name: "Unknown" }) }))
      .filter((s) => !term || s.name.toLowerCase().includes(term) || s.code.includes(term))
      .slice(0, 30);
  }, [challans, studentMap, q]);
  const list = challans
    .filter((c) => c.student_id === studentId && open_(c))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const total = list.filter((c) => picked.has(c.id)).reduce((t, c) => t + bal(c), 0);

  async function combine() {
    setBusy(true);
    const { data: id, error } = await supabase.rpc("merge_challans" as any, {
      _ids: [...picked],
      _due: due,
    });
    if (error) {
      setBusy(false);
      return toast.error(error.message);
    }
    const { data: c } = await supabase
      .from("fee_challans")
      .select("*")
      .eq("id", id as unknown as string)
      .single();
    setBusy(false);
    toast.success(`Combined voucher ${c?.challan_no ?? ""} created`);
    setOpen(false);
    setPicked(new Set());
    setStudentId("");
    if (c) onDone(c as unknown as Challan);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Link2 className="mr-2 h-4 w-4" />
          Combine vouchers
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Combine unpaid vouchers</DialogTitle>
          <DialogDescription>
            Pick a student, tick the months to pay together, and print one voucher for all of them.
          </DialogDescription>
        </DialogHeader>
        {!studentId ? (
          <div className="space-y-2">
            <Input
              placeholder="Search student name or ID"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="max-h-72 divide-y overflow-y-auto rounded-md border">
              {owing.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">
                  No students with unpaid vouchers.
                </p>
              )}
              {owing.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => {
                    setStudentId(s.id);
                    setPicked(
                      new Set(
                        challans.filter((c) => c.student_id === s.id && open_(c)).map((c) => c.id),
                      ),
                    );
                  }}
                >
                  <span>{s.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{s.code}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-sm">
              <strong>{studentMap.get(studentId)?.name}</strong>
              <Button variant="ghost" size="sm" onClick={() => setStudentId("")}>
                Change student
              </Button>
            </div>
            <div className="divide-y rounded-md border">
              {list.map((c) => (
                <label key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={picked.has(c.id)}
                    onChange={(e) => {
                      const n = new Set(picked);
                      if (e.target.checked) n.add(c.id);
                      else n.delete(c.id);
                      setPicked(n);
                    }}
                  />
                  <span className="font-mono text-xs">{c.challan_no}</span>
                  <span className="flex-1 text-muted-foreground">
                    {c.period_label ?? c.due_date}
                  </span>
                  <span className="tabular-nums">{PKR.format(bal(c))}</span>
                </label>
              ))}
            </div>
            <div>
              <Label>Due date</Label>
              <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
            <div className="flex justify-between rounded-md bg-muted p-3 text-sm">
              <span>Total on combined voucher</span>
              <strong>{PKR.format(total)}</strong>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button onClick={combine} disabled={busy || picked.size < 2 || !studentId}>
            {busy ? "Combining…" : `Combine ${picked.size} vouchers & print`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
