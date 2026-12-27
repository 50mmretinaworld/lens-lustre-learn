/**
 * Admin → Marketplace (Photo Marketplace step 1, 20261224_8000). Admin only (no sub-role lists "marketplace").
 *
 *   Switch    who can see the marketplace (Off / Selected members / All members) — the shared switch card
 *   Sellers   applications → Approve (needs "ID and bank checked") / Turn down (reason) / Suspend / Reinstate
 *   Photos    uploaded photos with their watermarked preview → Approve / Turn down / Remove (step 2, 20261224_8010)
 *   Settings  commission %, largest coupon %, hold days, upload limits, price list, agreement version,
 *             "Remove GPS location from the buyer's file" (20261225_8090, default ON), with a live "who gets what" example drawn by the same rule as the database (lib/marketplace/money)
 *   Activity  every seller and settings action (append-only log)
 *
 * Every action is checked again by the database (admin role, allowed status change, every range).
 */
import { useSearchParams } from "react-router-dom";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Chip, PageHeader, Panel, StatTile } from "@/components/ui/page-kit";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { memberPath } from "@/lib/urlHelpers";
import { AGREEMENT_VERSION } from "@/lib/marketplace/agreement";
import {
  AUDIT_WORDS, adminAudit, adminDecide, adminListSellers, decisionsFor, getSettings, marketErrorText, updateSettings,
  type AdminSellerRow, type AuditRow, type MarketSettings, type SellerDecision, type SellerStatus, type SettingsPatch,
} from "@/lib/marketplace/api";
import { CURRENCIES, CURRENCY_SIGN, exampleRows, formatMinor, RAZORPAY_EXAMPLE_PCT, type Currency } from "@/lib/marketplace/money";

import PhotoReviewTab from "@/components/admin/marketplace/PhotoReviewTab";
import OrdersTab from "@/components/admin/marketplace/OrdersTab";
import CouponsTab from "@/components/admin/marketplace/CouponsTab";
import CollectionsTab from "@/components/admin/marketplace/CollectionsTab";
import TheftTab from "@/components/admin/marketplace/TheftTab";
import PreviewStarter from "@/components/admin/marketplace/PreviewStarter";
import { adminPhotos } from "@/lib/marketplace/photos";

const AdminVideoFeature = lazy(() => import("@/components/admin/video/AdminVideoFeature"));

const STATUS_WORD: Record<SellerStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Turned down", suspended: "Suspended" };
const DECISION_WORD: Record<SellerDecision, string> = { approve: "Approve", reject: "Turn down", suspend: "Suspend", reinstate: "Reinstate" };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ── Sellers ────────────────────────────────────────────────────────────────────────────────────────────────────
function DecideDialog({ row, decision, onClose, onDone }: {
  row: AdminSellerRow; decision: SellerDecision; onClose: () => void; onDone: () => void;
}) {
  const [kyc, setKyc] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const needsKyc = decision === "approve" || decision === "reinstate";
  const needsNote = decision === "reject" || decision === "suspend";
  const go = async () => {
    setErr(null);
    if (needsKyc && !kyc) { setErr("Tick \"ID and bank checked\" first."); return; }
    if (needsNote && !note.trim()) { setErr("Write the reason. The member sees it."); return; }
    setBusy(true);
    try {
      await adminDecide(row.user_id, decision, kyc, note);
      toast({ title: `${DECISION_WORD[decision]}: done`, description: row.full_name ?? row.legal_name });
      onDone();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{DECISION_WORD[decision]} <MemberName userId={row.user_id} name={row.full_name ?? row.legal_name} />?</DialogTitle>
          <DialogDescription>
            Legal name {row.legal_name} · PAN ending {row.pan_last4} · applied {day(row.applied_at)}
          </DialogDescription>
        </DialogHeader>
        {needsKyc && (
          <div className="flex items-start gap-2">
            <Checkbox id="mp-kyc" checked={kyc} onCheckedChange={(v) => setKyc(v === true)} className="mt-0.5" />
            <Label htmlFor="mp-kyc" className="text-sm font-normal leading-snug">
              ID and bank checked: the PAN ending {row.pan_last4} belongs to {row.legal_name}, and their Wallet bank account is in the same name.
            </Label>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="mp-note">{needsNote ? "Reason (shown to them)" : "Note (optional, shown to them)"}</Label>
          <Textarea id="mp-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={needsNote ? "destructive" : "default"} onClick={() => void go()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} {DECISION_WORD[decision]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SellersTab() {
  const [filter, setFilter] = useState<SellerStatus | null>("pending");
  const [rows, setRows] = useState<AdminSellerRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [acting, setActing] = useState<{ row: AdminSellerRow; decision: SellerDecision } | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    try { setRows(await adminListSellers(filter)); setErr(null); } catch (e) { setErr(marketErrorText(e)); setRows([]); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  const filters: Array<[SellerStatus | null, string]> = [["pending", "Waiting"], ["approved", "Approved"], ["rejected", "Turned down"], ["suspended", "Suspended"], [null, "All"]];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {filters.map(([k, label]) => <Chip key={label} on={filter === k} onClick={() => setFilter(k)}>{label}</Chip>)}
        <Button variant="ghost" size="sm" onClick={() => void load()} className="ml-auto"><RefreshCw /> Refresh</Button>
      </div>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      {rows === null ? (
        <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : rows.length === 0 ? (
        <Panel className="p-6 text-center text-sm text-muted-foreground">No applications here.</Panel>
      ) : (
        <Panel divided>
          {rows.map((r) => (
            <div key={r.user_id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
              <div className="flex min-w-0 flex-1 gap-3">
                <Avatar className="h-10 w-10 shrink-0">
                  {r.avatar_url && <AvatarImage src={r.avatar_url} alt="" />}
                  <AvatarFallback>{(r.full_name ?? r.legal_name).slice(0, 1).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <MemberName userId={r.user_id} name={r.full_name ?? "—"} className="font-medium" />
                    {memberPath(r.handle) && (
                      <a href={memberPath(r.handle) ?? undefined} target="_blank" rel="noreferrer" className="text-sm text-muted-foreground hover:underline">@{r.handle}</a>
                    )}
                    <Badge variant={r.status === "approved" ? "default" : r.status === "pending" ? "secondary" : "destructive"}>{STATUS_WORD[r.status]}</Badge>
                  </div>
                  <p className="text-sm">Legal name: {r.legal_name} · PAN ending <span className="font-mono">{r.pan_last4}</span></p>
                  <p className="text-sm text-muted-foreground">
                    Applied {day(r.applied_at)} · agreement {r.agreement_version}{r.kyc_checked ? " · ID and bank checked" : ""}
                    {r.reviewed_at ? ` · decided ${day(r.reviewed_at)}` : ""}
                  </p>
                  {r.about_work && <p className="whitespace-pre-line text-sm">{r.about_work}</p>}
                  {r.admin_note && <p className="text-sm text-muted-foreground">Note: {r.admin_note}</p>}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {decisionsFor(r.status).map((d) => (
                  <Button key={d} size="sm" variant={d === "reject" || d === "suspend" ? "outline" : "default"} onClick={() => setActing({ row: r, decision: d })}>
                    {DECISION_WORD[d]}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </Panel>
      )}
      {acting && (
        <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />
      )}
    </div>
  );
}

// ── Settings ───────────────────────────────────────────────────────────────────────────────────────────────────
type TextKey = "commission_pct" | "commission_pct_usd" | "coupon_max_pct" | "hold_days" | "max_original_mb" | "max_photos_per_seller" | "price_steps" | "price_steps_usd" | "agreement_version";
type Form = Record<TextKey, string> & { remove_gps: boolean };
/** $ list shown in dollars ("0.99, 5, 600"), stored in cents. */
const dollarsText = (cents: number[]) => cents.map((c) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100))).join(", ");
const toForm = (s: MarketSettings): Form => ({
  commission_pct: String(s.commission_pct), commission_pct_usd: String(s.commission_pct_usd),
  coupon_max_pct: String(s.coupon_max_pct), hold_days: String(s.hold_days), max_original_mb: String(s.max_original_mb),
  max_photos_per_seller: String(s.max_photos_per_seller), price_steps: s.price_steps.join(", "),
  price_steps_usd: dollarsText(s.price_steps_usd), agreement_version: s.agreement_version, remove_gps: s.remove_gps,
});
const FIELDS: Array<{ key: Exclude<TextKey, "price_steps" | "price_steps_usd" | "agreement_version">; label: string; hint: string; step?: string }> = [
  { key: "commission_pct", label: "50mm commission % on ₹ sales", hint: "Of the ₹ price shown to the buyer. 0 to 50.", step: "0.01" },
  { key: "commission_pct_usd", label: "50mm commission % on $ sales", hint: "Of the $ price shown to the buyer. 0 to 50.", step: "0.01" },
  { key: "coupon_max_pct", label: "Largest coupon %", hint: "Coupons above this are refused. 0 to 90." },
  { key: "hold_days", label: "Hold days", hint: "The photographer's share stays pending this long (refund window). 0 to 60." },
  { key: "max_original_mb", label: "Largest photo file (MB)", hint: "Per uploaded original. 1 to 100." },
  { key: "max_photos_per_seller", label: "Photos per photographer", hint: "Keeps the free 10 GB storage safe. 1 to 1000." },
];

function SettingsTab() {
  const [saved, setSaved] = useState<MarketSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [example, setExample] = useState(100);
  const [exCur, setExCur] = useState<Currency>("inr");

  useEffect(() => {
    getSettings().then((s) => { setSaved(s); setForm(toForm(s)); }, (e) => setErr(marketErrorText(e)));
  }, []);

  const rows = useMemo(() => {
    if (!form) return [];
    const n = (v: string) => Number(v);
    return exampleRows(example, n(exCur === "inr" ? form.commission_pct : form.commission_pct_usd), n(form.coupon_max_pct));
  }, [form, example, exCur]);
  const examples: Record<Currency, number[]> = { inr: [99, 100, 199, 499], usd: [1, 5, 10, 600] };

  if (!form || !saved) {
    return err ? <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>
      : <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }

  const patch = (): SettingsPatch | string => {
    const p: SettingsPatch = {};
    const old = toForm(saved);
    for (const f of FIELDS) {
      if (form[f.key].trim() === old[f.key]) continue;
      const v = Number(form[f.key]);
      if (form[f.key].trim() === "" || !Number.isFinite(v)) return `${f.label}: write a number.`;
      p[f.key] = v;
    }
    if (form.price_steps.trim() !== old.price_steps) {
      const steps = form.price_steps.split(/[,\s]+/).filter(Boolean).map(Number);
      if (!steps.length || steps.some((s) => !Number.isInteger(s))) return "Price list: whole rupees separated by commas, e.g. 99, 149, 199.";
      p.price_steps = steps;
    }
    if (form.price_steps_usd.trim() !== old.price_steps_usd) {
      const dollars = form.price_steps_usd.split(/[,\s]+/).filter(Boolean).map(Number);
      if (!dollars.length || dollars.some((d) => !Number.isFinite(d) || Math.round(d * 100) !== Math.round(d * 1000) / 10)) {
        return "$ price list: dollars separated by commas, at most 2 decimals, e.g. 0.99, 5, 600.";
      }
      p.price_steps_usd = dollars.map((d) => Math.round(d * 100));
    }
    if (form.agreement_version.trim() !== old.agreement_version) p.agreement_version = form.agreement_version.trim();
    if (form.remove_gps !== old.remove_gps) p.remove_gps = form.remove_gps;
    return p;
  };

  const save = async () => {
    setErr(null);
    const p = patch();
    if (typeof p === "string") { setErr(p); return; }
    if (!Object.keys(p).length) { toast({ title: "Nothing changed" }); return; }
    setBusy(true);
    try {
      const s = await updateSettings(p);
      setSaved(s); setForm(toForm(s));
      toast({ title: "Marketplace settings saved", description: "New sales use them. Past sales keep the numbers they were sold with." });
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const set = (k: TextKey) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="space-y-5">
      <Panel className="grid gap-4 p-4 sm:grid-cols-2" as="section">
        {FIELDS.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`mp-${f.key}`}>{f.label}</Label>
            <Input id={`mp-${f.key}`} type="number" inputMode="decimal" step={f.step ?? "1"} value={form[f.key]} onChange={set(f.key)} className="w-36" />
            <p className="text-xs text-muted-foreground">{f.hint}</p>
          </div>
        ))}
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="mp-steps">Price list (₹, whole rupees)</Label>
          <Input id="mp-steps" value={form.price_steps} onChange={set("price_steps")} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="mp-steps-usd">Price list ($, US dollars)</Label>
          <Input id="mp-steps-usd" value={form.price_steps_usd} onChange={set("price_steps_usd")} />
          <p className="text-xs text-muted-foreground">Photographers pick their Standard and Extended prices from these lists: a ₹ price, a $ price, or both (separate prices, not a conversion). Lowest first.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mp-ver">Seller agreement version</Label>
          <Input id="mp-ver" value={form.agreement_version} onChange={set("agreement_version")} className="w-40 font-mono" />
          <p className="text-xs text-muted-foreground">
            The website's text is version <span className="font-mono">{AGREEMENT_VERSION}</span>. Change this only together with a new agreement text, or nobody can apply.
          </p>
        </div>
        <div className="flex items-start gap-3 sm:col-span-2">
          <Switch id="mp-remove-gps" checked={form.remove_gps} onCheckedChange={(on) => setForm({ ...form, remove_gps: on })} aria-describedby="mp-remove-gps-hint" />
          <div className="space-y-1">
            <Label htmlFor="mp-remove-gps">Remove GPS location from the buyer's file</Label>
            <p id="mp-remove-gps-hint" className="text-xs text-muted-foreground">Camera details stay; only the place where the photo was taken is removed.</p>
          </div>
        </div>
      </Panel>

      <Panel className="space-y-3 p-4" as="section">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Who gets what</h2>
          <span className="text-sm text-muted-foreground">for a photo shown at</span>
          {CURRENCIES.flatMap((c) => examples[c].map((v) => (
            <Chip key={`${c}${v}`} on={exCur === c && example === v} onClick={() => { setExCur(c); setExample(v); }}>{CURRENCY_SIGN[c]}{v}</Chip>
          )))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-1.5 pr-3 font-normal">Sale</th><th className="pr-3 font-normal">Buyer pays</th><th className="pr-3 font-normal">Fee</th><th className="pr-3 font-normal">50mm</th><th className="font-normal">Photographer</th></tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {rows.map((r) => (
                <tr key={r.label}>
                  <td className="py-1.5 pr-3">{r.label}</td>
                  <td className="pr-3">{formatMinor(r.paidPaise, exCur)}</td>
                  <td className="pr-3">{formatMinor(r.feePaise, exCur)}</td>
                  <td className="pr-3">{r.split ? formatMinor(r.split.commissionPaise, exCur) : "—"}</td>
                  <td className="font-semibold">{r.split ? formatMinor(r.split.photographerPaise, exCur) : <span className="text-destructive">refused: below {CURRENCY_SIGN[exCur]}0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Website fee here is Razorpay's usual {RAZORPAY_EXAMPLE_PCT}% (2% + 18% GST). Real sales use the exact fee Razorpay reports for each payment. The numbers follow the boxes above before you save.
        </p>
      </Panel>

      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <div className="flex items-center gap-3">
        <Button onClick={() => void save()} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Save settings</Button>
        <Button variant="ghost" onClick={() => { setForm(toForm(saved)); setErr(null); }} disabled={busy}>Undo changes</Button>
        <span className="text-sm text-muted-foreground">Last saved {stamp(saved.updated_at)}</span>
      </div>
      <PreviewStarter />
    </div>
  );
}

// ── Activity ───────────────────────────────────────────────────────────────────────────────────────────────────
function ActivityTab() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { adminAudit(200).then(setRows, (e) => { setErr(marketErrorText(e)); setRows([]); }); }, []);
  if (rows === null) return <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  return (
    <div className="space-y-3">
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      {rows.length === 0 ? <Panel className="p-6 text-center text-sm text-muted-foreground">Nothing yet.</Panel> : (
        <Panel divided>
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap gap-x-2 px-4 py-2.5 text-sm">
              <span className="text-muted-foreground tabular-nums">{stamp(r.at)}</span>
              <MemberName userId={r.actor} name={r.actor_name ?? "System"} className="font-medium" />
              <span>{AUDIT_WORDS[r.action] ?? r.action}</span>
              {r.target_name && r.target_user !== r.actor && <MemberName userId={r.target_user} name={r.target_name} className="font-medium" />}
              {typeof r.detail?.note === "string" && r.detail.note && <span className="text-muted-foreground">“{r.detail.note}”</span>}
            </div>
          ))}
        </Panel>
      )}
    </div>
  );
}

const MODULE_TABS = ["sellers", "photos", "orders", "coupons", "collections", "theft", "settings", "activity"];

export default function MarketplaceModule() {
  // /admin/marketplace?tab=photos opens that tab (admin front page, bell)
  const [params] = useSearchParams();
  const asked = params.get("tab");
  const [tab, setTab] = useState(asked && MODULE_TABS.includes(asked) ? asked : "sellers");
  useEffect(() => { if (asked && MODULE_TABS.includes(asked)) setTab(asked); }, [asked]);
  const [counts, setCounts] = useState<{ pending: number; approved: number; photos: number } | null>(null);
  useEffect(() => {
    Promise.all([adminListSellers("pending"), adminListSellers("approved"), adminPhotos("review")])
      .then(([p, a, ph]) => setCounts({ pending: p.length, approved: a.length, photos: ph.length }), () => setCounts(null));
  }, [tab]);
  // Same width and centring as the shared switch card (mx-auto max-w-5xl), so every edge lines up.
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        title="Marketplace"
        subtitle="Approved photographers sell licences for their photos. Switch, seller applications, photo review, orders and refunds, coupons, and settings. Buyers pay on the website (Razorpay). The apps show the photos but do not sell."
      />
      <Suspense fallback={null}><AdminVideoFeature feature="marketplace" /></Suspense>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="Sellers waiting for review" value={counts ? counts.pending : "—"} />
        <StatTile label="Approved photographers" value={counts ? counts.approved : "—"} />
        <StatTile label="Photos waiting for review" value={counts ? counts.photos : "—"} />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="max-w-full justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TabsTrigger value="sellers">Sellers</TabsTrigger>
          <TabsTrigger value="photos">Photos</TabsTrigger>
          <TabsTrigger value="orders">Orders</TabsTrigger>
          <TabsTrigger value="coupons">Coupons</TabsTrigger>
          <TabsTrigger value="collections">Collections</TabsTrigger>
          <TabsTrigger value="theft">Theft &amp; reports</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <TabsContent value="sellers" className="mt-4"><SellersTab /></TabsContent>
        <TabsContent value="photos" className="mt-4"><PhotoReviewTab /></TabsContent>
        <TabsContent value="orders" className="mt-4"><OrdersTab /></TabsContent>
        <TabsContent value="coupons" className="mt-4"><CouponsTab /></TabsContent>
        <TabsContent value="collections" className="mt-4"><CollectionsTab /></TabsContent>
        <TabsContent value="theft" className="mt-4"><TheftTab /></TabsContent>
        <TabsContent value="settings" className="mt-4"><SettingsTab /></TabsContent>
        <TabsContent value="activity" className="mt-4"><ActivityTab /></TabsContent>
      </Tabs>
    </div>
  );
}
