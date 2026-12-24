/**
 * /marketplace/sell — "Sell your photos": a member applies to become a marketplace photographer
 * (Photo Marketplace step 1, 20261224_8000). Admin approves in Admin → Marketplace.
 *
 * Shown only while the `marketplace` switch lets the member in; otherwise the page does not exist (NotFound).
 * The database checks the same switch, the agreement version and every field again (mp_seller_apply), so this
 * screen is never the enforcement. Only the last 4 PAN characters are asked for and kept.
 * Approved sellers upload and manage their photos here (step 2, SellerPhotos, 20261224_8010).
 * iPhone app: redirected away in App.tsx (seller money tools stay on the website and Android).
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Clock, Loader2, ShieldAlert, XCircle } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import NotFound from "@/pages/NotFound";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader, Panel } from "@/components/ui/page-kit";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { toast } from "@/hooks/core/use-toast";
import { AGREEMENT_IS_DRAFT, AGREEMENT_POINTS, AGREEMENT_VERSION } from "@/lib/marketplace/agreement";
import SellerPhotos from "@/components/marketplace/SellerPhotos";
import SellerSales from "@/components/marketplace/SellerSales";
import SellerCoupons from "@/components/marketplace/SellerCoupons";
import { applyAsSeller, getMySeller, getSettings, marketErrorText, type MarketSettings, type MySeller } from "@/lib/marketplace/api";

type Rpc = (fn: string, a?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
const rpc: Rpc = (fn, a) => (supabase.rpc as unknown as Rpc)(fn, a);

type Load = { state: "loading" } | { state: "closed" } | { state: "error"; message: string }
  | { state: "ready"; settings: MarketSettings; mine: MySeller | null };

const PAN_RE = /^[0-9]{3}[A-Z]$/;

function StatusPanel({ mine }: { mine: MySeller }) {
  const when = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
  if (mine.status === "pending") {
    return (
      <Panel className="flex gap-3 p-4" as="section">
        <Clock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
        <div>
          <h2 className="font-semibold">Your application is waiting for review</h2>
          <p className="text-sm text-muted-foreground">Sent {when(mine.applied_at)}. An admin checks your ID and bank details, then approves you. You can change your details below until then.</p>
        </div>
      </Panel>
    );
  }
  if (mine.status === "approved") {
    return (
      <Panel className="flex gap-3 p-4" as="section">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div>
          <h2 className="font-semibold">You are an approved marketplace photographer</h2>
          <p className="text-sm text-muted-foreground">Approved {when(mine.reviewed_at)}. Upload your photos below. Each one is reviewed by an admin before it goes on sale.</p>
        </div>
      </Panel>
    );
  }
  if (mine.status === "suspended") {
    return (
      <Panel className="flex gap-3 p-4" as="section">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
        <div>
          <h2 className="font-semibold">Your seller account is suspended</h2>
          {mine.admin_note && <p className="text-sm">Reason: {mine.admin_note}</p>}
          <p className="text-sm text-muted-foreground">Contact support if you think this is a mistake.</p>
        </div>
      </Panel>
    );
  }
  return (
    <Panel className="flex gap-3 p-4" as="section">
      <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
      <div>
        <h2 className="font-semibold">Your application was not approved</h2>
        {mine.admin_note && <p className="text-sm">Reason: {mine.admin_note}</p>}
        <p className="text-sm text-muted-foreground">You can fix the details below and apply again.</p>
      </div>
    </Panel>
  );
}

export default function MarketplaceSell() {
  const { user, loading: authLoading } = useAuth();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [legalName, setLegalName] = useState("");
  const [pan, setPan] = useState("");
  const [about, setAbout] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const { data: open, error } = await rpc("feature_allowed_me", { _feature: "marketplace" });
      if (error || open !== true) { setLoad({ state: "closed" }); return; }
      const [settings, mine] = await Promise.all([getSettings(), getMySeller(user.id)]);
      setLoad({ state: "ready", settings, mine });
      if (mine) { setLegalName(mine.legal_name); setPan(mine.pan_last4); setAbout(mine.about_work ?? ""); }
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading && !user) setLoad({ state: "closed" });
    else if (user) void refresh();
  }, [authLoading, user, refresh]);

  if (load.state === "loading" || authLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background" aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </main>
    );
  }
  if (load.state === "closed") return <NotFound />;

  const versionOk = load.state === "ready" && load.settings.agreement_version === AGREEMENT_VERSION;
  const mine = load.state === "ready" ? load.mine : null;
  const canApply = load.state === "ready" && versionOk && (!mine || mine.status === "pending" || mine.status === "rejected");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const name = legalName.trim();
    const p = pan.trim().toUpperCase();
    if (name.length < 2 || name.length > 120) { setFormError("Write your full legal name, as on your PAN card."); return; }
    if (!PAN_RE.test(p)) { setFormError("The last 4 characters of a PAN look like 123A: three numbers and a letter."); return; }
    if (about.length > 1000) { setFormError("About your work: 1000 characters at most."); return; }
    if (!agreed) { setFormError("Read the seller agreement and tick the box to accept it."); return; }
    setSending(true);
    try {
      await applyAsSeller({ legalName: name, panLast4: p, aboutWork: about, agreementVersion: AGREEMENT_VERSION });
      toast({ title: "Application sent", description: "An admin will review it." });
      setAgreed(false);
      await refresh();
    } catch (err) {
      setFormError(marketErrorText(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="min-h-screen bg-background">
      <PageSEO title="Sell your photos" description="Apply to sell licences for your photos on 50mm Retina World." noindex />
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 pb-12 pt-5 md:py-12">
        <PageHeader
          back={{ label: "Dashboard", to: "/dashboard" }}
          title="Sell your photos"
          subtitle="Approved photographers sell licences for their photos. Buyers see a watermarked preview; the full photo is sent only after payment."
        />

        {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
        {mine && <StatusPanel mine={mine} />}
        {mine?.status === "approved" && load.state === "ready" && <SellerPhotos settings={load.settings} />}
        {mine?.status === "approved" && load.state === "ready" && <SellerCoupons settings={load.settings} />}
        {mine && mine.status !== "pending" && mine.status !== "rejected" && <SellerSales />}

        {load.state === "ready" && !versionOk && (
          <Alert><AlertDescription>The seller agreement is being updated. Please come back a little later.</AlertDescription></Alert>
        )}

        {canApply && load.state === "ready" && (
          <form onSubmit={(e) => void submit(e)} className="space-y-5" noValidate>
            <Panel className="space-y-2 p-4" as="section">
              <h2 className="font-semibold">How the money works</h2>
              <p className="text-sm text-muted-foreground">
                You can sell in ₹, in $, or both, with a separate price for each. For each sale, the payment fee is taken first. 50mm Retina World keeps <strong className="text-foreground">{load.settings.commission_pct}%</strong> of the price shown to the buyer on ₹ sales and <strong className="text-foreground">{load.settings.commission_pct_usd}%</strong> on $ sales, and you get the rest in your 50mm Wallet ($ sales in dollars; ₹ sales changed to dollars at the Wallet rate on the day they become available).
                It stays pending for {load.settings.hold_days} days (the refund window), then you can withdraw it.
              </p>
              <p className="text-sm text-muted-foreground">
                Example on a ₹100 sale on the website: Razorpay fee about ₹2.36, 50mm ₹{load.settings.commission_pct}, you get about ₹{(100 - 2.36 - load.settings.commission_pct).toFixed(2)}.
                App sales pay you less, because Apple and Google keep about {load.settings.store_fee_pct}%.
              </p>
            </Panel>

            <Panel className="space-y-4 p-4" as="section">
              <div className="space-y-1.5">
                <Label htmlFor="mp-name">Full legal name (as on your PAN card)</Label>
                <Input id="mp-name" value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={120} autoComplete="name" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mp-pan">Last 4 characters of your PAN</Label>
                <Input id="mp-pan" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 4))}
                  inputMode="text" maxLength={4} placeholder="123A" className="w-28 font-mono" autoComplete="off" />
                <p className="text-xs text-muted-foreground">We never ask for your full PAN here. An admin checks your ID and bank details before approving.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mp-about">About your photography (optional)</Label>
                <Textarea id="mp-about" value={about} onChange={(e) => setAbout(e.target.value)} maxLength={1000} rows={4}
                  placeholder="What you shoot, where, and for how long." />
              </div>
            </Panel>

            <Panel className="space-y-3 p-4" as="section">
              <h2 className="font-semibold">Seller agreement <span className="text-sm font-normal text-muted-foreground">(version {AGREEMENT_VERSION})</span></h2>
              {AGREEMENT_IS_DRAFT && (
                <p className="text-sm text-muted-foreground">Draft: a lawyer checks this text before the marketplace opens.</p>
              )}
              <ol className="max-h-72 list-decimal space-y-2 overflow-y-auto rounded-md border border-border p-3 pl-8 text-sm">
                {AGREEMENT_POINTS.map((t) => <li key={t}>{t}</li>)}
              </ol>
              <div className="flex items-start gap-2">
                <Checkbox id="mp-agree" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} className="mt-0.5" />
                <Label htmlFor="mp-agree" className="text-sm font-normal leading-snug">I have read the seller agreement and I accept it.</Label>
              </div>
            </Panel>

            {formError && <Alert variant="destructive"><AlertDescription>{formError}</AlertDescription></Alert>}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={sending}>
                {sending && <Loader2 className="animate-spin" />} {mine ? "Send again" : "Apply to sell"}
              </Button>
              <Button asChild variant="ghost"><Link to="/dashboard">Not now</Link></Button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
