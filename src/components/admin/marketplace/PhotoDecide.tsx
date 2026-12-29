/**
 * Admin → Marketplace → Photos: the decision about one photo. Approve (goes on sale), Turn down (reason shown to the
 * photographer, who may fix and resend), Remove (reason). admin_mp_photo_decide checks the admin role and every change again.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText } from "@/lib/marketplace/api";
import { adminDecidePhoto, type AdminPhotoRow, type PhotoDecision } from "@/lib/marketplace/photos";

const DECISION_WORD: Record<PhotoDecision, string> = { approve: "Approve", reject: "Turn down", remove: "Remove" };

/** Turn down many photos at once: the reason is asked first, as for one photo. A turned down photo cannot be put back here. */
export function BulkTurnDown({ count, onClose, onGo }: { count: number; onClose: () => void; onGo: (reason: string) => void }) {
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const go = () => { if (!note.trim()) { setErr("Write the reason. The photographers see it."); return; } onGo(note.trim()); };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Turn down {count === 1 ? "1 photo" : `${count.toLocaleString("en-IN")} photos`}</DialogTitle>
          <DialogDescription>The photographers see the reason and can fix the details and send the photos again. This cannot be undone here.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mp-bulk-note">Reason (shown to them)</Label>
          <Textarea id="mp-bulk-note" value={note} onChange={(e) => { setNote(e.target.value); setErr(null); }} maxLength={500} rows={3} />
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={go}>Turn down</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DecideDialog({ row, decision, onClose, onDone }: { row: AdminPhotoRow; decision: PhotoDecision; onClose: () => void; onDone: () => void }) {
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
        setErr(`${text} Check Copies and reports first. If you are sure it is the photographer's own work, press "Approve anyway".`);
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
