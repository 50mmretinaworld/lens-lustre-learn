/**
 * Page text & descriptions (plan v3.3 §5.2, §10.6 step 4). Every page with a small thumbnail, where its text
 * came from, its text and its description. "Needs check" shows pages whose text was read from the picture or
 * that have no text. Saving a page marks it checked; text the Admin changed is marked "Typed by Admin".
 */
import { memo, useCallback, useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Chip, Panel } from "@/components/ui/page-kit";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/core/use-toast";
import { mediaUrlFor } from "@/lib/media/postMediaRead";
import { listPages, setPageText } from "@/lib/magazine/api";
import { MAX_PAGE_DESCRIPTION, MAX_PAGE_TEXT, pageNeedsCheck, TEXT_SOURCE_LABEL, type TextSource } from "@/lib/magazine/describe";
import type { MagazinePage } from "@/lib/magazine/types";

const PageTextRow = memo(function PageTextRow({ page, onSaved }: { page: MagazinePage; onSaved: (p: MagazinePage) => void }) {
  const [text, setText] = useState(page.text);
  const [description, setDescription] = useState(page.description);
  const [stillCheck, setStillCheck] = useState(false);
  const [saving, setSaving] = useState(false);
  const textDirty = text !== page.text || description !== page.description;
  const dirty = textDirty || page.needs_check !== stillCheck;
  const thumb = mediaUrlFor(page.key_s);

  const save = async () => {
    setSaving(true);
    try {
      const source: TextSource = text !== page.text ? (text.trim() ? "admin" : "none") : page.text_source;
      const next = { text, text_source: source, description, needs_check: stillCheck };
      await setPageText(page.issue_id, page.version_id, page.page_no, next);
      onSaved({ ...page, ...next });
    } catch (e) {
      toast({ title: `Page ${page.page_no} was not saved`, description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-[4.5rem_1fr] gap-3 p-3 md:grid-cols-[4.5rem_1fr_1fr_auto]">
      <div className="space-y-1">
        {thumb ? <OptimizedImage src={thumb} alt={`Page ${page.page_no}`} className="w-16 rounded-md border border-border" /> : null}
        <div className="text-xs font-medium">Page {page.page_no}</div>
        <div className="text-xs text-muted-foreground">{TEXT_SOURCE_LABEL[page.text_source]}</div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`mag-text-${page.page_no}`} className="text-xs">Text</Label>
        <Textarea id={`mag-text-${page.page_no}`} rows={4} maxLength={MAX_PAGE_TEXT} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="space-y-1 md:col-start-auto col-start-2">
        <Label htmlFor={`mag-desc-${page.page_no}`} className="text-xs">Description (for photo pages)</Label>
        <Textarea id={`mag-desc-${page.page_no}`} rows={4} maxLength={MAX_PAGE_DESCRIPTION} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="col-start-2 flex flex-col items-start gap-2 md:col-start-auto">
        <div className="flex items-center gap-2">
          <Checkbox id={`mag-check-${page.page_no}`} checked={stillCheck} onCheckedChange={(v) => setStillCheck(v === true)} />
          <Label htmlFor={`mag-check-${page.page_no}`} className="text-xs">Still needs a check</Label>
        </div>
        <Button size="sm" variant={dirty ? "default" : "outline"} disabled={saving || !dirty} onClick={() => void save()}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />} {!textDirty && page.needs_check && !stillCheck ? "Mark checked" : "Save"}
        </Button>
      </div>
    </div>
  );
});

export default function PageTextEditor({
  issueId, versionId, label, onChanged,
}: { issueId: string; versionId: string; label: string; onChanged: () => void }) {
  const [pages, setPages] = useState<MagazinePage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyCheck, setOnlyCheck] = useState(false);

  const load = useCallback(async () => {
    try {
      setPages(await listPages(issueId, versionId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [issueId, versionId]);
  useEffect(() => { void load(); }, [load]);

  const onSaved = useCallback((p: MagazinePage) => {
    setPages((list) => (list ?? []).map((x) => (x.page_no === p.page_no ? p : x)));
    onChanged(); // the issue's "last changed" moved: keep the editor's copy current
  }, [onChanged]);

  const needing = (pages ?? []).filter(pageNeedsCheck);
  const shown = onlyCheck ? needing : pages ?? [];

  return (
    <Panel className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Page text & descriptions <span className="font-normal text-muted-foreground">· {label}</span></h3>
        <div className="flex items-center gap-2">
          <Chip on={!onlyCheck} onClick={() => setOnlyCheck(false)}>All pages ({pages?.length ?? 0})</Chip>
          <Chip on={onlyCheck} onClick={() => setOnlyCheck(true)}>Needs check ({needing.length})</Chip>
          <Button size="sm" variant="ghost" onClick={() => void load()}>Reload</Button>
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!pages && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading pages…</p>}
      {pages && pages.length === 0 && <p className="text-sm text-muted-foreground">No pages uploaded yet.</p>}
      {pages && needing.length > 0 && !onlyCheck && (
        <p className="text-sm text-foreground">{needing.length} pages need a check: their text was read from the picture, or they have only an automatic description.</p>
      )}
      {shown.length > 0 && (
        <Panel divided>
          {shown.map((p) => <PageTextRow key={`${p.version_id}-${p.page_no}`} page={p} onSaved={onSaved} />)}
        </Panel>
      )}
    </Panel>
  );
}
