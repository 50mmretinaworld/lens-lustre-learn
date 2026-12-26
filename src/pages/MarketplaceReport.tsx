/**
 * /marketplace/report — Photo Marketplace step 8 (SQL 20261224_8070): check a licence, report a copyright problem.
 *
 *   Check a licence   anyone: licence number + the photo's marketplace link → real and valid / refunded / not found
 *                     (mp_licence_check; never who bought it).
 *   Report            signed-in members (mp_report_submit, at most 5 a day): a marketplace photo used without a
 *                     licence, a photo on sale that is not the seller's, a licence used beyond its terms. The admin
 *                     answers in Admin → Marketplace → Theft & reports. ?photo=<id> fills the photo in.
 * The legal wording here must be reviewed by a lawyer before the marketplace goes live (Owner's outside list).
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { SignInLink } from "@/components/marketplace/SignIn";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { publicUrl } from "@/lib/publicUrl";
import { cn } from "@/lib/utils";
import {
  checkLicence, LICENCE_RE, myReports, photoIdFrom, REPORT_KIND_WORDS, REPORT_STATUS_WORDS, submitReport,
  type LicenceCheck, type MyReport, type ReportKind,
} from "@/lib/marketplace/theft";

type Check = { s: "idle" } | { s: "busy" } | { s: "found"; r: LicenceCheck } | { s: "none" } | { s: "error"; m: string };

function LicenceChecker({ photo }: { photo: string }) {
  const [no, setNo] = useState("");
  const [link, setLink] = useState(photo);
  const [res, setRes] = useState<Check>({ s: "idle" });
  const go = () => {
    const n = no.trim().toUpperCase();
    const id = photoIdFrom(link);
    if (!LICENCE_RE.test(n)) { setRes({ s: "error", m: "A licence number looks like 50MM-2026-000001." }); return; }
    if (!id) { setRes({ s: "error", m: "Paste the photo's marketplace link (it ends in a long code)." }); return; }
    setRes({ s: "busy" });
    checkLicence(n, id).then((r) => setRes(r ? { s: "found", r } : { s: "none" }), (e) => setRes({ s: "error", m: marketErrorText(e) }));
  };
  return (
    <Panel className="space-y-3 p-4" as="section">
      <h2 className="font-semibold">Check a licence</h2>
      <p className="text-sm text-muted-foreground">
        Someone shows you a 50mm Retina World licence? Enter its number and the photo's marketplace link to see whether it is real.
      </p>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="mp-check-no">Licence number</Label>
            <Input id="mp-check-no" value={no} onChange={(e) => setNo(e.target.value)} placeholder="50MM-2026-000001" className="font-mono" autoComplete="off" maxLength={30} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mp-check-photo">Photo link</Label>
            <Input id="mp-check-photo" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste the photo's marketplace link" autoComplete="off" maxLength={300} />
          </div>
        </div>
        <Button type="submit" variant="secondary" className="h-11 rounded-full px-6" disabled={res.s === "busy"}>{res.s === "busy" && <Loader2 className="animate-spin" />} Check</Button>
      </form>
      {res.s === "found" && (
        <Alert>
          {res.r.valid ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <XCircle className="h-4 w-4 text-destructive" />}
          <AlertDescription>
            <strong className="font-mono">{res.r.licence_no}</strong> is a real {res.r.licence === "standard" ? "Standard" : "Extended"} licence
            for “{res.r.photo_title}”, bought in {res.r.year}.{" "}
            {res.r.valid ? "It is valid." : "It is NOT valid any more: the purchase was refunded."}
          </AlertDescription>
        </Alert>
      )}
      {res.s === "none" && <Alert variant="destructive"><AlertDescription>No licence with that number exists for that photo.</AlertDescription></Alert>}
      {res.s === "error" && <Alert variant="destructive"><AlertDescription>{res.m}</AlertDescription></Alert>}
    </Panel>
  );
}

function ReportForm({ photo, onSent }: { photo: string; onSent: () => void }) {
  const [kind, setKind] = useState<ReportKind>("stolen_elsewhere");
  const [link, setLink] = useState(photo);
  const [licence, setLicence] = useState("");
  const [where, setWhere] = useState("");
  const [details, setDetails] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const send = async () => {
    setErr(null);
    const photoId = link.trim() ? photoIdFrom(link) : null;
    if (link.trim() && !photoId) { setErr("That is not a marketplace photo link."); return; }
    if (details.trim().length < 20) { setErr("Describe the problem in at least 20 characters."); return; }
    setBusy(true);
    try {
      await submitReport({
        kind, photoId, licenceNo: licence.trim() || null, where: where.trim() || null, details: details.trim(), email: email.trim() || null,
      });
      setSent(true);
      onSent();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (sent) {
    return <Alert><CheckCircle2 className="h-4 w-4 text-primary" /><AlertDescription>Thank you. Your report was received; we answer within 24 hours and close it within 15 days. You can follow it below.</AlertDescription></Alert>;
  }
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What is it about?</legend>
        <RadioGroup value={kind} onValueChange={(v) => setKind(v as ReportKind)}>
          {(Object.keys(REPORT_KIND_WORDS) as ReportKind[]).map((k) => (
            <div key={k} className="flex items-center gap-2">
              <RadioGroupItem value={k} id={`mp-rep-${k}`} />
              <Label htmlFor={`mp-rep-${k}`} className="font-normal">{REPORT_KIND_WORDS[k]}</Label>
            </div>
          ))}
        </RadioGroup>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="mp-rep-photo">Marketplace photo link</Label>
          <Input id="mp-rep-photo" value={link} onChange={(e) => setLink(e.target.value)} autoComplete="off" maxLength={300} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mp-rep-licence">Licence number (if any)</Label>
          <Input id="mp-rep-licence" value={licence} onChange={(e) => setLicence(e.target.value)} placeholder="50MM-2026-000001" className="font-mono" autoComplete="off" maxLength={30} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mp-rep-where">Where you saw it (web address)</Label>
        <Input id="mp-rep-where" value={where} onChange={(e) => setWhere(e.target.value)} placeholder="https://…" autoComplete="off" maxLength={500} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mp-rep-details">What happened</Label>
        <Textarea id="mp-rep-details" value={details} onChange={(e) => setDetails(e.target.value)} rows={5} maxLength={3000}
          placeholder="Tell us what you found, and — if the photo is yours — how you can show it (the original file, other shots from the same shoot)." />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mp-rep-email">E-mail for our answer (optional)</Label>
        <Input id="mp-rep-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={200} />
      </div>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <Button type="submit" className="h-11 rounded-full px-6" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Send report</Button>
    </form>
  );
}

export default function MarketplaceReport() {
  const [params] = useSearchParams();
  const photoParam = photoIdFrom(params.get("photo") ?? "") ?? "";
  const photo = photoParam ? publicUrl(`/marketplace/photo/${photoParam}`) : "";
  const { user } = useAuth();
  const [mine, setMine] = useState<MyReport[] | null>(null);
  const loadMine = useCallback(() => { if (user) myReports().then(setMine, () => setMine([])); }, [user]);
  useEffect(() => { loadMine(); }, [loadMine]);

  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title="Check a licence or report a problem — Photo Marketplace"
        description="Check whether a 50mm Retina World photo licence is real, or report a photo used without a licence." />
      <div className="mx-auto w-full max-w-3xl px-4 pb-16 md:px-6">
        <div className="py-2 md:py-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-9 px-2 text-muted-foreground">
            <Link to="/marketplace"><ArrowLeft /> Photo Marketplace</Link>
          </Button>
        </div>
        <header className="pb-5 pt-1 md:pb-7">
          <h1 className="mp-display text-[2rem] md:text-5xl">Licences and copyright</h1>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            Every photo in the marketplace is sold with a numbered licence. Copying one without a licence is against the law.
          </p>
        </header>
        <div className="space-y-5">
          <LicenceChecker photo={photo} />

          <Panel className="space-y-3 p-4" as="section">
            <h2 className="flex items-center gap-2 font-semibold"><ShieldAlert className="h-4 w-4 text-primary" aria-hidden />Report a problem</h2>
            <p className="text-sm text-muted-foreground">
              Photographers keep the copyright of their photos (Copyright Act, 1957, sections 51 and 63). Removing a watermark or
              the licence details from a file is also an offence (sections 65A and 65B). We look at every report, remove what
              breaks these rules and keep a record for legal action.
            </p>
            {user ? <ReportForm photo={photo} onSent={loadMine} /> : (
              <Button asChild className="h-11 rounded-full px-6"><SignInLink>Sign in to send a report</SignInLink></Button>
            )}
          </Panel>

          {user && mine && mine.length > 0 && (
            <Panel className="space-y-2 p-4" as="section">
              <h2 className="font-semibold">Your reports</h2>
              <ul className="divide-y divide-border text-sm">
                {mine.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>{REPORT_KIND_WORDS[r.kind]} · {new Date(r.created_at).toLocaleDateString("en-IN")}</span>
                    <Badge variant="secondary">{REPORT_STATUS_WORDS[r.status]}</Badge>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <p className="text-xs text-muted-foreground">
            Grievance Officer (Information Technology Rules, 2021): reports sent here reach the 50mm Retina World grievance
            officer. We acknowledge a report within 24 hours and resolve it within 15 days.
          </p>
        </div>
      </div>
    </main>
  );
}
