/**
 * Admin → Marketplace → Theft & reports (Photo Marketplace step 8, 20261224_8070).
 *
 * MATCHES: the theft scan (preview job, once an hour) compares every member photo with the photos on sale; a close
 * one is listed here side by side. The admin opens the post / profile, handles the content with the normal
 * moderation tools, and records the decision here (Confirmed / Not a copy, note required, kept in the activity log).
 * REPORTS: copyright and takedown reports from /marketplace/report. Each needs a decision with a note.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, ImageOff, Loader2, RefreshCw } from "lucide-react";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Chip, Panel } from "@/components/ui/page-kit";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText } from "@/lib/marketplace/api";
import { previewUrl } from "@/lib/marketplace/photos";
import { photoShopPath } from "@/lib/marketplace/shop";
import {
  adminReports, adminTheftFlags, decideReport, decideTheft, FLAG_KIND_WORDS, foundPath, likeness, REPORT_KIND_WORDS,
  REPORT_STATUS_WORDS, type AdminReport, type FlagStatus, type ReportStatus, type TheftFlag,
} from "@/lib/marketplace/theft";

const stamp = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

type Decision = { title: string; options: Array<{ value: string; label: string; danger?: boolean }>; save: (value: string, note: string) => Promise<void> };

function DecideDialog({ d, onClose, onDone }: { d: Decision; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const go = async (value: string) => {
    if (note.trim().length < 3) { setErr("Write a short note (what you saw and did)."); return; }
    setBusy(value);
    try {
      await d.save(value, note.trim());
      toast({ title: "Decision saved" });
      onDone();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{d.title}</DialogTitle>
          <DialogDescription>The note is kept in the marketplace activity log with your name.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mp-theft-note">Note</Label>
          <Textarea id="mp-theft-note" value={note} onChange={(e) => { setNote(e.target.value); setErr(null); }} maxLength={500} rows={3} />
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        <DialogFooter className="flex-wrap gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy !== null}>Cancel</Button>
          {d.options.map((o) => (
            <Button key={o.value} variant={o.danger ? "destructive" : "outline"} onClick={() => void go(o.value)} disabled={busy !== null}>
              {busy === o.value && <Loader2 className="animate-spin" />} {o.label}
            </Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Thumb({ src, alt }: { src: string | null; alt: string }) {
  return (
    <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
      {src ? <OptimizedImage src={src} alt={alt} className="h-full w-full object-contain" loading="lazy" /> : <ImageOff className="h-5 w-5 text-muted-foreground" aria-hidden />}
    </div>
  );
}

const FLAG_FILTERS: Array<{ key: FlagStatus | null; label: string }> = [
  { key: "open", label: "To check" }, { key: "confirmed", label: "Confirmed" }, { key: "dismissed", label: "Not a copy" }, { key: null, label: "All" },
];
const REPORT_FILTERS: Array<{ key: ReportStatus | null; label: string }> = [
  { key: "new", label: "New" }, { key: "in_review", label: "Being looked at" }, { key: "actioned", label: "Action taken" },
  { key: "rejected", label: "Closed" }, { key: null, label: "All" },
];

function Matches({ onDecide }: { onDecide: (d: Decision, reload: () => void) => void }) {
  const [filter, setFilter] = useState<FlagStatus | null>("open");
  const [rows, setRows] = useState<TheftFlag[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setRows(null); setError(null);
    try { setRows(await adminTheftFlags(filter)); } catch (e) { setError(marketErrorText(e)); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="space-y-3" aria-labelledby="mp-theft-matches">
      <h3 id="mp-theft-matches" className="font-semibold">Look-alike photos found on 50mm</h3>
      <p className="text-sm text-muted-foreground">
        Once an hour the site compares member photos, new and old, with the photos on sale. The seller's own uploads are never listed.
        Open the photo, remove it with the normal tools if it is a copy, then record what you decided.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {FLAG_FILTERS.map((f) => <Chip key={f.label} on={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</Chip>)}
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh matches"><RefreshCw /></Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">Nothing here.</p>}
      {rows?.map((f) => {
        const where = foundPath(f);
        return (
          <Panel key={f.id} className="flex flex-wrap items-start gap-3 p-3 text-sm">
            <div className="flex gap-2">
              <Thumb src={previewUrl(f.preview_key)} alt={`On sale: ${f.photo_title}`} />
              <Thumb src={f.found_url} alt="The photo found on 50mm" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium">
                <Link to={photoShopPath(f.photo_id)} className="hover:underline">{f.photo_title}</Link>
                <span className="font-normal text-muted-foreground"> · on sale by </span>
                <MemberName userId={f.seller_id} name={f.seller_name ?? "—"} />
              </p>
              <p className="text-muted-foreground">
                Found in {FLAG_KIND_WORDS[f.kind]} by{" "}
                {f.uploader ? <MemberName userId={f.uploader} name={f.uploader_name ?? "—"} /> : "a deleted account"} · {stamp(f.created_at)}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{likeness(f.distance)} ({f.distance} of 64)</Badge>
                {f.licensed && <Badge variant="outline">Uploader bought a licence for this photo</Badge>}
                {f.status !== "open" && <Badge variant={f.status === "confirmed" ? "destructive" : "outline"}>{f.status === "confirmed" ? "Confirmed copy" : "Not a copy"}</Badge>}
              </div>
              {f.note && <p className="text-xs">Note: {f.note}</p>}
            </div>
            <div className="flex flex-col gap-2">
              {where && <Button asChild size="sm" variant="outline"><Link to={where}><ExternalLink /> Open</Link></Button>}
              {f.status === "open" && (
                <Button size="sm" onClick={() => onDecide({
                  title: `Decide: ${f.photo_title}`,
                  options: [{ value: "dismissed", label: "Not a copy" }, { value: "confirmed", label: "Confirmed copy", danger: true }],
                  save: (v, n) => decideTheft(f.id, v as "dismissed" | "confirmed", n),
                }, () => void load())}>Decide</Button>
              )}
            </div>
          </Panel>
        );
      })}
    </section>
  );
}

function Reports({ onDecide }: { onDecide: (d: Decision, reload: () => void) => void }) {
  const [filter, setFilter] = useState<ReportStatus | null>("new");
  const [rows, setRows] = useState<AdminReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setRows(null); setError(null);
    try { setRows(await adminReports(filter)); } catch (e) { setError(marketErrorText(e)); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="space-y-3" aria-labelledby="mp-theft-reports">
      <h3 id="mp-theft-reports" className="font-semibold">Copyright and takedown reports</h3>
      <p className="text-sm text-muted-foreground">
        From the report page (/marketplace/report). Acknowledge within 24 hours and close within 15 days (IT Rules 2021).
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {REPORT_FILTERS.map((f) => <Chip key={f.label} on={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</Chip>)}
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh reports"><RefreshCw /></Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">Nothing here.</p>}
      {rows?.map((r) => (
        <Panel key={r.id} className="space-y-1.5 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{REPORT_KIND_WORDS[r.kind]}</p>
            <Badge variant={r.status === "actioned" ? "destructive" : "secondary"}>{REPORT_STATUS_WORDS[r.status]}</Badge>
          </div>
          <p className="text-muted-foreground">
            From <MemberName userId={r.reporter} name={r.reporter_name ?? "—"} /> · {stamp(r.created_at)}
            {r.contact_email && <> · {r.contact_email}</>}
          </p>
          {r.photo_id && <p>Photo: <Link to={photoShopPath(r.photo_id)} className="text-primary underline">{r.photo_title ?? "removed photo"}</Link></p>}
          {r.licence_no && <p>Licence: <span className="font-mono">{r.licence_no}</span></p>}
          {r.where_url && <p className="break-all">Seen at: <a href={r.where_url} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">{r.where_url}</a></p>}
          <p className="whitespace-pre-line rounded-md bg-muted p-2">{r.details}</p>
          {r.admin_note && <p className="text-xs">Admin note: {r.admin_note}</p>}
          {r.status !== "actioned" && r.status !== "rejected" && (
            <Button size="sm" onClick={() => onDecide({
              title: "Decide this report",
              options: [
                ...(r.status === "new" ? [{ value: "in_review", label: "Looking at it" }] : []),
                { value: "rejected", label: "Close, no action" },
                { value: "actioned", label: "Action taken", danger: true },
              ],
              save: (v, n) => decideReport(r.id, v as "in_review" | "actioned" | "rejected", n),
            }, () => void load())}>Decide</Button>
          )}
        </Panel>
      ))}
    </section>
  );
}

export default function TheftTab() {
  const [open, setOpen] = useState<{ d: Decision; reload: () => void } | null>(null);
  const onDecide = (d: Decision, reload: () => void) => setOpen({ d, reload });
  return (
    <div className="space-y-8">
      <Matches onDecide={onDecide} />
      <Reports onDecide={onDecide} />
      {open && <DecideDialog d={open.d} onClose={() => setOpen(null)} onDone={() => { open.reload(); setOpen(null); }} />}
    </div>
  );
}
