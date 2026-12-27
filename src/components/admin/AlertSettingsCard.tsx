/**
 * Admin → Notifications: what may ring MY phone, and my quiet hours (Owner 27 Dec 2026). Each admin has their own.
 * The numbers in the menu and the bell always stay; this only decides about the phone.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { panelCls } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { cn } from "@/lib/utils";
import { ALERT_GROUPS, deskCall, type AlertSettings } from "@/lib/admin/workDesk";
import { useAlertSettings } from "@/hooks/admin/useAlertSettings";

export default function AlertSettingsCard() {
  const { data, error, refetch } = useAlertSettings();
  const [s, setS] = useState<AlertSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setS(data); }, [data]);
  if (error) return <p className={cn(panelCls, "p-4 text-sm")} role="alert">The alert settings could not be loaded: {(error as Error).message}</p>;
  if (!s || !data) return <div className={cn(panelCls, "h-40 animate-pulse")} aria-busy="true" />;
  const changed = JSON.stringify([[...s.groups].sort(), s.quiet_on, s.quiet_from, s.quiet_to]) !== JSON.stringify([[...data.groups].sort(), data.quiet_on, data.quiet_from, data.quiet_to]);

  const save = async () => {
    setBusy(true);
    try {
      await deskCall("admin_alert_settings_save", { _groups: s.groups, _quiet_on: s.quiet_on, _from: s.quiet_from, _to: s.quiet_to });
      await refetch();
      toast({ title: "Saved", description: "Your phone follows these choices from now on." });
    } catch (e) {
      toast({ title: "Not saved", description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" });
    } finally { setBusy(false); }
  };

  return (
    <section className={cn(panelCls, "max-w-xl p-4")} aria-labelledby="admin-alerts-title" data-testid="alert-settings">
      <h2 id="admin-alerts-title" className="text-base font-semibold">Admin alerts</h2>
      <p className="text-sm text-muted-foreground">What may ring my phone</p>
      <div className="mt-3 divide-y divide-border border-y border-border">
        {ALERT_GROUPS.map((g) => (
          <label key={g.key} className="flex min-h-11 items-center justify-between gap-3 text-sm">
            {g.label}
            <Switch checked={s.groups.includes(g.key)} onCheckedChange={(on) => setS({ ...s, groups: on ? [...s.groups, g.key] : s.groups.filter((k) => k !== g.key) })} aria-label={g.label} />
          </label>
        ))}
        <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
          Quiet hours (India time)
          <Switch checked={s.quiet_on} onCheckedChange={(on) => setS({ ...s, quiet_on: on })} aria-label="Quiet hours" />
        </label>
      </div>
      {s.quiet_on && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm dark:[color-scheme:dark]"><span className="mb-1 block text-muted-foreground">From</span><Input type="time" value={s.quiet_from} onChange={(e) => e.target.value && setS({ ...s, quiet_from: e.target.value })} className="w-32" /></label>
          <label className="text-sm dark:[color-scheme:dark]"><span className="mb-1 block text-muted-foreground">To</span><Input type="time" value={s.quiet_to} onChange={(e) => e.target.value && setS({ ...s, quiet_to: e.target.value })} className="w-32" /></label>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">In quiet hours nothing rings. If something came in, you get one message when they end.</p>
      <Button size="sm" className="mt-3" onClick={() => void save()} disabled={busy || !changed}>Save</Button>
    </section>
  );
}
