/**
 * /marketplace/sell — "Sell your photos": a member applies to become a marketplace photographer
 * (Photo Marketplace step 1, 20261224_8000). Admin approves in Admin → Marketplace.
 *
 * This address is shared as a link (Owner 28 Dec): a visitor goes to Join Now and comes back here afterwards, and every
 * signed-in member gets this page. While the `marketplace` switch keeps a member out, it says the shop opens soon.
 * The database checks the same switch, the agreement version and every field again (mp_seller_apply), so this
 * screen is never the enforcement. Only the last 4 PAN characters are asked for and kept.
 * Approved sellers upload and manage their photos here (step 2, SellerPhotos, 20261224_8010).
 * iPhone app: redirected away in App.tsx (seller money tools stay on the website and Android).
 *
 * Design v2 (Owner 25 Dec 2026): an approved seller sees a dashboard — a money strip (held / in Wallet / sales,
 * from the same mp_my_sales list the Sales tab shows), then Photos | Sales | Offers tabs.
 *
 * The agreement text comes from the database (Admin → Marketplace → Licences, SQL 20261228_8200). After it changes, an
 * approved photographer accepts the new one here before adding a photo; photos on sale stay on sale (Owner 28 Dec).
 */
import "@/styles/marketplace.css";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Clock, Loader2, ShieldAlert, XCircle } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { toast } from "@/hooks/core/use-toast";
import { useShop } from "@/components/marketplace/ShopFrame";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { SignInRedirect } from "@/components/marketplace/SignIn";
import SellerPhotos from "@/components/marketplace/SellerPhotos";
import SellerSales from "@/components/marketplace/SellerSales";
import SellerCoupons from "@/components/marketplace/SellerCoupons";
import { acceptAgreement, applyAsSeller, getAgreement, getMySeller, getSettings, marketErrorText, type Agreement, type MarketSettings, type MySeller } from "@/lib/marketplace/api";
import { formatMinor, type Currency } from "@/lib/marketplace/money";
import { mySales, totalsByCurrency, type Sale } from "@/lib/marketplace/orders";
import { cn } from "@/lib/utils";

type Rpc = (fn: string, a?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
const rpc: Rpc = (fn, a) => (supabase.rpc as unknown as Rpc)(fn, a);

type Load = { state: "loading" } | { state: "closed" } | { state: "error"; message: string }
  | { state: "ready"; settings: MarketSettings; agreement: Agreement; mine: MySeller | null };

const PAN_RE = /^[0-9]{3}[A-Z]$/;
const when = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

function StatusPanel({ mine }: { mine: MySeller }) {
  const row = (icon: React.ReactNode, tone: string, title: string, body: React.ReactNode) => (
    <section className="flex gap-3 rounded-2xl border border-border bg-card p-4">
      <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full [&_svg]:h-5 [&_svg]:w-5", tone)} aria-hidden>{icon}</span>
      <div className="min-w-0">
        <h2 className="text-base font-bold">{title}</h2>
        <div className="mt-0.5 space-y-1 text-sm text-muted-foreground">{body}</div>
      </div>
    </section>
  );
  if (mine.status === "pending") {
    return row(<Clock />, "bg-primary/10 text-primary", "Your application is waiting for review",
      <p>Sent {when(mine.applied_at)}. An admin checks your ID and bank details, then approves you. You can change your details below until then.</p>);
  }
  if (mine.status === "approved") {
    return row(<CheckCircle2 />, "bg-[hsl(var(--mp-ok)/0.12)] text-[hsl(var(--mp-ok))]", "You are an approved marketplace photographer",
      <p>Approved {when(mine.reviewed_at)}. Each photo you upload is reviewed by an admin before it goes on sale.</p>);
  }
  if (mine.status === "suspended") {
    return row(<ShieldAlert />, "bg-destructive/10 text-destructive", "Your seller account is suspended",
      <>{mine.admin_note && <p className="text-foreground">Reason: {mine.admin_note}</p>}<p>Contact support if you think this is a mistake.</p></>);
  }
  return row(<XCircle />, "bg-destructive/10 text-destructive", "Your application was not approved",
    <>{mine.admin_note && <p className="text-foreground">Reason: {mine.admin_note}</p>}<p>You can fix the details below and apply again.</p></>);
}

/** The money strip: what is held in the refund window, what reached the Wallet, how many sales. */
function MoneyStrip({ sales, holdDays }: { sales: Sale[] | null; holdDays: number }) {
  const sum = (t: Partial<Record<Currency, number>>) => {
    const parts = (Object.keys(t) as Currency[]).map((c) => formatMinor(t[c] ?? 0, c));
    return parts.length ? parts.join(" + ") : "0";
  };
  const cells: { label: string; value: string }[] = sales ? [
    { label: `Held for ${holdDays} days`, value: sum(totalsByCurrency(sales, "paid")) },
    { label: "Sent to your Wallet", value: sum(totalsByCurrency(sales, "released")) },
    { label: "Sales", value: sales.filter((s) => s.status === "paid" || s.status === "released").length.toLocaleString("en-IN") },
  ] : [];
  return (
    <section aria-label="Your earnings" className="grid grid-cols-3 divide-x divide-border overflow-hidden rounded-2xl border border-border bg-card">
      {(sales ? cells : [0, 1, 2].map(() => null)).map((c, i) => (
        <div key={i} className="flex min-w-0 flex-col justify-between px-3 py-3.5 sm:px-5 sm:py-4">
          {c ? (
            <>
              <p className="text-xs leading-snug text-muted-foreground">{c.label}</p>
              <p className="mp-display mt-1 truncate text-lg sm:text-2xl" title={c.value}>{c.value}</p>
            </>
          ) : (
            <><Skeleton className="h-3 w-16 rounded-full motion-reduce:animate-none" /><Skeleton className="mt-2 h-6 w-20 rounded-full motion-reduce:animate-none" /></>
          )}
        </div>
      ))}
    </section>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 className="flex items-center gap-3 text-base font-bold">
        <span className="mp-display flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm text-primary-foreground" aria-hidden>{n}</span>
        {title}
      </h2>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

/** The agreement as the member reads it, with the tick box. */
function AgreementText({ a, agreed, onAgreed }: { a: Agreement; agreed: boolean; onAgreed: (v: boolean) => void }) {
  return (
    <>
      {a.is_draft && <p className="text-sm text-muted-foreground">Draft: a lawyer checks this text before the marketplace opens.</p>}
      <ol className="max-h-72 list-decimal space-y-2 overflow-y-auto rounded-xl bg-muted p-3 pl-8 text-sm">
        {a.points.map((t, i) => <li key={i}>{t}</li>)}
      </ol>
      <div className="flex items-start gap-3">
        <Checkbox id="mp-agree" checked={agreed} onCheckedChange={(v) => onAgreed(v === true)} className="mt-0.5 h-5 w-5" />
        <Label htmlFor="mp-agree" className="text-sm font-normal leading-snug">I have read the seller agreement and I accept it.</Label>
      </div>
    </>
  );
}

/** The agreement changed after this photographer accepted it. */
function AcceptAgain({ a, onDone }: { a: Agreement; onDone: () => Promise<void> }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accept = async () => {
    setBusy(true); setError(null);
    try { await acceptAgreement(a.version); toast({ title: "Thank you. You can add photos again." }); await onDone(); }
    catch (e) { setError(marketErrorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="mp-again-h" className="space-y-4 rounded-2xl border border-primary/50 bg-card p-4 sm:p-5">
      <div>
        <h2 id="mp-again-h" className="text-base font-bold">The seller agreement has changed</h2>
        <p className="mt-1 text-sm text-muted-foreground">Please read and accept version {a.version} before you add a new photo. Your photos on sale stay on sale.</p>
      </div>
      <AgreementText a={a} agreed={agreed} onAgreed={setAgreed} />
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Button disabled={!agreed || busy} onClick={() => void accept()} className="h-11 rounded-full px-6">{busy && <Loader2 className="animate-spin" />} Accept</Button>
    </section>
  );
}

export default function MarketplaceSell() {
  const { user, loading: authLoading } = useAuth();
  const { may, ready, page } = useShop();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [legalName, setLegalName] = useState("");
  const [pan, setPan] = useState("");
  const [about, setAbout] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [salesError, setSalesError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const { data: open, error } = await rpc("feature_allowed_me", { _feature: "marketplace" });
      if (error || open !== true) { setLoad({ state: "closed" }); return; }
      const [settings, mine] = await Promise.all([getSettings(), getMySeller(user.id)]);
      setLoad({ state: "ready", settings, agreement: await getAgreement(settings.agreement_version), mine });
      if (mine) { setLegalName(mine.legal_name); setPan(mine.pan_last4); setAbout(mine.about_work ?? ""); }
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    }
  }, [user]);

  useEffect(() => {
    if (user) void refresh();
  }, [user, refresh]);

  // the sales list (mp_my_sales) feeds both the money strip and the Sales tab — one request
  const status = load.state === "ready" ? load.mine?.status ?? null : null;
  const hasSales = status === "approved" || status === "suspended";
  useEffect(() => {
    if (!hasSales) return;
    let live = true;
    mySales().then((s) => { if (live) setSales(s); }, (e: unknown) => { if (live) setSalesError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [hasSales]);

  if (!authLoading && !user) return <SignInRedirect to="/signup" />;
  if (load.state === "loading" || authLoading) {
    return (
      <main className={cn(MP_THEME, "flex min-h-screen items-center justify-center bg-background")} aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </main>
    );
  }
  const mine = load.state === "ready" ? load.mine : null;
  // "Who can apply to sell" (Admin → Marketplace → Who can see it); the database checks it again
  const applyOff = ready && !may.sell && mine?.status !== "approved" && mine?.status !== "suspended";
  const canApply = load.state === "ready" && !applyOff && (!mine || mine.status === "pending" || mine.status === "rejected");
  const approved = mine?.status === "approved" && load.state === "ready";
  const mustAccept = approved && mine?.agreement_version !== load.agreement.version;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const name = legalName.trim();
    const p = pan.trim().toUpperCase();
    if (name.length < 2 || name.length > 120) { setFormError("Write your full legal name, as on your PAN card."); return; }
    if (!PAN_RE.test(p)) { setFormError("The last 4 characters of a PAN look like 123A: three numbers and a letter."); return; }
    if (about.length > 1000) { setFormError("About your work: 1000 characters at most."); return; }
    if (!agreed) { setFormError("Read the seller agreement and tick the box to accept it."); return; }
    if (load.state !== "ready") return;
    setSending(true);
    try {
      await applyAsSeller({ legalName: name, panLast4: p, aboutWork: about, agreementVersion: load.agreement.version });
      toast({ title: "Application sent", description: "An admin will review it." });
      setAgreed(false);
      await refresh();
    } catch (err) {
      setFormError(marketErrorText(err));
    } finally {
      setSending(false);
    }
  };

  const tabCls = "h-10 flex-1 rounded-full text-sm data-[state=active]:bg-card data-[state=active]:shadow-none data-[state=active]:ring-1 data-[state=active]:ring-border";

  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title="Sell your photos" description="Apply to sell licences for your photos on 50mm Retina World." noindex />
      <div className={cn("mx-auto w-full px-4 pb-16 md:px-6", approved ? "max-w-5xl" : "max-w-2xl")}>
        <div className="py-2 md:py-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-9 px-2 text-muted-foreground">
            <Link to="/dashboard"><ArrowLeft /> Dashboard</Link>
          </Button>
        </div>
        <header className="flex flex-wrap items-end justify-between gap-3 pb-5 pt-1 md:pb-7">
          <div className="min-w-0">
            <h1 className="mp-display text-[2rem] md:text-5xl">Sell your photos</h1>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">
              {approved
                ? "Your photos for sale, your sales and offers from 50mm, in one place."
                : "Approved photographers sell licences for their photos. Buyers see a watermarked preview; the full photo is sent only after payment."}
            </p>
          </div>
          {approved && (
            <Button asChild variant="secondary" className="h-11 rounded-full px-5"><Link to="/marketplace">View the shop</Link></Button>
          )}
        </header>

        <div className="space-y-5">
          {load.state === "closed" && <Alert><AlertDescription>{page.words.closed}</AlertDescription></Alert>}
          {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
          {mine && !approved && <StatusPanel mine={mine} />}

          {approved && load.state === "ready" && (
            <>
              <MoneyStrip sales={salesError ? [] : sales} holdDays={load.settings.hold_days} />
              {mustAccept && <AcceptAgain a={load.agreement} onDone={refresh} />}
              <Tabs defaultValue="photos" className="w-full">
                <TabsList className="flex h-12 w-full rounded-full border border-border bg-muted p-1">
                  <TabsTrigger value="photos" className={tabCls}>Photos</TabsTrigger>
                  <TabsTrigger value="sales" className={tabCls}>Sales</TabsTrigger>
                  <TabsTrigger value="offers" className={tabCls}>Offers</TabsTrigger>
                </TabsList>
                <TabsContent value="photos" className="mt-5"><SellerPhotos settings={load.settings} limit={mine?.own_limit ?? undefined} canAdd={!mustAccept} /></TabsContent>
                <TabsContent value="sales" className="mt-5"><SellerSales sales={sales} error={salesError} holdDays={load.settings.hold_days} /></TabsContent>
                <TabsContent value="offers" className="mt-5"><SellerCoupons settings={load.settings} /></TabsContent>
              </Tabs>
            </>
          )}
          {mine?.status === "suspended" && <SellerSales sales={sales} error={salesError} holdDays={load.state === "ready" ? load.settings.hold_days : 0} />}

          {applyOff && load.state === "ready" && <Alert><AlertDescription>We are not taking new applications at the moment.</AlertDescription></Alert>}

          {canApply && load.state === "ready" && (
            <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
              <Step n={1} title="How the money works">
                <p className="text-sm text-muted-foreground">
                  You can sell in ₹, in $, or both, with a separate price for each. For each sale, the payment fee is taken first. 50mm Retina World keeps <strong className="text-foreground">{load.settings.commission_pct}%</strong> of the price shown to the buyer on ₹ sales and <strong className="text-foreground">{load.settings.commission_pct_usd}%</strong> on $ sales, and you get the rest in your 50mm Wallet ($ sales in dollars; ₹ sales changed to dollars at the Wallet rate on the day they become available).
                  It stays pending for {load.settings.hold_days} days (the refund window), then you can withdraw it.
                </p>
                <div className="rounded-xl bg-muted p-3 text-sm">
                  <p className="font-semibold">Example on a ₹100 sale</p>
                  <p className="mt-1 text-muted-foreground">
                    Razorpay fee about ₹2.36, 50mm ₹{load.settings.commission_pct}, you get about <strong className="text-foreground">₹{(100 - 2.36 - load.settings.commission_pct).toFixed(2)}</strong>.
                  </p>
                </div>
              </Step>

              <Step n={2} title="Your details">
                <div className="space-y-1.5">
                  <Label htmlFor="mp-name">Full legal name (as on your PAN card)</Label>
                  <Input id="mp-name" value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={120} autoComplete="name" className="h-11" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mp-pan">Last 4 characters of your PAN</Label>
                  <Input id="mp-pan" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 4))}
                    inputMode="text" maxLength={4} placeholder="123A" className="h-11 w-32 font-mono" autoComplete="off" />
                  <p className="text-xs text-muted-foreground">We never ask for your full PAN here. An admin checks your ID and bank details before approving.</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mp-about">About your photography (optional)</Label>
                  <Textarea id="mp-about" value={about} onChange={(e) => setAbout(e.target.value)} maxLength={1000} rows={4}
                    placeholder="What you shoot, where, and for how long." />
                </div>
              </Step>

              <Step n={3} title={`Seller agreement (version ${load.agreement.version})`}>
                <AgreementText a={load.agreement} agreed={agreed} onAgreed={setAgreed} />
              </Step>

              {formError && <Alert variant="destructive"><AlertDescription>{formError}</AlertDescription></Alert>}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button type="submit" disabled={sending} className="h-12 rounded-full px-8 text-base">
                  {sending && <Loader2 className="animate-spin" />} {mine ? "Send again" : "Apply to sell"}
                </Button>
                <Button asChild variant="ghost" className="h-12 rounded-full"><Link to="/dashboard">Not now</Link></Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
