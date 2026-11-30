import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetch-all";
import { outstanding, promotionEligibility } from "@/lib/fee-rules";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableRow,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
type Grade = { id: string; name: string; campus_id: string; academic_system: string };
type Section = {
  id: string;
  name: string;
  class_id: string;
  campus_id: string;
  capacity: number | null;
};
export function PromotionManager({
  campuses,
  classes,
  sections,
  onClose,
}: {
  campuses: { id: string; name: string }[];
  classes: Grade[];
  sections: Section[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [campus, setCampus] = useState("");
  const [date, setDate] = useState("");
  const [year, setYear] = useState("");
  const [term, setTerm] = useState("");
  const [percent, setPercent] = useState("");
  const [fee, setFee] = useState(true);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [student, setStudent] = useState("");
  const [destination, setDestination] = useState("");
  const [reason, setReason] = useState("");
  const { data: policy } = useQuery({
    queryKey: ["promotion-policy"],
    queryFn: async () => {
      const { data, error } = await supabase.from("promotion_policies").select("*").maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const { data: roster = [] } = useQuery({
    queryKey: ["promotion-roster"],
    queryFn: () =>
      fetchAllRows((from, to) =>
        supabase
          .from("students")
          .select(
            "id,student_code,first_name,last_name,campus_id,class_id,section_id,academic_system,status",
          )
          .order("student_code")
          .range(from, to),
      ),
  });
  const { data: debts = [] } = useQuery({
    queryKey: ["promotion-debts"],
    queryFn: () =>
      fetchAllRows((from, to) =>
        supabase
          .from("fee_challans")
          .select(
            "student_id,gross_amount,discount_amount,fine_amount,paid_amount,status,merged_into",
          )
          .is("merged_into", null)
          .neq("status", "waived")
          .order("id")
          .range(from, to),
      ),
  });
  const { data: results = [] } = useQuery({
    queryKey: ["promotion-results", year, term],
    enabled: !!year && !!term,
    queryFn: () =>
      fetchAllRows((from, to) =>
        supabase
          .from("report_cards")
          .select("student_id,overall_percent")
          .eq("academic_year", year)
          .eq("term", term)
          .in("status", ["published", "locked"])
          .order("id")
          .range(from, to),
      ),
  });
  const { data: runs = [] } = useQuery({
    queryKey: ["promotion-runs"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("promotion_runs")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: history = [] } = useQuery({
    queryKey: ["promotion-history"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("promotion_history")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return data ?? [];
    },
  });
  const cutoff = percent === "" ? policy?.min_percent : Number(percent);
  const requireFee = percent === "" ? (policy?.require_fee_clearance ?? fee) : fee;
  const chosen = roster.find((s) => s.id === student);
  const debt = (id: string) =>
    debts.filter((c) => c.student_id === id).reduce((t, c) => t + outstanding(c), 0);
  async function refresh() {
    await Promise.all(
      [
        "promotion-runs",
        "promotion-history",
        "promotion-roster",
        "promotion-debts",
        "promotion-policy",
        "students",
        "class-students",
        "sections",
        "section-seats",
        "dashboard",
        "students-min",
        "plan-usage",
      ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
    );
  }
  async function action(fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    try {
      const { error } = await fn();
      if (error) throw Error(error.message);
      toast.success("Student records updated");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  async function schedule() {
    if (cutoff === undefined || cutoff < 0 || cutoff > 100)
      return toast.error("Set a passing percentage from 0 to 100");
    if (!window.confirm("Confirm the session date, grade destinations and promotion criteria?"))
      return;
    await action(() =>
      supabase.rpc("schedule_promotion", {
        _campus: campus,
        _date: date,
        _year: year,
        _term: term,
        _mappings: Object.entries(mapping)
          .filter(([, v]) => !!v && v !== "skip")
          .map(([from_class, to_section]) => ({ from_class, to_section })),
        _percent: cutoff,
        _fee: requireFee,
      }),
    );
  }
  const selection = (
    value: string,
    change: (v: string) => void,
    options: { id: string; label: string }[],
    placeholder: string,
  ) => (
    <Select value={value} onValueChange={change}>
      <SelectTrigger>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const name = (id: string) => {
    const s = roster.find((s) => s.id === id);
    return s ? `${s.student_code} · ${s.first_name} ${s.last_name}` : "—";
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-5xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Session promotion & grade movement</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue="schedule">
          <TabsList className="flex flex-wrap h-auto">
            <TabsTrigger value="schedule">New session</TabsTrigger>
            <TabsTrigger value="manual">Manual promotion / demotion</TabsTrigger>
            <TabsTrigger value="history">Scheduled sessions & history</TabsTrigger>
          </TabsList>
          <TabsContent value="schedule" className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label>Campus</Label>
                {selection(
                  campus,
                  (v) => {
                    setCampus(v);
                    setMapping({});
                  },
                  campuses.map((c) => ({ id: c.id, label: c.name })),
                  "Select campus",
                )}
              </div>
              <div>
                <Label>Session transition date</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div>
                <Label>Passing percentage</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  value={percent === "" ? (policy?.min_percent ?? "") : percent}
                  onChange={(e) => setPercent(e.target.value)}
                />
              </div>
              <div>
                <Label>Result academic year</Label>
                <Input
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="2026–2027"
                />
              </div>
              <div>
                <Label>Result term</Label>
                <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Final" />
              </div>
              <label className="flex gap-2 items-center text-sm">
                <Checkbox
                  checked={requireFee}
                  onCheckedChange={(v) => {
                    setFee(v === true);
                    if (percent === "" && policy) setPercent(String(policy.min_percent));
                  }}
                />
                Require all fees cleared
              </label>
            </div>
            <div className="space-y-3">
              {classes
                .filter((c) => c.campus_id === campus)
                .map((c) => (
                  <div key={c.id} className="grid items-center gap-2 sm:grid-cols-2">
                    <span className="text-sm font-medium">{c.name}</span>
                    {selection(
                      mapping[c.id] ?? "",
                      (v) => setMapping((p) => ({ ...p, [c.id]: v })),
                      [
                        { id: "skip", label: "Do not promote this grade" },
                        ...sections
                          .filter(
                            (s) =>
                              s.campus_id === campus &&
                              s.class_id !== c.id &&
                              classes.find((k) => k.id === s.class_id)?.academic_system ===
                                c.academic_system,
                          )
                          .map((s) => ({
                            id: s.id,
                            label: `${classes.find((k) => k.id === s.class_id)?.name} · ${s.name} · ${Math.max(0, (s.capacity ?? 0) - roster.filter((st) => st.section_id === s.id && st.status === "active").length)} seats available`,
                          })),
                      ],
                      "Destination grade / section",
                    )}
                  </div>
                ))}
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Score</TableHead>
                  <TableHead>Outstanding</TableHead>
                  <TableHead>Eligibility</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roster
                  .filter(
                    (s) =>
                      s.campus_id === campus &&
                      s.status === "active" &&
                      s.class_id &&
                      mapping[s.class_id] &&
                      mapping[s.class_id] !== "skip",
                  )
                  .map((s) => {
                    const score =
                      results.find((r) => r.student_id === s.id)?.overall_percent ?? null;
                    const balance = debt(s.id);
                    return (
                      <TableRow key={s.id}>
                        <TableCell>{name(s.id)}</TableCell>
                        <TableCell>{score === null ? "—" : `${score}%`}</TableCell>
                        <TableCell>PKR {balance.toLocaleString()}</TableCell>
                        <TableCell>
                          {cutoff === undefined
                            ? "Set criteria"
                            : promotionEligibility(score, cutoff, balance, requireFee)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
            <Button
              disabled={
                busy ||
                !campus ||
                !date ||
                !year ||
                !term ||
                !Object.values(mapping).some((v) => v && v !== "skip")
              }
              onClick={schedule}
            >
              Confirm & schedule promotion
            </Button>
          </TabsContent>
          <TabsContent value="manual" className="space-y-4">
            <div>
              <Label>Student</Label>
              {selection(
                student,
                (v) => {
                  setStudent(v);
                  setDestination("");
                },
                roster.map((s) => ({ id: s.id, label: name(s.id) })),
                "Select student",
              )}
            </div>
            <div>
              <Label>Destination grade / section</Label>
              {selection(
                destination,
                setDestination,
                sections
                  .filter(
                    (s) =>
                      s.campus_id === chosen?.campus_id &&
                      ["both", chosen?.academic_system].includes(
                        classes.find((c) => c.id === s.class_id)?.academic_system ?? "",
                      ),
                  )
                  .map((s) => ({
                    id: s.id,
                    label: `${classes.find((c) => c.id === s.class_id)?.name} · ${s.name}`,
                  })),
                "Choose destination",
              )}
            </div>
            <div>
              <Label>Reason for promotion / demotion</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <Button
              disabled={busy || !student || !destination || !reason.trim()}
              onClick={() => {
                if (window.confirm("Confirm this student’s grade change?"))
                  void action(() =>
                    supabase.rpc("move_student_grade", {
                      _student: student,
                      _section: destination,
                      _reason: reason,
                    }),
                  );
              }}
            >
              Confirm manual movement
            </Button>
          </TabsContent>
          <TabsContent value="history" className="space-y-4">
            {runs.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 border-b py-3">
                <span>
                  {r.session_date} · {r.academic_year} · {r.term} · Pass ≥ {r.min_percent}%
                </span>
                <Badge variant="outline">{r.status}</Badge>
                {r.status === "scheduled" && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => action(() => supabase.rpc("run_promotion", { _run: r.id }))}
                    >
                      Run if due
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => action(() => supabase.rpc("cancel_promotion", { _run: r.id }))}
                    >
                      Cancel
                    </Button>
                  </>
                )}
              </div>
            ))}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell>{name(h.student_id)}</TableCell>
                    <TableCell>{h.outcome}</TableCell>
                    <TableCell>{h.reason ?? "Criteria met"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
