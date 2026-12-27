/**
 * "Report" in the ⋮ menu of a member (Owner 27 Dec 2026). Until now only a post, a comment or a chat could be
 * reported. The member who is reported is never told who did it.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { chipCls } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { useT } from "@/i18n/I18nContext";
import { cn } from "@/lib/utils";
import { deskCall } from "@/lib/admin/workDesk";

type Reason = "fake_account" | "stolen_photos" | "abuse" | "spam" | "other";

export default function ReportMemberDialog({ target, onClose }: { target: { id: string; name: string } | null; onClose: () => void }) {
  const t = useT();
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const reasons: { key: Reason; label: string }[] = [
    { key: "fake_account", label: t("report.member.fake", "Fake account") },
    { key: "stolen_photos", label: t("report.member.stolen", "Uses stolen photos") },
    { key: "abuse", label: t("report.member.abuse", "Abusive or harassing") },
    { key: "spam", label: t("report.member.spam", "Spam or fraud") },
    { key: "other", label: t("report.member.other", "Something else") },
  ];
  const close = () => { setReason(null); setNote(""); onClose(); };
  const send = async () => {
    if (!target || !reason || busy) return;
    setBusy(true);
    try {
      const r = await deskCall<string>("member_report", { _member: target.id, _reason: reason, _note: note.trim() || null });
      toast({ title: t("messages.report.sent", "Thank you"), description: r === "already" ? t("report.member.already", "You reported this member before. Our team has it.") : t("report.member.sentBody", "Our team will look at this account.") });
      close();
    } catch (e) {
      toast({ title: t("messages.report.failed", "Could not send the report"), description: e instanceof Error ? e.message : t("messages.report.tryAgain", "Please try again."), variant: "destructive" });
    } finally { setBusy(false); }
  };
  const title = t("report.member.title", "Report {name}").replace("{name}", target?.name ?? "");
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o && !busy) close(); }}>
      <DialogContent data-testid="report-member">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("report.member.body", "They will not know who reported them.")}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label={title} className="space-y-1.5">
          {reasons.map((r) => (
            <button key={r.key} type="button" role="radio" aria-checked={reason === r.key} onClick={() => setReason(r.key)} className={cn(chipCls(reason === r.key), "min-h-11 w-full rounded-xl px-3 text-left text-sm")}>
              {r.label}
            </button>
          ))}
        </div>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder={t("messages.report.note", "Add a note (optional)")} aria-label={t("messages.report.note", "Add a note (optional)")} />
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button variant="outline" onClick={close} disabled={busy}>{t("common.cancel", "Cancel")}</Button>
          <Button onClick={() => void send()} disabled={!reason || busy}>{busy && <Loader2 className="animate-spin" aria-hidden="true" />}{t("messages.report.send", "Send report")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
