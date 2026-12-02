/**
 * PUSH CENTRE · Automatic (20261202_7500, Owner 2 Dec 2026 "go 1 3 4").
 *
 * Three messages the site sends by itself once a day at 11:00 India time, each Off until an admin
 * switches it on: Welcome day 1, Welcome day 3, Competition closes tomorrow (to members who have
 * not entered). Every send is an ordinary message: it shows in History with its opens, {name}
 * works, and {competition} becomes the competition's name. Nobody gets the same one twice.
 */
import { useEffect, useState } from "react";
import { Loader2, Play, Save, Smartphone } from "lucide-react";
import { toast } from "@/hooks/core/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { panelCls } from "@/components/ui/page-kit";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  usePushAutomationWrites, usePushAutomations, type AutoKey, type AutomationFields, type PushAutomation,
} from "@/hooks/admin/usePushCentre";
import { fmtWhen } from "./pushUi";

const INFO: Record<AutoKey, { title: string; who: string; waitingWord: (n: number) => string }> = {
  welcome_1: {
    title: "Welcome · day 1",
    who: "Members who joined 1 to 3 days ago and have the app. Each member gets it once.",
    waitingWord: (n) => `${n} member${n === 1 ? "" : "s"} waiting`,
  },
  welcome_3: {
    title: "Welcome · day 3",
    who: "Members who joined 3 to 5 days ago and have the app. Each member gets it once.",
    waitingWord: (n) => `${n} member${n === 1 ? "" : "s"} waiting`,
  },
  closing: {
    title: "Competition closes tomorrow",
    who: "For each open competition about a day before it closes: only members who have NOT entered it. Opens that competition, with the live countdown and its cover picture. Once per competition.",
    waitingWord: (n) => `${n} competition${n === 1 ? "" : "s"} closing tomorrow`,
  },
};

/** What the fill-in tags become (help text; the sender fills {name}, the daily job fills {competition}). */
const TAGS: Record<AutoKey, string> = {
  welcome_1: "{name} = the member's first name.",
  welcome_3: "{name} = the member's first name.",
  closing: "{name} = the member's first name, {competition} = the competition's name.",
};

const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : "—");

function AutomationCard({ a }: { a: PushAutomation }) {
  const { saveAuto, runNow, testAuto } = usePushAutomationWrites();
  const info = INFO[a.key];
  const [f, setF] = useState<AutomationFields>({ enabled: a.enabled, title: a.title, body: a.body, link: a.link ?? "", image_url: a.image_url ?? "" });
  const [busy, setBusy] = useState<null | "save" | "test" | "run" | "switch">(null);
  const [confirmRun, setConfirmRun] = useState(false);
  // a fresh server answer (another admin, after Save) resets the form
  useEffect(() => {
    setF({ enabled: a.enabled, title: a.title, body: a.body, link: a.link ?? "", image_url: a.image_url ?? "" });
  }, [a.enabled, a.title, a.body, a.link, a.image_url]);
  const changed = f.title !== a.title || f.body !== a.body || f.link !== (a.link ?? "") || f.image_url !== (a.image_url ?? "");
  const titleOk = f.title.trim().length > 0;

  const save = async (next: AutomationFields, what: "save" | "switch") => {
    setBusy(what);
    const err = await saveAuto(a.key, next);
    setBusy(null);
    if (err) toast({ title: "Not saved", description: err, variant: "destructive" });
    else toast({ title: what === "switch" ? (next.enabled ? `${info.title} is On` : `${info.title} is Off`) : "Saved" });
  };

  const test = async () => {
    setBusy("test");
    const r = await testAuto(f, "Monsoon Moods");
    setBusy(null);
    if (r.error) toast({ title: "Test not sent", description: r.error, variant: "destructive" });
    else toast({ title: r.devices ? `Sent to ${r.sent} of your ${r.devices} phone${r.devices === 1 ? "" : "s"}` : "No phone on your account", description: r.note });
  };

  const run = async () => {
    setConfirmRun(false);
    setBusy("run");
    const r = await runNow(a.key);
    setBusy(null);
    if (r.error) toast({ title: "Not run", description: r.error, variant: "destructive" });
    else toast({ title: r.note ?? "Done" });
  };

  return (
    <section className={`${panelCls} space-y-3 p-4`} data-testid={`push-auto-${a.key}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{info.title}</h3>
          <p className="text-xs text-muted-foreground">{info.who}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">{f.enabled ? "On" : "Off"}</span>
          <Switch checked={f.enabled} disabled={!!busy || !titleOk} aria-label={`${info.title} on or off`}
            onCheckedChange={(on) => { const next = { ...f, enabled: on }; setF(next); void save(next, "switch"); }} />
        </div>
      </div>

      <div className="space-y-2">
        <Input value={f.title} maxLength={80} aria-label="Title" onChange={(e) => setF({ ...f, title: e.target.value })} className="text-sm" />
        <Textarea value={f.body} maxLength={240} aria-label="Message" onChange={(e) => setF({ ...f, body: e.target.value })} className="min-h-[84px] text-sm [field-sizing:content]" />
        {a.key !== "closing" && (
          <Input value={f.link} aria-label="Opens when tapped" placeholder="Opens when tapped, e.g. /feed"
            onChange={(e) => setF({ ...f, link: e.target.value })} className="text-sm" />
        )}
        <p className="text-xs text-muted-foreground">
          {TAGS[a.key]}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div><p className="text-muted-foreground">Now</p><p className="font-medium">{info.waitingWord(a.waiting)}</p></div>
        <div><p className="text-muted-foreground">Last 30 days</p><p className="font-medium">{a.reached_30d} reached · {pct(a.opened_30d, a.reached_30d)} opened</p></div>
        <div><p className="text-muted-foreground">Last run</p><p className="font-medium">{a.last_run_at ? fmtWhen(a.last_run_at) : "Not yet"}</p></div>
        <div><p className="text-muted-foreground">Result</p><p className="font-medium">{a.last_note ?? "—"}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={!changed || !titleOk || !!busy} onClick={() => void save(f, "save")}>
          {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />} Save words
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!titleOk || !!busy} onClick={() => void test()}>
          {busy === "test" ? <Loader2 className="animate-spin" /> : <Smartphone />} Test on my phone
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!a.enabled || a.waiting === 0 || !!busy} onClick={() => setConfirmRun(true)}>
          {busy === "run" ? <Loader2 className="animate-spin" /> : <Play />} Send now to those waiting
        </Button>
      </div>

      <AlertDialog open={confirmRun} onOpenChange={setConfirmRun}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send “{info.title}” now?</AlertDialogTitle>
            <AlertDialogDescription>
              It goes now to {info.waitingWord(a.waiting)} instead of at 11:00. They will not get it again tomorrow.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void run()}>Send now</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export default function PushAutomations() {
  const q = usePushAutomations();
  if (q.isLoading) return <div className="flex justify-center py-10"><Loader2 className="animate-spin text-muted-foreground" /></div>;
  if (q.error) return <p className="text-sm text-muted-foreground">Automatic messages are not set up on this site yet.</p>;
  const next = q.data?.[0]?.next_run_at;
  return (
    <div className="space-y-4" data-testid="push-automatic">
      <p className="text-sm text-muted-foreground">
        The site sends these by itself once a day at 11:00 India time{next ? ` (next: ${fmtWhen(next)})` : ""}. Each one is Off until you switch it on.
        Every send appears in History with how many opened it.
      </p>
      {(q.data ?? []).map((a) => <AutomationCard key={a.key} a={a} />)}
    </div>
  );
}
