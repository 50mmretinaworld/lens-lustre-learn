/**
 * Admin → Marketplace → Photos (Photo Marketplace step 2, 20261224_8010).
 * Every uploaded photo with its watermarked preview: Approve (goes on sale), Turn down (reason shown to the
 * photographer, who may fix and resend), Remove (reason). The same file already listed by someone else is flagged.
 * admin_mp_photo_decide checks the admin role and every status change again.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ImageOff, Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import OptimizedImage from "@/components/OptimizedImage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Chip, Panel } from "@/components/ui/page-kit";
import { Textarea } from "@/components/ui/textarea";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { memberPath } from "@/lib/urlHelpers";
import { marketErrorText } from "@/lib/marketplace/api";
import { currenciesOf, formatPrice, licencePrice } from "@/lib/marketplace/money";
import {
  FAIL_WORDS, STATUS_WORDS, adminDecidePhoto, adminPhotos, photoDecisionsFor, previewUrl,
  type AdminPhotoRow, type PhotoDecision, type PhotoStatus,
} from "@/lib/marketplace/photos";

const DECISION_WORD: Record<PhotoDecision, string> = { approve: "Approve", reject: "Turn down", remove: "Remove" };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

function DecideDialog({ row, decision, onClose, onDone }: { row: AdminPhotoRow; decision: PhotoDecision; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Hardening 25 Dec: approving a photo that is an exact copy of another listing or has an open theft flag is
  // refused by the server (MP-ADMIN-013) until the admin confirms here that they checked it.
  const [askOverride, setAskOverride] = useState(false);
  const needsReason = decision !== "approve";
  const go = async () => {
    if (needsReason && !note.trim()) { setErr("Write the reason. The photographer sees it."); return; }
    setBusy(true);
    try {
      await adminDecidePhoto(row.id, decision, note, askOverride);
      toast({ title: decision === "approve" ? "Photo is on sale" : decision === "reject" ? "Photo turned down" : "Photo removed" });
      onDone();
    } catch (e) {
      const text = marketErrorText(e);
      const raw = e instanceof Error ? e.message : String(e);
      if (decision === "approve" && /MP-ADMIN-013/.test(raw + text)) {
        setAskOverride(true);
        setErr(`${text} Check the Theft & reports tab first. If you are sure it is the photographer's own work, press "Approve anyway".`);
      } else {
        setErr(text);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{DECISION_WORD[decision]} “{row.title}”</DialogTitle>
          <DialogDescription>
            {decision === "approve" ? "The photo goes on sale with these prices." : decision === "reject"
              ? "The photographer sees the reason and can fix the details and send it again."
              : "The photo stops being for sale and its preview is deleted. Buyers who bought it can no longer download it (a takedown is for photos that break someone's rights). Their payouts stay on hold."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mp-photo-note">{needsReason ? "Reason (shown to them)" : "Note (optional, shown to them)"}</Label>
          <Textarea id="mp-photo-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={decision === "approve" ? "default" : "destructive"} onClick={() => void go()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} {askOverride ? "Approve anyway" : DECISION_WORD[decision]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function PhotoReviewTab() {
  const [filter, setFilter] = useState<PhotoStatus | null>("review");
  const [rows, setRows] = useState<AdminPhotoRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [acting, setActing] = useState<{ row: AdminPhotoRow; decision: PhotoDecision } | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    try { setRows(await adminPhotos(filter)); setErr(null); } catch (e) { setErr(marketErrorText(e)); setRows([]); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  const filters: Array<[PhotoStatus | null, string]> = [
    ["review", "Waiting for review"], ["live", "On sale"], ["rejected", "Turned down"], ["queued", "Waiting for preview"],
    ["failed", "Could not use"], ["removed", "Removed"], [null, "All"],
  ];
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
        <Panel className="p-6 text-center text-sm text-muted-foreground">No photos here.</Panel>
      ) : (
        <Panel divided>
          {rows.map((r) => {
            const src = previewUrl(r.preview_key);
            return (
              <div key={r.id} className="flex flex-col gap-4 p-4 md:flex-row">
                <a href={src ?? undefined} target="_blank" rel="noreferrer"
                  className="flex aspect-[4/3] w-full shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted md:w-64">
                  {src ? <OptimizedImage src={src} alt={r.title} className="h-full w-full object-contain" />
                    : <ImageOff className="h-6 w-6 text-muted-foreground" aria-label="No preview" />}
                </a>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{r.title}</p>
                    <Badge variant={r.status === "live" ? "default" : r.status === "review" ? "secondary" : r.status === "rejected" || r.status === "failed" ? "destructive" : "outline"}>
                      {STATUS_WORDS[r.status]}
                    </Badge>
                  </div>
                  <p className="text-sm">
                    By <MemberName userId={r.seller_id} name={r.seller_name ?? "—"} className="font-medium" />
                    {memberPath(r.seller_handle) && (
                      <> · <a href={memberPath(r.seller_handle) ?? undefined} target="_blank" rel="noreferrer" className="text-muted-foreground hover:underline">@{r.seller_handle}</a></>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {currenciesOf(r).map((cur, i) => (
                      <span key={cur}>{i > 0 && <br />}<span className="whitespace-nowrap">Standard {formatPrice(licencePrice(r, cur, "standard")!, cur)}</span> · <span className="whitespace-nowrap">Extended {formatPrice(licencePrice(r, cur, "extended")!, cur)}</span></span>
                    ))}
                    {r.width && r.height ? ` · ${r.width} × ${r.height} px` : ""} · {(r.original_bytes / 1048576).toFixed(1)} MB · uploaded {day(r.created_at)}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Model release: {r.model_release ? "yes" : "no"} · Property release: {r.property_release ? "yes" : "no"}
                  </p>
                  {r.tags.length > 0 && <p className="text-sm text-muted-foreground">Tags: {r.tags.join(", ")}</p>}
                  {r.description && <p className="whitespace-pre-line text-sm">{r.description}</p>}
                  {r.dup_of && (
                    <p className="flex items-center gap-1.5 text-sm text-destructive">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> The exact same file is already listed as another photo. Check who really took it before approving.
                    </p>
                  )}
                  {r.status === "failed" && <p className="text-sm text-muted-foreground">{FAIL_WORDS[r.fail_code ?? ""] ?? r.fail_code}</p>}
                  {r.review_note && <p className="text-sm text-muted-foreground">Note: {r.review_note}</p>}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {photoDecisionsFor(r.status).map((d) => (
                      <Button key={d} size="sm" variant={d === "approve" ? "default" : "outline"} onClick={() => setActing({ row: r, decision: d })}>
                        {DECISION_WORD[d]}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </Panel>
      )}
      {acting && (
        <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />
      )}
    </div>
  );
}
