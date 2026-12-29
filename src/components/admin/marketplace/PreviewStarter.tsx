/**
 * Admin → System → Integrations: "Preview starter" (Owner 26 Dec 2026, SQL 20261226_8100). It was on Marketplace →
 * Prices and money until 29 Dec 2026 (checklist item 70: a technical key does not belong on the money page).
 * The database starts the GitHub job that makes the watermarked previews. It needs one GitHub key that may only create
 * deployments. The key is written here and kept in the database vault; no screen ever gets it back.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { adminPreviewStarter, adminSavePreviewKey, adminStartPreviews, marketErrorText, type PreviewStarter as Starter } from "@/lib/marketplace/api";

const when = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
const START_WORDS: Record<string, string> = {
  started: "Started. The previews are ready in about 3 minutes.",
  "started a moment ago": "It was started a moment ago. Wait a few minutes.",
  "no key": "Save the GitHub key first.",
};

export default function PreviewStarter() {
  const [s, setS] = useState<Starter | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => adminPreviewStarter().then(setS, (e) => setError(marketErrorText(e))), []);
  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(marketErrorText(e)); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    setS(await adminSavePreviewKey(key.trim()));
    setKey("");
    toast({ title: "Key saved" });
  });
  const start = () => run(async () => {
    const answer = await adminStartPreviews();
    toast({ title: START_WORDS[answer] ?? answer });
    await load();
  });

  return (
    <Panel className="space-y-3 p-4" as="section" aria-labelledby="mp-starter-h">
      <div className="flex items-center justify-between gap-2">
        <h2 id="mp-starter-h" className="font-semibold">Preview starter</h2>
        {s?.key_set && <Button size="sm" variant="outline" onClick={() => void start()} disabled={busy}><Play /> Start now</Button>}
      </div>
      <p className="text-sm text-muted-foreground">
        Every 5 minutes the site checks for new photos and starts the job that makes their watermarked previews. Once an hour it also starts the theft check.
      </p>
      {s && (
        <p className="text-sm" data-testid="preview-starter-status">
          {s.key_set
            ? `Key saved ${when(s.key_set_at)}. Last start ${when(s.last_wake_at)}. Photos waiting: ${s.waiting}.`
            : "No key saved yet, so previews can be hours late."}
        </p>
      )}
      {s?.last_error && (
        <Alert variant="destructive"><AlertDescription>The last start failed: {s.last_error}. {/answered 40[134]/.test(s.last_error) ? "Make a new GitHub key and save it here." : "The site tries again by itself."}</AlertDescription></Alert>
      )}
      <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Label htmlFor="mp-starter-key">GitHub key</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="mp-starter-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="github_pat_…" className="min-w-0 flex-1 font-mono" />
          <Button type="submit" disabled={busy || !key.trim()}>{busy && <Loader2 className="animate-spin" />} Save key</Button>
        </div>
        <p className="text-xs text-muted-foreground">Fine-grained key with one permission: Deployments, read and write. After saving, nobody can read it here.</p>
      </form>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    </Panel>
  );
}
