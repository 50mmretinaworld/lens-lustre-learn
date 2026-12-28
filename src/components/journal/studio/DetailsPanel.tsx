/** The right side of the writing page: web address, tags, gallery, how it looks in Google and when shared, and checks. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, CircleHelp, GripVertical, ImagePlus, Loader2, TriangleAlert, X } from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import { SITE_DISPLAY_HOST, SITE_HOST } from "@/lib/env";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { chipCls } from "@/components/ui/page-kit";
import { cn } from "@/lib/utils";
import { uploadArticlePhoto } from "@/lib/articlePhotos";
import { articleHeadings, type Check as ArticleCheck } from "@/components/journal/studio/checks";
import { articleLinks, checkLinks, type LinkResult } from "@/components/journal/studio/linkCheck";
import { type ArticleFields, type ArticleStatus } from "@/components/journal/studio/useArticleDraft";

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {aside && <span className="text-xs text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** Tags already used in the Journal, most used first, so the same subject keeps one spelling. */
function useKnownTags(): string[] {
  const [tags, setTags] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void supabase.from("journal_articles").select("tags").limit(200).then(({ data }) => {
      if (!live || !data) return;
      const n = new Map<string, number>();
      for (const r of data) for (const t of r.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1);
      setTags([...n].sort((a, b) => b[1] - a[1]).map(([t]) => t));
    });
    return () => { live = false; };
  }, []);
  return tags;
}

function TagBox({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [text, setText] = useState("");
  const known = useKnownTags();
  const has = (t: string) => tags.some((x) => x.toLowerCase() === t.toLowerCase());
  const add = (raw: string) => {
    const fresh = raw.split(",").map((t) => t.trim().replace(/^#/, "").slice(0, 40)).filter((t, i, a) => t && !has(t) && a.indexOf(t) === i);
    if (fresh.length) onChange([...tags, ...fresh]);
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "Enter" || e.key === ",") && text.trim()) { e.preventDefault(); add(text); }
    if (e.key === "Backspace" && !text && tags.length) onChange(tags.slice(0, -1));
  };
  const q = text.trim().toLowerCase();
  const offer = known.filter((t) => !has(t) && (!q || t.toLowerCase().includes(q))).slice(0, 6);
  return (
    <div className="space-y-2">
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring">
        {tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-md bg-primary/10 py-1 pl-2 pr-1 text-xs font-medium text-primary">
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))} className="rounded p-0.5 hover:bg-primary/15"><X className="h-3 w-3" /></button>
          </span>
        ))}
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onBlur={() => text.trim() && add(text)} aria-label="Add a tag"
          placeholder={tags.length ? "Add another" : "Wildlife, Tutorial"} className="h-7 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground/70" />
      </div>
      {offer.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {offer.map((t) => <button key={t} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(t)} className={chipCls(false)}>{t}</button>)}
        </div>
      )}
    </div>
  );
}

function GalleryBox({ photos, onChange }: { photos: string[]; onChange: (next: (old: string[]) => string[]) => void }) {
  const [busy, setBusy] = useState(0);
  const [from, setFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [files, setFiles] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const add = async (files: File[]) => {
    setBusy(files.length);
    for (const f of files) {
      const url = await uploadArticlePhoto(f, "gallery");
      if (url) onChange((old) => [...old, url]);
      setBusy((n) => n - 1);
    }
  };
  const drop = (to: number) => {
    if (from !== null && from !== to) onChange((old) => { const next = [...old]; const [moved] = next.splice(from, 1); next.splice(to, 0, moved); return next; });
    setFrom(null);
    setOver(null);
  };
  return (
    <div className={cn("grid grid-cols-3 gap-2 rounded-lg", files && "ring-2 ring-primary ring-offset-4 ring-offset-card")}
      onDragOver={(e) => { e.preventDefault(); setFiles(e.dataTransfer.types.includes("Files")); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFiles(false); }}
      onDrop={(e) => { e.preventDefault(); setFiles(false); if (e.dataTransfer.files.length) void add([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"))); }}>
      {photos.map((url, i) => (
        <div key={`${url}-${i}`} draggable onDragStart={() => setFrom(i)} onDragEnd={() => { setFrom(null); setOver(null); }} onDragEnter={() => setOver(i)} onDrop={(e) => { if (from !== null) { e.preventDefault(); e.stopPropagation(); drop(i); } }}
          className={cn("group relative aspect-square cursor-grab overflow-hidden rounded-lg bg-muted active:cursor-grabbing", from === i && "opacity-40", over === i && from !== null && from !== i && "ring-2 ring-primary")}>
          <ArticleImg src={url} alt={`Gallery ${i + 1}`} loading="lazy" draggable={false} className="h-full w-full object-cover" />
          <GripVertical className="absolute bottom-1 left-1 h-4 w-4 text-white opacity-0 drop-shadow group-hover:opacity-100" />
          <button type="button" aria-label={`Remove gallery photo ${i + 1}`} onClick={() => onChange((old) => old.filter((_, k) => k !== i))} className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground shadow"><X className="h-3 w-3" /></button>
        </div>
      ))}
      <button type="button" onClick={() => file.current?.click()} disabled={busy > 0} className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary">
        {busy > 0 ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
        {busy > 0 ? `${busy} left` : files ? "Drop here" : "Add photos"}
      </button>
      <input ref={file} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) void add(f); }} />
    </div>
  );
}

export function CheckList({ checks }: { checks: ArticleCheck[] }) {
  return (
    <ul className="space-y-3">
      {checks.map((c) => (
        <li key={c.id} className="flex items-start gap-3">
          <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full", c.ok ? "bg-primary text-primary-foreground" : "border-2 border-border")}>
            {c.ok && <Check className="h-3 w-3" strokeWidth={3} />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm text-foreground">{c.label}{c.must && !c.ok && <span className="ml-1.5 text-xs font-medium text-destructive">Needed</span>}</span>
            {!c.ok && <span className="block text-xs text-muted-foreground">{c.help}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Every link in the article, and whether the page behind it still answers. */
function LinkBox({ body }: { body: string }) {
  const links = useMemo(() => articleLinks(body), [body]);
  const [results, setResults] = useState<LinkResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setResults(null), [links]);
  const run = async () => { setBusy(true); setResults(await checkLinks(body)); setBusy(false); };
  if (!links.length) return <p className="text-sm text-muted-foreground">No links in this article.</p>;
  const bad = results?.filter((r) => r.state === "broken").length ?? 0;
  return (
    <div className="space-y-3">
      <Button type="button" variant="outline" size="sm" className="h-9" disabled={busy} onClick={() => void run()}>{busy && <Loader2 className="animate-spin" />} {busy ? "Checking" : `Check ${links.length === 1 ? "1 link" : `${links.length} links`}`}</Button>
      {results && (
        <>
          <p className={cn("text-sm", bad ? "text-destructive" : "text-foreground")} role="status">{bad ? `${bad === 1 ? "1 link does" : `${bad} links do`} not work` : "No broken links found"}</p>
          <ul className="space-y-2.5">
            {results.map((r) => (
              <li key={r.url} className="flex items-start gap-2.5">
                {r.state === "ok" ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-label="Works" /> : r.state === "broken" ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-label="Broken" /> : <CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="Could not check" />}
                <span className="min-w-0"><span className="block truncate text-sm text-foreground">{r.text}</span><a href={r.url} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-muted-foreground hover:underline">{r.url}</a>{r.state === "unknown" && <span className="block text-xs text-muted-foreground">Could not check; open it to see.</span>}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}


export default function DetailsPanel({ fields, address, change, changeGallery, status, checks, onHeading }: {
  fields: ArticleFields;
  address: string;
  change: (p: Partial<ArticleFields>) => void;
  changeGallery: (next: (old: string[]) => string[]) => void;
  status: ArticleStatus;
  checks: ArticleCheck[];
  onHeading: (n: number) => void;
}) {
  const headings = useMemo(() => articleHeadings(fields.body), [fields.body]);
  const done = checks.filter((c) => c.ok).length;
  const live = status === "published";
  const summary = fields.excerpt.trim() || "Write a summary under the title. Google and shared links show it here.";
  const title = fields.seoTitle.trim() || fields.title.trim() || "Untitled article";
  return (
    <Tabs defaultValue="details" className="flex h-full min-h-0 flex-col">
      <div className="flex h-[49px] shrink-0 items-center border-b border-border px-4">
        <TabsList className="grid h-9 w-full grid-cols-3 p-0.5">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="google">Google</TabsTrigger>
          <TabsTrigger value="checks">Checks {done}/{checks.length}</TabsTrigger>
        </TabsList>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        <TabsContent value="details" className="mt-0 space-y-7">
          <Section title="Tags"><TagBox tags={fields.tags} onChange={(tags) => change({ tags })} /></Section>
          <Section title="Photo gallery" aside={fields.gallery.length > 1 ? "Drag to reorder" : "Drop photos here"}><GalleryBox photos={fields.gallery} onChange={changeGallery} /></Section>
          <Section title="Web address">
            <Input value={fields.slug} placeholder={address} disabled={live} aria-label="Web address" className="h-9"
              onChange={(e) => change({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").slice(0, 100) })}
              onBlur={() => change({ slug: fields.slug.replace(/^-+|-+$/g, "") })} />
            <p className="break-all text-xs text-muted-foreground">{live ? "Fixed after publishing, so shared links keep working." : `${SITE_HOST}/journal/${address}`}</p>
          </Section>
        </TabsContent>
        <TabsContent value="google" className="mt-0 space-y-7">
          <Section title="Google title" aside={`${(fields.seoTitle.trim() || fields.title.trim()).length} of 60`}>
            <Input value={fields.seoTitle} onChange={(e) => change({ seoTitle: e.target.value })} maxLength={120} placeholder={fields.title.trim() || "Same as the article's title"} aria-label="Google title" className="h-9" />
            <p className="text-xs text-muted-foreground">Only if Google should show other words than the page.</p>
          </Section>
          <Section title="In Google search">
            <div className="rounded-xl border border-border bg-background p-4">
              <p className="truncate text-xs text-muted-foreground">{SITE_HOST} › journal</p>
              <p className="mt-1 line-clamp-2 text-lg leading-6 text-[#1a0dab] dark:text-[#8ab4f8]">{title.length > 60 ? `${title.slice(0, 59).trimEnd()}…` : title}</p>
              <p className={cn("mt-1 line-clamp-3 text-sm leading-5 text-muted-foreground", !fields.excerpt.trim() && "italic")}>{summary.length > 160 ? `${summary.slice(0, 159).trimEnd()}…` : summary}</p>
            </div>
          </Section>
          <Section title="When shared on WhatsApp or Facebook">
            <div className="overflow-hidden rounded-xl border border-border bg-background">
              {fields.coverUrl ? <ArticleImg src={fields.coverUrl} alt="" className="aspect-[1.91/1] w-full object-cover" style={{ objectPosition: fields.coverFocus || undefined }} /> : <div className="flex aspect-[1.91/1] items-center justify-center bg-muted text-sm text-muted-foreground">No cover photo yet</div>}
              <div className="border-t border-border p-3">
                <p className="text-xs text-muted-foreground">{SITE_DISPLAY_HOST}</p>
                <p className="mt-0.5 line-clamp-2 text-sm font-semibold text-foreground">{title}</p>
                <p className="line-clamp-1 text-xs text-muted-foreground">{summary}</p>
              </div>
            </div>
          </Section>
        </TabsContent>
        <TabsContent value="checks" className="mt-0 space-y-7">
          <Section title="Ready to publish?" aside={`${done} of ${checks.length} done`}><CheckList checks={checks} /></Section>
          <Section title="Links"><LinkBox body={fields.body} /></Section>
          <Section title="Contents">
            {headings.length ? (
              <ol className="-mx-2">
                {headings.map((h, i) => (
                  <li key={i}><button type="button" onClick={() => onHeading(i)} className="block w-full truncate rounded-md px-2 py-1.5 text-left text-sm text-foreground/85 hover:bg-muted" style={{ paddingLeft: 8 + Math.max(0, h.level - 2) * 14 }}>{h.text}</button></li>
                ))}
              </ol>
            ) : <p className="text-sm text-muted-foreground">Headings you add appear here. Click one to jump to it.</p>}
          </Section>
        </TabsContent>
      </div>
    </Tabs>
  );
}
