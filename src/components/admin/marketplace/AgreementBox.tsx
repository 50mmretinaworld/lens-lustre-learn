/**
 * Admin → Marketplace → Licences: the photographers' seller agreement (Owner 28 Dec; SQL 20261228_8200).
 * Saving a changed text makes the next version, and every approved photographer accepts it again before adding a new
 * photo. Older versions stay readable: they are what people accepted. Saved at once, not with Publish.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { adminAgreements, adminSaveAgreement, marketErrorText, type Agreement } from "@/lib/marketplace/api";
import { Box, Btn, Hint, IconBtn, moved, SwitchInput, UpDown } from "./fields";

const MAX_POINTS = 40;
const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const clean = (l: string[]) => l.map((t) => t.trim()).filter(Boolean);

export default function AgreementBox() {
  const draftId = useId();
  const [now, setNow] = useState<Agreement | null>(null);
  const [older, setOlder] = useState<Agreement[]>([]);
  const [points, setPoints] = useState<string[]>([]);
  const [draft, setDraft] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const read = useCallback(async () => {
    const all = await adminAgreements();
    setNow(all.current); setOlder(all.older);
    setPoints(all.current.points); setDraft(all.current.is_draft);
  }, []);
  useEffect(() => { read().catch((e) => setErr(marketErrorText(e))); }, [read]);

  if (!now) {
    return (
      <Box title="Seller agreement">
        {err ? <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert> : <Loader2 className="animate-spin" aria-label="Loading" />}
      </Box>
    );
  }

  const textChanged = JSON.stringify(clean(points)) !== JSON.stringify(now.points);
  const changed = textChanged || draft !== now.is_draft;
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const version = await adminSaveAgreement(points, draft, now.version);
      await read();
      toast({ title: "Seller agreement saved", description: textChanged ? `Version ${version} is the current one now.` : undefined });
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false); setAsking(false);
    }
  };
  const start = () => {
    if (!clean(points).length) { setErr("Keep at least one point."); return; }
    setErr(null);
    if (textChanged) setAsking(true); else void save();
  };

  return (
    <Box title="Seller agreement">
      <Hint>Every photographer reads and accepts this on Sell your photos. Current version: {now.version}, from {day(now.created_at)}. A changed text gets the next version by itself.</Hint>
      <ul className="rows">
        {points.map((t, i) => (
          <li key={i} className="flex-wrap justify-end">
            <div className="gr !basis-full"><textarea className="[field-sizing:content]" aria-label={`Point ${i + 1}`} rows={3} maxLength={1000} value={t} onChange={(e) => setPoints(points.map((x, j) => (j === i ? e.target.value : x)))} /></div>
            <UpDown i={i} n={points.length} name={`point ${i + 1}`} onMove={(to) => setPoints(moved(points, i, to))} />
            <IconBtn label={`Remove point ${i + 1}`} disabled={points.length === 1} onClick={() => setPoints(points.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></IconBtn>
          </li>
        ))}
      </ul>
      <Btn disabled={points.length >= MAX_POINTS} onClick={() => setPoints([...points, ""])}><Plus size={18} aria-hidden />Add a point</Btn>
      <div className="sw">
        <div><label htmlFor={draftId}>Show the line "Draft: a lawyer checks this text"</label><small>Switch it off after the lawyer has checked the text.</small></div>
        <SwitchInput id={draftId} checked={draft} onChange={(e) => setDraft(e.target.checked)} />
      </div>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <Btn tone="go" disabled={busy || !changed} onClick={start}>{busy && <Loader2 className="animate-spin" size={18} aria-hidden />}Save the agreement</Btn>
        <Btn disabled={busy || !changed} onClick={() => { setPoints(now.points); setDraft(now.is_draft); setErr(null); }}>Undo changes</Btn>
        <small>This box saves at once, not with Publish.</small>
      </div>
      {older.length > 0 && (
        <div className="space-y-2">
          <span className="lb">Older versions</span>
          {older.map((a) => (
            <details key={a.version}>
              <summary className="cursor-pointer">{a.version}, from {day(a.created_at)}</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-6">{a.points.map((t, i) => <li key={i}>{t}</li>)}</ol>
            </details>
          ))}
        </div>
      )}
      <ConfirmDialog open={asking} onOpenChange={setAsking} variant="default" loading={busy} onConfirm={() => void save()}
        title="Save the new agreement?"
        description="Every photographer must accept the new text before adding a new photo. Their photos already on sale stay on sale."
        confirmLabel="Save the agreement" />
    </Box>
  );
}
