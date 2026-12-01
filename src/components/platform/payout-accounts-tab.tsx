import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";

type Account = {
  id: string; channel: string; provider_name: string; account_title: string;
  account_number: string; iban: string | null; is_active: boolean;
};

/** Platform owner's own receiving accounts for school subscription payments. */
export function PayoutAccountsTab() {
  const qc = useQueryClient();
  const [channel, setChannel] = useState("bank");
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({
    queryKey: ["platform.payoutAccounts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("platform_payment_accounts")
        .select("id, channel, provider_name, account_title, account_number, iban, is_active").order("sort_order");
      if (error) throw error;
      return data as Account[];
    },
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["platform.payoutAccounts"] });
    qc.invalidateQueries({ queryKey: ["billing.platformAccounts"] });
  };

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const val = (k: string) => String(fd.get(k) ?? "").trim();
    const number = val("account_number").replace(/\s+/g, "");
    const iban = val("iban").replace(/\s+/g, "").toUpperCase();
    if (!val("provider_name") || !val("account_title") || !number) return toast.error("Fill in provider, title and account number.");
    if (channel === "bank" && !/^\d{6,24}$/.test(number)) return toast.error("Bank account number should be 6–24 digits.");
    if (channel !== "bank" && channel !== "other" && !/^03\d{9}$/.test(number)) return toast.error("Wallet number should look like 03XXXXXXXXX.");
    if (iban && !/^PK\d{2}[A-Z]{4}\d{16}$/.test(iban)) return toast.error("IBAN should look like PK36SCBL0000001123456702.");
    setBusy(true);
    const { error } = await supabase.from("platform_payment_accounts").insert({
      channel, provider_name: val("provider_name"), account_title: val("account_title"),
      account_number: number, iban: iban || null, sort_order: data?.length ?? 0,
    });
    setBusy(false);
    if (error) return toast.error(error.message);
    form.reset();
    toast.success("Account added");
    refresh();
  }

  async function toggle(a: Account) {
    const { error } = await supabase.from("platform_payment_accounts").update({ is_active: !a.is_active }).eq("id", a.id);
    if (error) toast.error(error.message); else refresh();
  }
  async function remove(a: Account) {
    if (!confirm(`Remove ${a.provider_name} ${a.account_number}?`)) return;
    const { error } = await supabase.from("platform_payment_accounts").delete().eq("id", a.id);
    if (error) toast.error(error.message); else refresh();
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">Add receiving account</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-4 text-xs text-muted-foreground">Schools see these accounts when they pay for their plan.</p>
          <form onSubmit={add} className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={channel} onValueChange={setChannel}>
                <SelectTrigger aria-label="Account type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="bank">Bank</SelectItem>
                  <SelectItem value="easypaisa">EasyPaisa</SelectItem>
                  <SelectItem value="jazzcash">JazzCash</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label htmlFor="provider_name">Bank / provider name</Label><Input id="provider_name" name="provider_name" required /></div>
            <div className="space-y-1.5"><Label htmlFor="account_title">Account title</Label><Input id="account_title" name="account_title" required /></div>
            <div className="space-y-1.5"><Label htmlFor="account_number">Account / wallet number</Label><Input id="account_number" name="account_number" required /></div>
            {channel === "bank" && (
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="iban">IBAN</Label><Input id="iban" name="iban" placeholder="PK36SCBL0000001123456702" /></div>
            )}
            <div className="sm:col-span-2"><Button type="submit" disabled={busy}>Add account</Button></div>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader><TableRow><TableHead>Provider</TableHead><TableHead>Title</TableHead><TableHead>Number / IBAN</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {(data ?? []).map((a) => (
                <TableRow key={a.id}>
                  <TableCell>{a.provider_name} <span className="capitalize text-muted-foreground">· {a.channel}</span></TableCell>
                  <TableCell>{a.account_title}</TableCell>
                  <TableCell className="font-mono text-xs">{a.account_number}{a.iban ? <><br />{a.iban}</> : null}</TableCell>
                  <TableCell><Button size="sm" variant="ghost" onClick={() => toggle(a)}><Badge variant={a.is_active ? "default" : "secondary"}>{a.is_active ? "Shown" : "Hidden"}</Badge></Button></TableCell>
                  <TableCell><Button size="sm" variant="ghost" aria-label="Remove account" onClick={() => remove(a)}><Trash2 className="h-4 w-4" /></Button></TableCell>
                </TableRow>
              ))}
              {data?.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-sm text-muted-foreground">No accounts yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
