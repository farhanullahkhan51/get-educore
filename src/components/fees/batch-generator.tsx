import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
type Structure = {
  id: string;
  name: string;
  campus_id: string;
  class_id: string | null;
  amount: number;
  frequency: string;
};
type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  campuses: { id: string; name: string; code: string }[];
  classes: { id: string; name: string; campus_id: string }[];
  students: { id: string; campus_id: string; class_id: string | null }[];
  structures: Structure[];
  onDone: () => void;
};
export function BatchGenerator({
  open,
  onOpenChange,
  campuses,
  classes,
  students,
  structures,
  onDone,
}: Props) {
  const qc = useQueryClient();
  const [campus, setCampus] = useState("");
  const [grades, setGrades] = useState<string[]>([]);
  const [fees, setFees] = useState<string[]>([]);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [due, setDue] = useState("");
  const [carry, setCarry] = useState(true);
  const [busy, setBusy] = useState(false);
  const toggle = (values: string[], id: string) =>
    values.includes(id) ? values.filter((v) => v !== id) : [...values, id];
  const eligible = students.filter(
    (s) =>
      s.campus_id === campus && (!grades.length || (s.class_id && grades.includes(s.class_id))),
  );
  async function generate() {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("generate_itemized_challans", {
        _campus: campus,
        _classes: grades,
        _structures: fees,
        _period: period,
        _due: due,
        _carry: carry,
      });
      if (error) throw error;
      toast.success(`${data} itemized challans generated`);
      onDone();
      await qc.invalidateQueries({ queryKey: ["students-min"] });
      onOpenChange(false);
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : String((e as { message?: string })?.message ?? "Could not generate challans"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Generate itemized challans</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Campus</Label>
            <Select
              value={campus}
              onValueChange={(v) => {
                setCampus(v);
                setGrades([]);
                setFees([]);
              }}
            >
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
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Grades</legend>
              <label className="flex gap-2 items-center text-sm">
                <Checkbox checked={!grades.length} onCheckedChange={() => setGrades([])} />
                All grades
              </label>
              {classes
                .filter((c) => c.campus_id === campus)
                .map((c) => (
                  <label key={c.id} className="flex gap-2 items-center text-sm">
                    <Checkbox
                      checked={grades.includes(c.id)}
                      onCheckedChange={() => setGrades(toggle(grades, c.id))}
                    />
                    {c.name}
                  </label>
                ))}
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Fee structures</legend>
              {structures
                .filter(
                  (s) =>
                    s.campus_id === campus &&
                    (!s.class_id || !grades.length || grades.includes(s.class_id)),
                )
                .map((s) => (
                  <label key={s.id} className="flex gap-2 items-start text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={fees.includes(s.id)}
                      onCheckedChange={() => setFees(toggle(fees, s.id))}
                    />
                    <span>
                      {s.name}
                      <span className="block text-xs text-muted-foreground">
                        PKR {Number(s.amount).toLocaleString()} · {s.frequency.replace("_", " ")}
                      </span>
                    </span>
                  </label>
                ))}
            </fieldset>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Billing month</Label>
              <Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
            </div>
            <div>
              <Label>Due date</Label>
              <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
          </div>
          <label className="flex gap-2 text-sm items-center">
            <Checkbox checked={carry} onCheckedChange={(v) => setCarry(v === true)} />
            Carry forward outstanding balances
          </label>
          <p className="text-sm text-muted-foreground">
            {eligible.length} eligible students · Previously billed charges are excluded. New
            admissions include their complete applicable fee structure.
          </p>
        </div>
        <DialogFooter>
          <Button
            disabled={busy || !campus || !fees.length || !due || !eligible.length}
            onClick={generate}
          >
            {busy ? "Generating…" : "Generate challans"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
