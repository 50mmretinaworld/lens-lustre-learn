/** Automatic hiding after several reports. OFF until an admin switches it on (Owner 27 Dec 2026). */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { panelCls } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { cn } from "@/lib/utils";
import { deskCall } from "@/lib/admin/workDesk";
import { useAlertSettings } from "@/hooks/admin/useAlertSettings";

export default function AutoHideCard() {
  const { data, refetch } = useAlertSettings();
  const [people, setPeople] = useState("5");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setPeople(String(data.auto_hide_people)); }, [data]);
  if (!data) return null;
  const n = Number(people);
  const valid = Number.isInteger(n) && n >= 3 && n <= 50;

  const save = async (on: boolean, count: number) => {
    setBusy(true);
    try {
      await deskCall("admin_auto_hide_save", { _on: on, _people: count });
      await refetch();
      toast({ title: "Saved", description: on ? `A post is hidden after ${count} different members report it.` : "Nothing is hidden by itself." });
    } catch (e) {
      toast({ title: "Not saved", description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" });
    } finally { setBusy(false); }
  };

  return (
    <section className={cn(panelCls, "max-w-xl space-y-4 p-4")} aria-labelledby="auto-hide-title" data-testid="auto-hide">
      <div>
        <h2 id="auto-hide-title" className="text-base font-semibold">Automatic hiding</h2>
        <p className="text-sm text-muted-foreground">{data.auto_hide ? `On: a post is hidden after ${data.auto_hide_people} members report it` : "Off: nothing is hidden by itself"}</p>
      </div>
      <label className="flex min-h-11 items-center justify-between gap-3 border-y border-border text-sm">
        Hide a post after several reports
        <Switch checked={data.auto_hide} disabled={busy || !valid} onCheckedChange={(on) => void save(on, n)} aria-label="Hide a post after several reports" />
      </label>
      <div>
        <label htmlFor="auto-hide-people" className="text-sm font-medium">How many different members</label>
        <div className="mt-1 flex gap-2">
          <Input id="auto-hide-people" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value.replace(/\D/g, "").slice(0, 2))} className="max-w-28" />
          <Button variant="outline" disabled={busy || !valid || n === data.auto_hide_people} onClick={() => void save(data.auto_hide, n)}>Save</Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{valid ? "Accounts younger than 7 days do not count. The photographer is told that the post is being checked, and you get an alert." : "Choose a number from 3 to 50."}</p>
      </div>
    </section>
  );
}
