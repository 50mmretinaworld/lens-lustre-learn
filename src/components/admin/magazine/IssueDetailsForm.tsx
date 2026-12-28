/**
 * The issue editor's text boxes (plan v3.3 §5.2): details, Trust Settings, "In this issue", SEO.
 * Controlled by IssueEditor; saving is done there (one Save for all boxes).
 */
import { ArrowDown, ArrowUp, Lock, Plus, X } from "lucide-react";
import TrustSettingsFields from "@/components/admin/TrustSettingsFields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { Textarea } from "@/components/ui/textarea";
import { slugify } from "@/lib/magazine/keys";
import { LIMITS, type IssueForm } from "@/lib/magazine/form";
import type { ContentsRow } from "@/lib/magazine/describe";

function Counted({ htmlFor, label, value, max, required }: { htmlFor: string; label: string; value: string; max: number; required?: boolean }) {
  const n = value.trim().length;
  return (
    <div className="flex items-baseline justify-between gap-2">
      <Label htmlFor={htmlFor}>{label}{required && <span className="text-destructive"> *</span>}</Label>
      <span className={`text-xs tabular-nums ${n > max ? "text-destructive" : "text-muted-foreground"}`}>{n} / {max}</span>
    </div>
  );
}

export default function IssueDetailsForm({
  form,
  onChange,
  slugLocked,
  slugTouched,
  onSlugTouched,
  pageCount,
}: {
  form: IssueForm;
  onChange: (f: IssueForm) => void;
  slugLocked: boolean;
  slugTouched: boolean;
  onSlugTouched: () => void;
  pageCount: number | null;
}) {
  const set = (patch: Partial<IssueForm>) => onChange({ ...form, ...patch });
  const setRow = (i: number, patch: Partial<ContentsRow>) =>
    set({ contents: form.contents.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const moveRow = (i: number, d: -1 | 1) => {
    const rows = [...form.contents];
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    set({ contents: rows });
  };

  return (
    <div className="space-y-4">
      <Panel className="space-y-4 p-4">
        <h3 className="text-sm font-medium">Details</h3>
        <div className="space-y-1.5">
          <Counted htmlFor="mag-title" label="Title" value={form.title} max={LIMITS.title} required />
          <Input id="mag-title" value={form.title} onChange={(e) => {
            const title = e.target.value;
            set({ title, ...(!slugLocked && !slugTouched ? { slug: slugify(title) } : {}) });
          }} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="mag-number">Issue number</Label>
            <Input id="mag-number" inputMode="numeric" value={form.issueNumber} onChange={(e) => set({ issueNumber: e.target.value })} placeholder="3" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Counted htmlFor="mag-label" label="Issue name" value={form.issueLabel} max={LIMITS.label} />
            <Input id="mag-label" value={form.issueLabel} onChange={(e) => set({ issueLabel: e.target.value })} placeholder="Monsoon 2026" />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mag-slug">Web address</Label>
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-sm text-muted-foreground">/magazine/</span>
            <Input id="mag-slug" value={form.slug} disabled={slugLocked}
              onChange={(e) => { onSlugTouched(); set({ slug: e.target.value.toLowerCase() }); }} />
            {slugLocked && <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Locked" />}
          </div>
          <p className="text-xs text-muted-foreground">
            {slugLocked ? "Locked: this issue has been published, so its address stays the same for links already shared." : "Small letters, numbers and hyphens. It is locked after the first Publish."}
          </p>
        </div>
        <div className="space-y-1.5">
          <Counted htmlFor="mag-subtitle" label="Subtitle" value={form.subtitle} max={LIMITS.subtitle} />
          <Input id="mag-subtitle" value={form.subtitle} onChange={(e) => set({ subtitle: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Counted htmlFor="mag-description" label="Description" value={form.description} max={LIMITS.description} required />
          <Textarea id="mag-description" rows={5} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </div>
      </Panel>

      <TrustSettingsFields
        title="Magazine Trust Settings"
        idPrefix="mag-trust"
        value={{ readers: form.readers, rating: form.rating, ratingCount: form.ratingCount }}
        onChange={(t) => set({ readers: t.readers, rating: t.rating, ratingCount: t.ratingCount })}
      />

      <Panel className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">In this issue</h3>
          <Button size="sm" variant="outline" disabled={form.contents.length >= 200}
            onClick={() => set({ contents: [...form.contents, { page: (form.contents.at(-1)?.page ?? 0) + 1, title: "" }] })}>
            <Plus /> Add row
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Page = book page (1 = the first uploaded page){pageCount ? `; this issue has ${pageCount} pages` : ""}. The photographer is used for the automatic description of photo pages.
        </p>
        {form.contents.length === 0 && <p className="text-sm text-muted-foreground">No rows yet.</p>}
        {form.contents.map((r, i) => (
          <div key={i} className="grid grid-cols-[5rem_1fr_1fr_auto] items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor={`mag-row-page-${i}`} className="text-xs">Page</Label>
              <Input id={`mag-row-page-${i}`} type="number" min={1} max={pageCount ?? undefined} value={Number.isFinite(r.page) ? r.page : ""}
                onChange={(e) => setRow(i, { page: parseInt(e.target.value, 10) })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`mag-row-title-${i}`} className="text-xs">Story title</Label>
              <Input id={`mag-row-title-${i}`} value={r.title} maxLength={200} onChange={(e) => setRow(i, { title: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`mag-row-ph-${i}`} className="text-xs">Photographer</Label>
              <Input id={`mag-row-ph-${i}`} value={r.photographer ?? ""} maxLength={120} onChange={(e) => setRow(i, { photographer: e.target.value })} />
            </div>
            <div className="flex gap-1">
              <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => moveRow(i, -1)}><ArrowUp /></Button>
              <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === form.contents.length - 1} onClick={() => moveRow(i, 1)}><ArrowDown /></Button>
              <Button size="icon" variant="ghost" aria-label="Remove row" onClick={() => set({ contents: form.contents.filter((_, j) => j !== i) })}><X /></Button>
            </div>
          </div>
        ))}
      </Panel>

      <Panel className="space-y-4 p-4">
        <h3 className="text-sm font-medium">Search engines (SEO)</h3>
        <div className="space-y-1.5">
          <Counted htmlFor="mag-seo-title" label="SEO title" value={form.seoTitle} max={LIMITS.seoTitle} />
          <Input id="mag-seo-title" value={form.seoTitle} onChange={(e) => set({ seoTitle: e.target.value })} placeholder={form.title} />
        </div>
        <div className="space-y-1.5">
          <Counted htmlFor="mag-seo-desc" label="SEO description" value={form.seoDescription} max={LIMITS.seoDescription} />
          <Textarea id="mag-seo-desc" rows={3} value={form.seoDescription} onChange={(e) => set({ seoDescription: e.target.value })} />
        </div>
      </Panel>
    </div>
  );
}
