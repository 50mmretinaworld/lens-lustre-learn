/**
 * PUSH CENTRE (PN3) — write a message, pick who gets it, see the real count
 * and the lock-screen preview, then test, send now or schedule.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, CalendarClock, Clock, ImagePlus, Loader2, Megaphone, Plus, Save, Search, Send, Smartphone, Trash2, X } from "lucide-react";
import { PUSH_COLOURS, pushColour } from "@/lib/notifications/pushColour";
import { AdminPushTextView } from "@/components/notifications/AdminPushText";
import { toast } from "@/hooks/core/use-toast";
import { cn } from "@/lib/utils";
import { compressImageToFiles } from "@/lib/imageCompression";
import { generateImagePath, uploadImage } from "@/lib/imageUpload";
import OptimizedImage from "@/components/OptimizedImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import AutoBadge from "@/components/AutoBadge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { fillName, firstNameOf, hasNameToken, opensOnEveryApp, safeAppLink } from "@/lib/notifications/broadcastTap";
import { useAuth } from "@/hooks/core/useAuth";
import { useMemberNames } from "@/hooks/profile/useMemberNames";
import { DEFAULT_MEMBER_FILTERS, useAdminMembers } from "@/hooks/admin/useAdminMembers";
import { MemberAvatar, useMemberLabels } from "@/components/admin/users/memberUi";
import {
  REMINDER_HOURS, STICKY_HOURS, audienceLabel, usePushAudience, usePushCompetitions, usePushPlaces, usePushWrites, type PushAudience, type PushDraft, type SendResult,
} from "@/hooks/admin/usePushCentre";
import { AudiencePanel, PhonePreview } from "./pushUi";

/** The fill-in tag members never see: the sender swaps it for each member's first name. */
const TAG_TEXT = "{name}";
/** The reminder starts as "Reminder: <title>" (80 letters at most), ready to edit. */
const fillReminderTitle = (t: string) => `Reminder: ${t}`.slice(0, 80);
const label = "mb-1 block text-[10px] uppercase tracking-[0.15em] text-muted-foreground";
const card = "rounded-xl border border-border bg-card p-3 sm:p-4 space-y-3";
/** Pages that open on every app build (see broadcastTap.ts). */
const QUICK_LINKS = ["/feed", "/competitions", "/journal", "/courses", "/dashboard"];
/** Plain words for a send that stopped part-way (push_broadcast_finish._error codes). */
const STOPPED: Record<string, string> = {
  NOT_CONFIGURED: "Push is not set up on this site.",
  GOOGLE_SIGN_IN: "Google refused our sign-in. Nothing more was sent.",
  DATABASE: "The list of phones could not be read. Nothing more was sent.",
  SEND_STOPPED: "The send stopped part-way.",
};

/** ISO → the value a datetime-local input shows (viewer's time). */
export function toLocalInput(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : "");
const NewAppTag = () => (
  <span className="ml-1.5 rounded-full border border-primary/30 bg-primary/10 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-primary">new app</span>
);
const AndroidOnlyTag = () => (
  <span className="ml-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-px text-[10px] font-medium text-amber-700 dark:text-amber-400">Android only · next app</span>
);
const ColourTag = () => (
  <span className="ml-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-px text-[10px] font-medium text-amber-700 dark:text-amber-400">Bell now · Android phone from next app</span>
);

/** 7850 · one colour choice: the ready-made swatches + any colour. "" = normal colour. */
function ColourPicker({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const current = pushColour(value) ?? "";
  return (
    <div data-testid={`push-colour-${id}`}>
      <p className="mb-1 text-[11px] font-medium">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
        {PUSH_COLOURS.map((c) => (
          <button key={c.label} type="button" onClick={() => onChange(c.value)} aria-pressed={current === c.value}
            aria-label={`${label}: ${c.label}`} title={c.label}
            className={cn("tap-44 flex h-7 w-7 items-center justify-center rounded-full border-2",
              current === c.value ? "border-primary ring-2 ring-primary/30" : "border-border")}
            style={{ backgroundColor: c.value || "transparent" }}>
            {!c.value && <span className="text-[9px] font-semibold text-muted-foreground">Aa</span>}
          </button>
        ))}
        <label className="ml-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <input type="color" value={current || "#ffffff"} onChange={(e) => onChange(e.target.value)} aria-label={`${label}: any colour`}
            className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5" />
          Any colour
        </label>
        {current && <span className="font-mono text-[10px] text-muted-foreground">{current}</span>}
      </div>
    </div>
  );
}

function MemberPicker({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [names, setNames] = useState<Record<string, { name: string; avatar: string | null }>>({});
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { data, isFetching } = useAdminMembers({ ...DEFAULT_MEMBER_FILTERS, query: debounced, pageSize: 8 });
  const results = debounced ? data?.rows ?? [] : [];
  return (
    <div className="space-y-2" data-testid="push-member-picker">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, e-mail or @handle" className="h-9 pl-8 text-xs" />
        {isFetching && <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />}
      </div>
      {results.length > 0 && (
        <ul className="max-h-48 overflow-auto rounded-lg border border-border">
          {results.map((m) => {
            const on = ids.includes(m.id);
            return (
              <li key={m.id}>
                <button type="button" onClick={() => {
                  setNames((n) => ({ ...n, [m.id]: { name: m.full_name || "Member", avatar: m.avatar_url } }));
                  onChange(on ? ids.filter((x) => x !== m.id) : [...ids, m.id].slice(0, 500));
                }} className={cn("flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-muted", on && "bg-primary/5")}>
                  <MemberAvatar m={m} size={24} />
                  <span className="flex min-w-0 flex-1 items-center gap-1"><span className="truncate">{m.full_name || "Member"}</span><AutoBadge userId={m.id} only="verified" /></span>
                  <span className={cn("text-[10px]", on ? "text-primary" : "text-muted-foreground")}>{on ? "Added" : "Add"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {ids.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {ids.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 py-0.5 pl-2 pr-1 text-[11px]">
              {names[id]?.name ?? "Member"}
              <AutoBadge userId={id} only="verified" />
              <button type="button" aria-label="Remove" onClick={() => onChange(ids.filter((x) => x !== id))} className="rounded-full p-0.5 hover:bg-muted"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** True when the audience is complete enough to count and send (a picked competition / country, ≥ 1 member). */
export function audienceReady(a: PushAudience): boolean {
  if (a.kind === "members") return a.ids.length > 0;
  if (a.kind === "entered" || a.kind === "not_entered") return /^[0-9a-f-]{36}$/i.test(a.competition);
  if (a.kind === "place") return a.country.trim().length > 0;
  return a.kind !== "not_opened";
}

function AudiencePicker({ value, onChange }: { value: PushAudience; onChange: (a: PushAudience) => void }) {
  const labels = useMemberLabels();
  const comps = usePushCompetitions(true);
  const places = usePushPlaces(value.kind === "place");
  const firstComp = comps.data?.[0]?.id ?? "";
  const countries = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of places.data ?? []) m.set(p.country, (m.get(p.country) ?? 0) + p.members);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [places.data]);
  const opts: Array<{ key: string; text: string; pick: () => PushAudience }> = [
    { key: "all", text: "Everyone", pick: () => ({ kind: "all" }) },
    { key: "active7", text: "Active · 7 days", pick: () => ({ kind: "active", days: 7 }) },
    { key: "active30", text: "Active · 30 days", pick: () => ({ kind: "active", days: 30 }) },
    { key: "new", text: "New members", pick: () => ({ kind: "new", days: 7 }) },
    { key: "inactive", text: "Not seen lately", pick: () => ({ kind: "inactive", days: 30 }) },
    { key: "not_entered", text: "Did not enter a competition", pick: () => ({ kind: "not_entered", competition: firstComp }) },
    { key: "entered", text: "Entered a competition", pick: () => ({ kind: "entered", competition: firstComp }) },
    { key: "place", text: "A place", pick: () => ({ kind: "place", country: "" }) },
    { key: "role", text: "A role", pick: () => ({ kind: "role", role: labels.allRoles.find((r) => r !== "user") ?? "admin" }) },
    { key: "badge", text: "A badge", pick: () => ({ kind: "badge", badge: labels.allBadges[0] ?? "" }) },
    { key: "members", text: "Chosen members", pick: () => ({ kind: "members", ids: [] }) },
  ];
  const current = value.kind === "active" ? `active${value.days}` : value.kind;
  const ALL_CITIES = "__all__";
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Who gets it">
        {opts.map((o) => (
          <button key={o.key} type="button" role="radio" aria-checked={current === o.key} data-testid={`push-audience-${o.key}`}
            onClick={() => onChange(o.pick())}
            className={cn("rounded-full border px-3 py-1.5 text-[11px] transition-colors",
              current === o.key ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary/60")}>
            {o.text}
          </button>
        ))}
      </div>
      {value.kind === "role" && (
        <Select value={value.role} onValueChange={(role) => onChange({ kind: "role", role })}>
          <SelectTrigger className="h-9 w-full text-xs sm:w-64"><SelectValue /></SelectTrigger>
          <SelectContent>{labels.allRoles.filter((r) => r !== "user").map((r) => (
            <SelectItem key={r} value={r} className="text-xs">{labels.role(r).icon} {labels.role(r).label}</SelectItem>
          ))}</SelectContent>
        </Select>
      )}
      {value.kind === "badge" && (
        <Select value={value.badge} onValueChange={(badge) => onChange({ kind: "badge", badge })}>
          <SelectTrigger className="h-9 w-full text-xs sm:w-64"><SelectValue placeholder="Pick a badge" /></SelectTrigger>
          <SelectContent>{labels.allBadges.map((b) => (
            <SelectItem key={b} value={b} className="text-xs">{labels.badge(b).icon} {labels.badge(b).label}</SelectItem>
          ))}</SelectContent>
        </Select>
      )}
      {value.kind === "members" && <MemberPicker ids={value.ids} onChange={(ids) => onChange({ kind: "members", ids })} />}
      {value.kind === "new" && (
        <Select value={String(value.days)} onValueChange={(d) => onChange({ kind: "new", days: Number(d) as 7 | 30 })}>
          <SelectTrigger className="h-9 w-full text-xs sm:w-64" data-testid="push-audience-new-days"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="7" className="text-xs">Joined in the last 7 days</SelectItem>
            <SelectItem value="30" className="text-xs">Joined in the last 30 days</SelectItem>
          </SelectContent>
        </Select>
      )}
      {value.kind === "inactive" && (
        <Select value={String(value.days)} onValueChange={(d) => onChange({ kind: "inactive", days: Number(d) as 30 | 60 | 90 })}>
          <SelectTrigger className="h-9 w-full text-xs sm:w-64" data-testid="push-audience-inactive-days"><SelectValue /></SelectTrigger>
          <SelectContent>
            {[30, 60, 90].map((d) => <SelectItem key={d} value={String(d)} className="text-xs">Not seen for {d}+ days</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {(value.kind === "entered" || value.kind === "not_entered") && (
        <Select value={value.competition || undefined} onValueChange={(competition) => onChange({ kind: value.kind, competition })}>
          <SelectTrigger className="h-9 w-full text-xs sm:w-80" data-testid="push-audience-competition">
            <SelectValue placeholder={comps.isLoading ? "Loading competitions…" : "Pick a competition"} />
          </SelectTrigger>
          <SelectContent>{(comps.data ?? []).map((c) => (
            <SelectItem key={c.id} value={c.id} className="text-xs">{c.title}</SelectItem>
          ))}</SelectContent>
        </Select>
      )}
      {value.kind === "place" && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select value={value.country || undefined} onValueChange={(country) => onChange({ kind: "place", country })}>
            <SelectTrigger className="h-9 w-full text-xs sm:w-56" data-testid="push-audience-country">
              <SelectValue placeholder={places.isLoading ? "Loading places…" : "Pick a country"} />
            </SelectTrigger>
            <SelectContent>{countries.map(([c, n]) => (
              <SelectItem key={c} value={c} className="text-xs">{c} · {n}</SelectItem>
            ))}</SelectContent>
          </Select>
          {value.country && (
            <Select value={value.city || ALL_CITIES}
              onValueChange={(city) => onChange(city === ALL_CITIES ? { kind: "place", country: value.country } : { kind: "place", country: value.country, city })}>
              <SelectTrigger className="h-9 w-full text-xs sm:w-56" data-testid="push-audience-city"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_CITIES} className="text-xs">Whole country</SelectItem>
                {(places.data ?? []).filter((p) => p.country === value.country && p.city).map((p) => (
                  <SelectItem key={p.city as string} value={p.city as string} className="text-xs">{p.city} · {p.members}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}
      {value.kind === "place" && (
        <p className="text-xs text-muted-foreground">From the country and city members wrote on their profile. Members who left them empty are not included.</p>
      )}
    </div>
  );
}

function PictureButton({ onUrl, busy, setBusy, text }: { onUrl: (u: string) => void; busy: boolean; setBusy: (b: boolean) => void; text: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast({ title: "Please choose a picture (jpg / png / webp)", variant: "destructive" }); return; }
    setBusy(true);
    try {
      const { webpFile } = await compressImageToFiles(file, "push-broadcast", { maxDimension: 1200 });
      const { url } = await uploadImage({
        bucket: "journal-images", file: webpFile, path: generateImagePath({ type: "ad", ext: "webp" }), type: "ad", fileName: "push-broadcast.webp",
      });
      onUrl(url);
    } catch (err) {
      toast({ title: "Upload failed", description: (err as Error)?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input ref={ref} type="file" accept="image/*" className="hidden" onChange={pick} />
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => ref.current?.click()} className="h-8 text-[11px]">
        {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="mr-1.5 h-3.5 w-3.5" />}{text}
      </Button>
    </>
  );
}

interface Props {
  draft: PushDraft;
  setDraft: (d: PushDraft) => void;
  /** After a send or a schedule: the list to show. */
  onSent: (where: "history" | "scheduled") => void;
}

export default function PushComposer({ draft, setDraft, onSent }: Props) {
  const set = <K extends keyof PushDraft>(k: K, v: PushDraft[K]) => setDraft({ ...draft, [k]: v });
  const [debouncedAudience, setDebouncedAudience] = useState(draft.audience);
  useEffect(() => { const t = setTimeout(() => setDebouncedAudience(draft.audience), 250); return () => clearTimeout(t); }, [draft.audience]);
  const { data: count, isFetching } = usePushAudience(debouncedAudience, audienceReady(debouncedAudience));
  const writes = usePushWrites();
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState<null | "save" | "template" | "test" | "send">(null);
  const [uploading, setUploading] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [lastTest, setLastTest] = useState<SendResult | null>(null);
  // {name}: the preview shows the admin's own first name, exactly as the sender fills it for each member
  const { user } = useAuth();
  const me = useMemberNames(user?.id ? [user.id] : []);
  const myFirst = firstNameOf(user?.id ? me.get(user.id)?.full_name : null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  /** Put {name} where the cursor is (end of the box when it has no cursor). */
  const insertName = (k: "title" | "body") => {
    const el = k === "title" ? titleRef.current : bodyRef.current;
    const v = draft[k];
    const at = el && typeof el.selectionStart === "number" && document.activeElement === el ? el.selectionStart : v.length;
    const next = `${v.slice(0, at)}{name}${v.slice(at)}`;
    if (next.length <= (k === "title" ? 80 : 240)) set(k, next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + 6, at + 6); });
  };
  const nameUsed = hasNameToken(draft.title) || hasNameToken(draft.body);

  const titleOk = draft.title.trim().length > 0;
  const audienceOk = audienceReady(draft.audience);
  const atOk = when === "now" || (!!at && Date.parse(at) > Date.now());
  // Owner bug 16 Nov: say BEFORE sending where a tap will really land.
  const link = draft.link.trim();
  const linkOk = !link || safeAppLink(link) !== null;
  const linkNote = !link ? null
    : !linkOk ? { bad: true, text: "Use an address inside the site that starts with / — for example /competitions." }
    : !opensOnEveryApp(link) ? { bad: false, text: "On the app members have today this opens the dashboard. It opens this page after they update the app. The buttons above open on every app." }
    : null;
  const reminderOk = !draft.reminder || draft.reminder.title.trim().length > 0;
  const canSend = titleOk && audienceOk && atOk && linkOk && reminderOk && !busy && !uploading;
  const audienceText = useMemo(() => audienceLabel(draft.audience), [draft.audience]);

  const run = async (kind: NonNullable<typeof busy>) => {
    setBusy(kind);
    try {
      if (kind === "save" || kind === "template") {
        const r = await writes.save({ ...draft, kind: kind === "template" ? "template" : draft.kind, id: kind === "template" && draft.kind !== "template" ? null : draft.id });
        if (r.error) { toast({ title: "Not saved", description: r.error, variant: "destructive" }); return; }
        toast({ title: kind === "template" ? "Saved as a template ✅ — find it under Templates" : "Draft saved ✅" });
        if (kind === "save") setDraft({ ...draft, id: r.id });
      } else if (kind === "test") {
        const { id, result } = await writes.test(draft);
        if (id) setDraft({ ...draft, id });
        setLastTest(result);
        const noPicture = result.picture_left_out ? " The picture was left out: it is not stored on this site." : "";
        if (result.error) toast({ title: "Test not sent", description: result.error, variant: "destructive" });
        else if (!result.devices) toast({ title: "No phone on your account", description: result.note });
        else if (!result.sent) toast({ title: "Your phone refused the test", description: (result.errors ?? []).join(" · ") || undefined, variant: "destructive" });
        else toast({ title: `Test sent to your ${result.sent} phone${result.sent === 1 ? "" : "s"} ✅`, description: noPicture || undefined });
      } else {
        const { result } = await writes.schedule(draft, when === "now" ? null : at);
        if (result.error) { toast({ title: when === "now" ? "Send failed" : "Not scheduled", description: result.error, variant: "destructive" }); return; }
        if (when === "later") {
          toast({ title: `Scheduled for ${new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} ✅` });
        } else if (result.skipped) {
          // the job engine picked it up in the same second — it is going out; History has the numbers
          toast({ title: "It is going out now — see History for the numbers" });
        } else if (result.stopped) {
          toast({
            title: `Stopped after ${result.sent ?? 0} phone${result.sent === 1 ? "" : "s"}`,
            description: STOPPED[result.stopped] ?? STOPPED.SEND_STOPPED, variant: "destructive",
          });
        } else {
          toast({
            title: `Sent to ${result.sent ?? 0} phone${result.sent === 1 ? "" : "s"} ✅`,
            description: [result.failed ? `${result.failed} failed — History shows why.` : "",
              result.picture_left_out ? "The picture was left out: it is not stored on this site." : ""].filter(Boolean).join(" ") || undefined,
          });
        }
        onSent(when === "now" ? "history" : "scheduled");
      }
    } finally {
      setBusy(null);
    }
  };

  const setCountdown = (hours: number) => set("countdown_until", new Date(Date.now() + hours * 3600_000).toISOString());

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]" data-testid="push-composer">
      <div className="space-y-4">
        <section className={card}>
          <div>
            <label className={label} htmlFor="push-title">Title (required)</label>
            <Input ref={titleRef} id="push-title" value={draft.title} maxLength={80} onChange={(e) => set("title", e.target.value)} placeholder="e.g. {name}, Monsoon Moods closes tonight" className="text-sm" />
            <Button type="button" variant="outline" size="sm" className="mt-1.5 h-7 text-xs" onClick={() => insertName("title")} data-testid="push-name-title">+ Member's name</Button>
          </div>
          <div>
            <label className={label} htmlFor="push-body">Message</label>
            <Textarea ref={bodyRef} id="push-body" value={draft.body} maxLength={240} onChange={(e) => set("body", e.target.value)} placeholder="One or two lines people read on the lock screen." className="min-h-[72px] text-sm" />
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => insertName("body")} data-testid="push-name-body">+ Member's name</Button>
              <p className="text-right text-[10px] text-muted-foreground">{draft.body.length}/240</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground" data-testid="push-name-tip">
            Write <strong className="text-foreground">{TAG_TEXT}</strong> in the title or message and each member sees their own first name
            (e.g. “Hi {TAG_TEXT}” → “Hi {myFirst ?? "Rahul"}”). A member with no name on their profile sees “there”.
            {nameUsed ? " The preview shows your own name; “Send test” sends it to your phone with your name." : ""}
          </p>
          <div>
            <label className={label} htmlFor="push-link">Opens when tapped</label>
            <Input id="push-link" value={draft.link} onChange={(e) => set("link", e.target.value)} placeholder="/competitions" className="text-sm" />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {QUICK_LINKS.map((l) => (
                <button key={l} type="button" onClick={() => set("link", l)} className={cn("rounded border px-2 py-0.5 text-[10px]", draft.link === l ? "border-primary text-primary" : "border-border text-muted-foreground hover:border-primary/60")}>{l}</button>
              ))}
            </div>
            {linkNote && <p className={cn("mt-1.5 text-[11px]", linkNote.bad ? "text-destructive" : "text-amber-600")} data-testid="push-link-note">{linkNote.text}</p>}
          </div>
        </section>

        <section className={card}>
          <div>
            <p className={label}>Picture</p>
            <div className="flex flex-wrap items-center gap-2">
              {draft.image_url && (
                <span className="relative">
                  <OptimizedImage src={draft.image_url} alt="" className="h-14 w-14 rounded object-cover" />
                  <button type="button" aria-label="Remove picture" onClick={() => set("image_url", "")} className="absolute -right-1.5 -top-1.5 rounded-full bg-background p-0.5 shadow"><X className="h-3 w-3" /></button>
                </span>
              )}
              <PictureButton busy={uploading} setBusy={setUploading} onUrl={(u) => set("image_url", u)} text={draft.image_url ? "Change" : "Add a picture"} />
            </div>
          </div>
          <div>
            <p className={label}>Picture slides <NewAppTag /></p>
            <div className="flex flex-wrap items-center gap-2">
              {draft.images.map((u, i) => (
                <span key={`${u}-${i}`} className="relative">
                  <OptimizedImage src={u} alt="" className="h-14 w-20 rounded object-cover" />
                  <button type="button" aria-label="Remove slide" onClick={() => set("images", draft.images.filter((_, k) => k !== i))} className="absolute -right-1.5 -top-1.5 rounded-full bg-background p-0.5 shadow"><X className="h-3 w-3" /></button>
                </span>
              ))}
              {draft.images.length < 5 && <PictureButton busy={uploading} setBusy={setUploading} onUrl={(u) => set("images", [...draft.images, u])} text={`Add a slide (${draft.images.length}/5)`} />}
            </div>
          </div>
          <div>
            <p className={label}>Live countdown <NewAppTag /></p>
            <div className="flex flex-wrap items-center gap-2">
              <Input type="datetime-local" value={toLocalInput(draft.countdown_until)} onChange={(e) => set("countdown_until", fromLocalInput(e.target.value))} className="h-9 w-auto text-xs" aria-label="Countdown ends" />
              {[["+1 hour", 1], ["+1 day", 24], ["+3 days", 72]].map(([t, h]) => (
                <button key={t} type="button" onClick={() => setCountdown(h as number)} className="rounded border border-border px-2 py-1 text-[10px] hover:border-primary/60">{t}</button>
              ))}
              {draft.countdown_until && <button type="button" onClick={() => set("countdown_until", "")} className="text-[10px] text-muted-foreground underline">Clear</button>}
            </div>
            <p className="mt-1 text-[10px] text-muted-foreground">Ticks on the lock screen; older app phones see a fixed "Ends …" line.</p>
          </div>
          <div data-testid="push-colours">
            <p className={label}>Colours <ColourTag /></p>
            <p className="mb-2 text-[11px] text-muted-foreground">
              The bell shows a coloured push on a dark card, so bright colours stay readable. iPhones and browsers always show
              pushes in the phone's own colours.
            </p>
            <div className="space-y-2.5">
              <ColourPicker id="title" label="Headline colour" value={draft.title_color} onChange={(v) => set("title_color", v)} />
              <ColourPicker id="body" label="Message colour" value={draft.body_color} onChange={(v) => set("body_color", v)} />
            </div>
          </div>
          <div data-testid="push-sticky">
            <div className="flex items-start justify-between gap-3">
              <div>
                <label htmlFor="push-sticky-on" className={label}>Sticky <AndroidOnlyTag /></label>
                <p className="text-[11px] text-muted-foreground">
                  Stays when the member presses “Clear all”. A tap opens it and removes it. Leaves by itself after the time you pick.
                  iPhone cannot do this — iPhones get a normal push.
                </p>
              </div>
              <Switch id="push-sticky-on" checked={draft.sticky_hours > 0} aria-label="Sticky push"
                onCheckedChange={(on) => set("sticky_hours", on ? 24 : 0)} />
            </div>
            {draft.sticky_hours > 0 && (
              <Select value={String(draft.sticky_hours)} onValueChange={(h) => set("sticky_hours", Number(h))}>
                <SelectTrigger className="mt-2 h-9 w-full text-xs sm:w-64" data-testid="push-sticky-hours" aria-label="Sticky for"><SelectValue /></SelectTrigger>
                <SelectContent>{STICKY_HOURS.map((h) => (
                  <SelectItem key={h} value={String(h)} className="text-xs">Remove after {h < 24 ? `${h} hours` : h === 24 ? "1 day" : `${h / 24} days`}</SelectItem>
                ))}</SelectContent>
              </Select>
            )}
          </div>
          <div>
            <p className={label}>Buttons <NewAppTag /></p>
            <div className="space-y-2">
              {draft.actions.map((a, i) => (
                <div key={i} className="flex gap-2">
                  <Input value={a.label} maxLength={20} placeholder="Enter now" aria-label="Button text"
                    onChange={(e) => set("actions", draft.actions.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} className="h-9 w-32 text-xs" />
                  <Input value={a.link} placeholder="/competitions/…" aria-label="Button link"
                    onChange={(e) => set("actions", draft.actions.map((x, k) => (k === i ? { ...x, link: e.target.value } : x)))} className="h-9 flex-1 text-xs" />
                  <button type="button" aria-label="Remove button" onClick={() => set("actions", draft.actions.filter((_, k) => k !== i))} className="px-1 text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              ))}
              {draft.actions.length < 2 && (
                <button type="button" onClick={() => set("actions", [...draft.actions, { label: "", link: draft.link || "/" }])} className="inline-flex items-center gap-1 text-[11px] text-primary"><Plus className="h-3.5 w-3.5" /> Add a button</button>
              )}
            </div>
          </div>
        </section>

        <section className={card}>
          <p className={label}>Who gets it</p>
          <AudiencePicker value={draft.audience} onChange={(a) => set("audience", a)} />
        </section>

        <section className={card}>
          <p className={label}>When</p>
          <div className="flex flex-wrap items-center gap-2">
            {(["now", "later"] as const).map((w) => (
              <button key={w} type="button" onClick={() => setWhen(w)} data-testid={`push-when-${w}`}
                className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px]", when === w ? "border-primary bg-primary text-primary-foreground" : "border-border")}>
                {w === "now" ? <Send className="h-3.5 w-3.5" /> : <CalendarClock className="h-3.5 w-3.5" />}{w === "now" ? "Send now" : "Schedule"}
              </button>
            ))}
            {when === "later" && (
              <Input type="datetime-local" value={toLocalInput(at)} onChange={(e) => setAt(fromLocalInput(e.target.value))} className="h-9 w-auto text-xs" aria-label="Send at" />
            )}
          </div>
          {when === "later" && count && !count.scheduling_on && (
            <p className="text-[11px] text-destructive">Scheduling is switched off on this site — use Send now.</p>
          )}
        </section>

        <section className={card} data-testid="push-reminder">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Reminder to people who did not open it</p>
              <p className="text-xs text-muted-foreground">
                Goes later only to members who got this push, did not tap it and have not opened the app since. It appears under Scheduled, where you can cancel it.
              </p>
            </div>
            <Switch id="push-reminder-on" checked={!!draft.reminder} aria-label="Send a reminder"
              onCheckedChange={(on) => set("reminder", on
                ? { after_hours: 24, title: draft.title ? fillReminderTitle(draft.title) : "", body: draft.body }
                : null)} />
          </div>
          {draft.reminder && (
            <div className="space-y-2.5">
              <Select value={String(draft.reminder.after_hours)}
                onValueChange={(h) => set("reminder", { ...draft.reminder!, after_hours: Number(h) as (typeof REMINDER_HOURS)[number] })}>
                <SelectTrigger className="h-9 w-full text-xs sm:w-64" data-testid="push-reminder-hours"><SelectValue /></SelectTrigger>
                <SelectContent>{REMINDER_HOURS.map((h) => (
                  <SelectItem key={h} value={String(h)} className="text-xs">{h} hours after it is sent</SelectItem>
                ))}</SelectContent>
              </Select>
              <Input value={draft.reminder.title} maxLength={80} aria-label="Reminder title" placeholder="Reminder title"
                onChange={(e) => set("reminder", { ...draft.reminder!, title: e.target.value })} className="text-sm" />
              <Textarea value={draft.reminder.body} maxLength={240} aria-label="Reminder message" placeholder="Reminder message"
                onChange={(e) => set("reminder", { ...draft.reminder!, body: e.target.value })} className="min-h-[60px] text-sm" />
              {!draft.reminder.title.trim() && <p className="text-xs text-destructive">The reminder needs a title.</p>}
              {count && !count.scheduling_on && (
                <p className="text-xs text-destructive">Scheduling is switched off on this site, so no reminder will be sent.</p>
              )}
            </div>
          )}
        </section>

        <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
          <Button type="button" variant="outline" size="sm" disabled={!titleOk || !!busy} onClick={() => run("save")} className="h-9 text-[11px]">
            {busy === "save" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}Save draft
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={!titleOk || !!busy} onClick={() => run("template")} className="h-9 text-[11px]">
            {busy === "template" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}Save as template
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={!titleOk || !!busy || uploading} onClick={() => run("test")} className="h-9 text-[11px]" data-testid="push-test">
            {busy === "test" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Smartphone className="mr-1.5 h-3.5 w-3.5" />}Test on my phone
          </Button>
          <Button type="button" size="sm" disabled={!canSend || (when === "later" && count?.scheduling_on === false)}
            onClick={() => { setTyped(""); setConfirm(true); }} className="ml-auto h-9 text-[11px] uppercase tracking-[0.12em]" data-testid="push-send">
            {busy === "send" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : when === "now" ? <Send className="mr-1.5 h-3.5 w-3.5" /> : <Clock className="mr-1.5 h-3.5 w-3.5" />}
            {when === "now" ? `Send to ${count?.reachable_members ?? "…"}` : "Schedule"}
          </Button>
          {lastTest && !lastTest.error && (
            <p className="w-full text-[10px] text-muted-foreground">Last test: {lastTest.devices ? `${lastTest.sent} of ${lastTest.devices} of your phones` : lastTest.note}</p>
          )}
        </div>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <PhonePreview title={fillName(draft.title, myFirst)} body={fillName(draft.body, myFirst)} image={draft.image_url} images={draft.images}
          countdownUntil={draft.countdown_until} actions={draft.actions} sticky={draft.sticky_hours > 0}
          titleColor={draft.title_color} bodyColor={draft.body_color} />
        <div className="rounded-xl border border-border bg-card p-2.5" data-testid="push-bell-preview">
          <p className="mb-1.5 flex items-center gap-1 text-[10px] uppercase tracking-[0.12em] text-muted-foreground"><Bell className="h-3 w-3" /> In the bell</p>
          <div className="flex items-start gap-2.5 text-xs">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10"><Megaphone className="h-4 w-4 text-primary" /></span>
            <div className="min-w-0 flex-1">
              <AdminPushTextView title={draft.title || "Title goes here"} message={draft.body || "Your message will appear here."}
                titleColor={draft.title_color} bodyColor={draft.body_color} firstName={myFirst} />
              <span className="text-[10px] text-muted-foreground">now</span>
            </div>
          </div>
        </div>
        <AudiencePanel count={count} loading={isFetching} />
      </aside>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{when === "now" ? "Send this now?" : "Schedule this message?"}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p><strong>{draft.title}</strong> · {audienceText}</p>
                <p>Reaches <strong>{count?.reachable_members ?? 0}</strong> members on <strong>{count?.devices ?? 0}</strong> phones.
                  {when === "now" ? " Once a phone buzzes it cannot be taken back." : " You can cancel it until it goes."}</p>
                {draft.reminder && <p>Reminder: <strong>{draft.reminder.after_hours} hours</strong> later, only to members who did not open it.</p>}
                {when === "now" && (
                  <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type SEND to confirm" aria-label="Type SEND to confirm" />
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction disabled={when === "now" && typed.trim().toUpperCase() !== "SEND"}
              onClick={() => { setConfirm(false); void run("send"); }}>
              {when === "now" ? "Send now" : "Schedule"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
