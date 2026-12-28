/** The pop-ups of blocks that need something chosen first: a link, a photo that is on the site, or a page to show as a card. */
import { useEffect, useState, type ReactNode } from "react";
import type { LexicalEditor } from "lexical";
import { Check, Loader2, Search } from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CardData } from "@/components/editor/blocks";
import { $insertBlock, type InsertContext } from "@/components/editor/inserts";
import { $createBlockNode, $createVideoNode } from "@/components/editor/nodes";
import { insertStored } from "@/components/editor/photoMoves";
import { supabase } from "@/integrations/supabase/client";
import { instagramRef, youTubeId } from "@/lib/articleHtml";
import { profilesPublic } from "@/lib/profilesPublic";
import { memberPath } from "@/lib/urlHelpers";
import { cn } from "@/lib/utils";

export type Ask = Parameters<InsertContext["ask"]>[0];
interface Props { editor: LexicalEditor; onClose: () => void }

function Box({ title, wide, onClose, children, footer }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={wide ? "max-w-2xl" : "max-w-md"}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {children}
        <DialogFooter className="gap-2 sm:gap-0"><Button variant="outline" onClick={onClose}>Cancel</Button>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinkAsk({ editor, onClose, title, label, example, wrong, action, read, insert }: Props & {
  title: string; label: string; example: string; wrong: string; action: string; read: (url: string) => string | null; insert: (found: string) => void;
}) {
  const [url, setUrl] = useState("");
  const found = read(url);
  const add = () => { if (found) { editor.update(() => insert(found)); onClose(); } };
  return (
    <Box title={title} onClose={onClose} footer={<Button onClick={add} disabled={!found}>{action}</Button>}>
      <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder={example} aria-label={label} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
      {url.trim() && !found && <p className="text-sm text-destructive">{wrong}</p>}
    </Box>
  );
}

/** Photos the Journal has used before: covers, galleries and photos inside articles, newest first, each once. */
async function journalPhotos(): Promise<string[]> {
  const { data } = await supabase.from("journal_articles").select("cover_image_url, photo_gallery, body").order("updated_at", { ascending: false }).limit(60);
  const all = (data ?? []).flatMap((a) => [
    a.cover_image_url, ...(a.photo_gallery ?? []),
    ...[...new DOMParser().parseFromString(a.body ?? "", "text/html").querySelectorAll("img")].map((i) => i.getAttribute("src")),
  ]);
  return [...new Set(all.filter((u): u is string => !!u))];
}

function PhotoAsk({ editor, onClose }: Props) {
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => { let live = true; void journalPhotos().then((p) => { if (live) setPhotos(p); }); return () => { live = false; }; }, []);
  const add = () => { insertStored(editor, picked); onClose(); };
  return (
    <Box title="Photos already in the Journal" wide onClose={onClose} footer={<Button onClick={add} disabled={!picked.length}>{picked.length > 1 ? `Add ${picked.length} photos` : "Add photo"}</Button>}>
      <div className="max-h-[56vh] min-h-40 overflow-y-auto p-1">
        {photos === null ? <Loader2 className="mx-auto mt-14 h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
          : photos.length === 0 ? <p className="mt-14 text-center text-sm text-muted-foreground">No photos yet.</p>
          : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {photos.map((u, i) => {
                const n = picked.indexOf(u);
                return (
                  <button key={u} type="button" aria-pressed={n >= 0} aria-label={`Photo ${i + 1}`} onClick={() => setPicked((p) => (n >= 0 ? p.filter((x) => x !== u) : [...p, u]))}
                    className={cn("relative aspect-square overflow-hidden rounded-lg bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", n >= 0 && "ring-2 ring-primary ring-offset-2 ring-offset-background")}>
                    <ArticleImg src={u} alt="" loading="lazy" className="h-full w-full object-cover" />
                    {n >= 0 && <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="h-4 w-4" /></span>}
                  </button>
                );
              })}
            </div>
          )}
      </div>
    </Box>
  );
}

type Where = "member" | "course" | "competition";
const NAMES: Record<Where, string> = { member: "Members", course: "Courses", competition: "Competitions" };

async function look(where: Where, words: string): Promise<CardData[]> {
  const like = `%${words.replace(/[%_\\]/g, "\\$&")}%`;
  if (where === "member") {
    if (words.length < 2) return [];
    const { data } = await profilesPublic().select("id, full_name, avatar_url, custom_url, current_city").ilike("full_name", like).limit(12);
    return ((data ?? []) as { full_name: string | null; avatar_url: string | null; custom_url: string | null; current_city: string | null }[])
      .flatMap((p) => { const href = memberPath(p.custom_url); return href && p.full_name ? [{ href, title: p.full_name, sub: p.current_city || "Member", image: p.avatar_url ?? "" }] : []; });
  }
  if (where === "course") {
    const { data } = await supabase.from("courses").select("title, slug, cover_image_url").eq("status", "published").ilike("title", like).order("published_at", { ascending: false }).limit(12);
    return (data ?? []).map((c) => ({ href: `/courses/${c.slug}`, title: c.title, sub: "Course", image: c.cover_image_url ?? "" }));
  }
  const { data } = await supabase.from("competitions").select("id, title, slug, cover_image_url").ilike("title", like).neq("status", "draft").order("created_at", { ascending: false }).limit(12);
  return (data ?? []).map((c) => ({ href: `/competitions/${c.slug || c.id}`, title: c.title, sub: "Competition", image: c.cover_image_url ?? "" }));
}

function CardAsk({ editor, onClose }: Props) {
  const [where, setWhere] = useState<Where>("member");
  const [words, setWords] = useState("");
  const [found, setFound] = useState<CardData[] | null>([]);
  useEffect(() => {
    let live = true;
    setFound(null);
    const t = window.setTimeout(() => void look(where, words.trim()).then((r) => { if (live) setFound(r); }, () => { if (live) setFound([]); }), 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [where, words]);
  const add = (c: CardData) => { editor.update(() => { $insertBlock($createBlockNode("card", c)); }); onClose(); };
  return (
    <Box title="Card from the site" onClose={onClose} footer={null}>
      <Tabs value={where} onValueChange={(v) => setWhere(v as Where)}>
        <TabsList className="grid w-full grid-cols-3">{(Object.keys(NAMES) as Where[]).map((w) => <TabsTrigger key={w} value={w}>{NAMES[w]}</TabsTrigger>)}</TabsList>
      </Tabs>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input autoFocus value={words} onChange={(e) => setWords(e.target.value)} placeholder={where === "member" ? "Type a member's name" : "Search by title"} aria-label="Search" className="pl-9" />
      </div>
      <ul className="max-h-72 min-h-32 overflow-y-auto">
        {found === null && <li className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Searching" /></li>}
        {found?.length === 0 && <li className="py-10 text-center text-sm text-muted-foreground">{where === "member" && words.trim().length < 2 ? "Type at least two letters." : "Nothing found."}</li>}
        {found?.map((c) => (
          <li key={c.href}>
            <button type="button" onClick={() => add(c)} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted">
              {c.image ? <ArticleImg src={c.image} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-md object-cover" /> : <span className="h-11 w-11 shrink-0 rounded-md bg-muted" />}
              <span className="min-w-0"><span className="block truncate text-sm font-medium text-foreground">{c.title}</span><span className="block truncate text-xs text-muted-foreground">{c.sub}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </Box>
  );
}

export default function AskDialogs({ what, ...p }: Props & { what: Ask | null }) {
  if (what === "video") {
    return <LinkAsk {...p} title="Add a YouTube video" label="YouTube link" example="https://youtu.be/…" wrong="This is not a YouTube link." action="Add video" read={youTubeId} insert={(id) => $insertBlock($createVideoNode(id))} />;
  }
  if (what === "instagram") {
    return <LinkAsk {...p} title="Add an Instagram post" label="Instagram link" example="https://www.instagram.com/p/…" wrong="This is not a link to an Instagram post or reel." action="Add post" read={instagramRef} insert={(ref) => $insertBlock($createBlockNode("instagram", { ref }))} />;
  }
  if (what === "photo") return <PhotoAsk {...p} />;
  if (what === "card") return <CardAsk {...p} />;
  return null;
}
