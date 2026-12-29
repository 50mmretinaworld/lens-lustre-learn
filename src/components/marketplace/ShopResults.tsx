/**
 * Photo Marketplace — the list of photos a search, a category, a collection or a photographer leads to (design approved by
 * the Owner, 28 Dec 2026), and the bar above it: back to the front page and the search.
 *
 * 29 Dec 2026 (works 12, 41, 52, 53, 80): a photographer's or collection's page has the same tools as the results page
 * (category buttons, shape, Filters, order) and its own search, all inside that page; the address keeps them, so Back
 * works. A search that finds nothing asks "Did you mean …?" and shows close words, popular topics and new photos.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Search, SlidersHorizontal } from "lucide-react";
import { ChosenFilters, FilterPanel, FilterSheet } from "@/components/marketplace/ShopFilters";
import { PhotoWall } from "@/components/marketplace/PhotoWall";
import { useShop } from "@/components/marketplace/ShopFrame";
import { photosWord, shownCats, useShopCats } from "@/components/marketplace/ShopHome";
import { GallerySkeleton, MP_PAGE } from "@/components/marketplace/ShopParts";
import { ShopSearch } from "@/components/marketplace/ShopSearch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsMobile } from "@/hooks/core/use-mobile";
import { marketErrorText } from "@/lib/marketplace/api";
import type { ShopCategory } from "@/lib/marketplace/page";
import {
  asColour, asShape, noteSearch, ShopClosedError, shopFix, shopPhotos, shopTags, shopTopWords, SORT_WORDS,
  type ShopColour, type ShopPhoto, type ShopShape, type ShopSort,
} from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";
import "@/styles/mp-K.css";

export const SORTS = Object.keys(SORT_WORDS) as ShopSort[];
export const SHAPES = [[null, "All"], ["landscape", "Wide"], ["portrait", "Tall"]] as const;
export const asSort = (v: string | null): ShopSort => (SORTS.includes(v as ShopSort) ? (v as ShopSort) : "new");
const heading = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Tags of photos on sale (for the suggestions while typing). */
export function useShopTags() {
  return useQuery({ queryKey: ["marketplace", "tags"], queryFn: () => shopTags(40), staleTime: 300_000 }).data ?? [];
}

/** The quick topics: the admin's own, the most searched words when the admin chose that, else the most used tags. */
export function useShopTopics(): string[] {
  const { page } = useShop();
  const tags = useShopTags();
  const top = useQuery({ queryKey: ["marketplace", "top-words"], queryFn: () => shopTopWords(7), staleTime: 300_000, enabled: page.search.auto }).data;
  const picked = page.search.auto && top?.length ? top : page.search.topics;
  return picked.length ? picked : tags.slice(0, 7).map((t) => t.tag);
}

/** The search bar of a page that is not the shop's front page. A search opens /marketplace with it. */
export function ShopStrip({ back = "Marketplace", onBack, scope, typed: given = "" }: {
  back?: string; onBack?: () => void; typed?: string;
  /** A photographer's or collection's page: its own search first (ShopSearch `scope`). */
  scope?: { label: ReactNode; onSearch: (v: string) => void };
}) {
  const { page } = useShop();
  const navigate = useNavigate();
  const [typed, setTyped] = useState(given);
  useEffect(() => setTyped(given), [given]);
  const cats = shownCats(page, useShopCats());
  const tags = useShopTags();
  const go = (k: string, v: string | null) => navigate(v ? `/marketplace?${k}=${encodeURIComponent(v)}` : "/marketplace?all=1");
  return (
    <div className="strip">
      <button type="button" className="back" onClick={onBack ?? (() => navigate("/marketplace"))}><ArrowLeft size={20} aria-hidden />{back}</button>
      <div className="grow"><ShopSearch typed={typed} onType={setTyped} onSearch={(v) => go("q", v)} cat={null} onCat={(c) => go("cat", c)} cats={cats} tags={tags} onTopic={(t) => go("tag", t.toLowerCase())}
        onPicture={(f) => navigate("/marketplace", { state: { picture: f } })} scope={scope && { ...scope, onShop: (v) => go("q", v || null) }} /></div>
    </div>
  );
}

// ── the tools of every list of photos (the results page, a photographer, a collection) ───────────────────────────
export interface ToolState { shape: ShopShape | null; colour: ShopColour | null; sort: ShopSort }

/** Wide / Tall, Filters and the order, on the right of the heading. `oneRow`: a photographer or collection, beside the category buttons (works 12, 53). */
export function ResultTools({ shape, colour, sort, open, onOpen, set, oneRow }: ToolState & { open: boolean; onOpen: () => void; set: (k: "shape" | "sort", v: string | null) => void; oneRow?: boolean }) {
  const chosen = (shape ? 1 : 0) + (colour ? 1 : 0);
  return (
    <div className="sorts">
      {!oneRow && SHAPES.map(([k, w]) => <button key={w} type="button" aria-pressed={shape === k} className={shape === k ? "now" : undefined} onClick={() => set("shape", k)}>{w}</button>)}
      <button type="button" aria-label={chosen ? `Filters${oneRow ? ": colour, shape" : ""}, ${chosen} chosen` : undefined} aria-expanded={open} className={cn("inline-flex items-center gap-2", (colour || (oneRow && shape)) && "now")} onClick={onOpen}><SlidersHorizontal size={17} aria-hidden />{oneRow ? "Filters: colour, shape" : "Filters"}</button>
      <select aria-label="Order" value={sort} onChange={(e) => set("sort", e.target.value === "new" ? null : e.target.value)}>
        {SORTS.map((s) => <option key={s} value={s}>{SORT_WORDS[s]}</option>)}
      </select>
    </div>
  );
}

/** Under the heading: the filter panel (sheet on phones), the category buttons and the chosen filters. */
export function ResultFilters({ shape, colour, open, onOpenChange, total, set, onClear, cats, cat, allOn, onAll, onCat, tools }: {
  shape: ShopShape | null; colour: ShopColour | null; open: boolean; onOpenChange: (o: boolean) => void; total: number | null;
  set: (k: "shape" | "colour", v: string | null) => void; onClear: () => void;
  cats: ShopCategory[]; cat: string | null; allOn: boolean; onAll: () => void; onCat: (id: string) => void;
  /** Filters and order in the same row (a photographer or collection). */
  tools?: ReactNode;
}) {
  const isMobile = useIsMobile();
  const pick = { shape, colour, onShape: (s: string | null) => set("shape", s), onColour: (c: string | null) => set("colour", c) };
  const row = (
    <div className="cats2" role="group" aria-label="Categories">
      <button type="button" aria-pressed={allOn} className={allOn ? "now" : undefined} onClick={onAll}>{tools ? "All" : "All photos"}</button>
      {cats.map((c) => <button key={c.id} type="button" aria-pressed={cat === c.id} className={cat === c.id ? "now" : undefined} onClick={() => onCat(c.id)}>{c.name}</button>)}
    </div>
  );
  return (
    <>
      {tools && <div className="mpk-row">{row}{tools}</div>}
      {open && !isMobile && <FilterPanel id="mp-filters" {...pick} />}
      {isMobile && <FilterSheet open={open} onOpenChange={onOpenChange} count={total} onClear={onClear} {...pick} />}
      {!tools && row}
      <ChosenFilters {...pick} onClear={onClear} />
    </>
  );
}

/** The search state in the address: two quick taps (a shape, then a colour) come before the page is drawn again. */
function useAddress() {
  const [params, setParams] = useSearchParams();
  const latest = useRef(params);
  useEffect(() => { latest.current = params; }, [params]);
  const change = useCallback((edit: (p: URLSearchParams) => void, push = false) => {
    const next = new URLSearchParams(latest.current);
    edit(next);
    latest.current = next;
    setParams(next, { replace: !push });
  }, [setParams]);
  return { params, change };
}

/** One collection or one photographer, in the same view as a search, everything inside this page (works 12, 52, 53). */
export function ScopedResults({ collection, seller, title, text, head, scopeName }: {
  collection?: string; seller?: string; title: ReactNode; text?: string | null;
  /** A photographer's page: their header above the search (work 40). */
  head?: ReactNode;
  /** What follows "Search in" while typing: "Rohan Rossi's photos", "Monsoon Days". */
  scopeName: ReactNode;
}) {
  const { page } = useShop();
  const { params, change } = useAddress();
  const [open, setOpen] = useState(false);
  const q = params.get("q") ?? "", cat = params.get("cat");
  const shape = asShape(params.get("shape")), colour = asColour(params.get("colour")), sort = asSort(params.get("sort"));
  const set = (k: string, v: string | null) => change((p) => { if (v) p.set(k, v); else p.delete(k); });
  // a new search or category is a step Back can undo; shape, colour and order are not
  const step = (k: "q" | "cat", v: string | null) => change((p) => { if (v) p.set(k, v); else p.delete(k); }, true);
  // the categories this page has photos in (from its first 60 photos, enough for one photographer or collection)
  const mine = useQuery({ queryKey: ["marketplace", "scope-cats", seller ?? null, collection ?? null], staleTime: 60_000,
    queryFn: async () => new Set((await shopPhotos({ seller, collection, limit: 60 })).rows.map((r) => r.category).filter(Boolean) as string[]) }).data;
  const cats = shownCats(page, useShopCats()).filter((c) => !mine || mine.has(c.id) || c.id === cat);
  const clear = () => change((p) => { p.delete("shape"); p.delete("colour"); });
  return (
    <main className={MP_PAGE}>
      {head}
      <ShopStrip typed={q} scope={{ label: scopeName, onSearch: (v) => step("q", v || null) }} />
      <Results query={{ q, tag: null, cat, sort, shape, colour, collection, seller }} title={q ? `“${q}”` : title} text={q ? null : text} bare={!!head}
        onAll={() => change((p) => { for (const k of ["q", "cat", "shape", "colour"]) p.delete(k); }, true)}
        onWord={(w) => step("q", w)} onTopic={(w) => step("q", w)}
        tools={null}
        filters={(total) => (
          <ResultFilters shape={shape} colour={colour} open={open} onOpenChange={setOpen} total={total} set={set} onClear={clear}
            tools={<ResultTools oneRow shape={shape} colour={colour} sort={sort} open={open} onOpen={() => setOpen((o) => !o)} set={set} />}
            cats={cats} cat={cat} allOn={!cat && !q} onAll={() => change((p) => { p.delete("cat"); p.delete("q"); }, true)} onCat={(c) => step("cat", c)} />
        )} />
    </main>
  );
}

type Load = { state: "loading" } | { state: "closed" } | { state: "error"; message: string } | { state: "ready"; q: string; of: object; rows: ShopPhoto[]; total: number };
/** A search that found nothing, asked again with the corrected words (work 41). */
type Fixed = { q: string; fix: string | null; close: string[]; rows: ShopPhoto[]; total: number };

export interface ResultQuery {
  q: string; tag: string | null; cat: string | null; sort: ShopSort; shape: ReturnType<typeof asShape>; colour: ReturnType<typeof asColour>;
  collection?: string; seller?: string;
}

export function Results({ query, title, text, tools, filters, onAll, onWord, onTopic, bare = false }: {
  query: ResultQuery; title: ReactNode; text?: string | null; tools: ReactNode; filters: (total: number | null) => ReactNode; onAll: () => void;
  /** Search these words instead (the corrected word of "Did you mean …?"). */
  onWord?: (w: string) => void;
  /** A topic of the empty page. */
  onTopic?: (w: string) => void;
  /** The page has its own heading above (a photographer's header): only the number of photos and the tools here. */
  bare?: boolean;
}) {
  const { page } = useShop();
  const { user } = useAuth();
  const { q, tag, cat, sort, shape, colour, collection, seller } = query;
  const ask = useMemo(() => ({ q, tag, cat, sort, shape, colour, collection, seller }), [q, tag, cat, sort, shape, colour, collection, seller]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [fixed, setFixed] = useState<Fixed | null>(null);
  const [more, setMore] = useState(false);
  const turn = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const topics = useShopTopics();

  useEffect(() => {
    const mine = ++turn.current;
    setLoad((l) => (l.state === "ready" ? l : { state: "loading" }));
    setFixed(null);
    shopPhotos({ ...ask, offset: 0 }).then(
      (r) => { if (mine === turn.current) setLoad({ state: "ready", q: ask.q, of: ask, ...r }); },
      (e) => { if (mine === turn.current) setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) }); });
  }, [ask]);

  // nothing found for the words: the closest words of the photos on sale, and their photos (one ask, after the search)
  const empty = load.state === "ready" && load.q === ask.q && load.total === 0 && ask.q.trim().length > 2 && !/^#/.test(ask.q.trim());
  useEffect(() => {
    if (!empty) return;
    const mine = turn.current;
    void (async () => {
      const f = await shopFix(ask.q);
      const r = f.fix ? await shopPhotos({ ...ask, q: f.fix, offset: 0 }).catch(() => ({ rows: [], total: 0 })) : { rows: [], total: 0 };
      if (mine === turn.current) setFixed({ q: ask.q, ...f, ...r });
    })();
  }, [empty, ask]);

  // a few new photos for an empty page (of this photographer or collection, when on its page)
  const none = load.state === "ready" && load.total === 0 && !(fixed && fixed.q === ask.q && fixed.total > 0);
  const fresh = useQuery({ queryKey: ["marketplace", "empty-new", seller ?? null, collection ?? null], enabled: none, staleTime: 60_000,
    queryFn: async () => (await shopPhotos({ seller, collection, limit: 3 })).rows }).data ?? [];

  // counted once per finished search, for Admin → Search ("searched, but nothing found")
  const noted = useRef("");
  useEffect(() => {
    if (!user || !ask.q || load.state !== "ready" || load.q !== ask.q || noted.current === ask.q) return; // the photos of the last search stay until the new ones are here
    noted.current = ask.q;
    noteSearch(ask.q, load.total > 0);
  }, [user, ask.q, load]);

  // the photos of the last search stay until the new ones are here, and more photos are never added to those
  const canMore = load.state === "ready" && load.of === ask && load.rows.length < load.total && load.rows.length < 5000;
  const showMore = useCallback(async () => {
    if (load.state !== "ready" || load.of !== ask || more) return;
    const mine = turn.current;
    setMore(true);
    try {
      const r = await shopPhotos({ ...ask, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      if (mine === turn.current) setLoad({ state: "ready", q: load.q, of: ask, rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))], total: r.total || load.total });
    } catch (e) {
      if (mine === turn.current) setLoad({ state: "error", message: marketErrorText(e) });
    } finally { setMore(false); }
  }, [load, more, ask]);

  // more photos arrive on their own as the end comes near (the button stays for keyboards)
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !canMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void showMore(); }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [canMore, showMore]);

  const fix = fixed && fixed.q === ask.q && fixed.fix && fixed.total > 0 ? fixed : null;
  const count = load.state === "ready" ? photosWord(load.total) : " ";
  // close words first, then the popular topics: six ideas at most, each once
  const ideas = [...(fixed?.q === ask.q ? fixed.close : []), ...topics].reduce<string[]>((l, t) => (l.some((x) => x.toLowerCase() === t.toLowerCase()) || l.length >= 6 ? l : [...l, t]), []);
  const said = ask.q.trim() ? `${page.words.none.replace(/[.\s]+$/, "")} for “${ask.q.trim()}”.` : page.words.none;
  return (
    <section className="sec res" aria-labelledby="mps-res">
      <header className={bare && !ask.q.trim() ? "sr-only" : undefined}>
        {bare ? <p className="mpk-count" aria-live="polite" id="mps-res">{ask.q.trim() ? `“${ask.q.trim()}”: ` : ""}{count}</p>
          : <div><h1 id="mps-res">{title}</h1><p aria-live="polite">{text ? `${text.replace(/[.\s]+$/, "")}. ` : ""}{count}</p></div>}
        {tools}
      </header>
      {filters(load.state === "ready" ? load.total : null)}
      {load.state === "closed" && <p>{page.words.closed}</p>}
      {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
      {load.state === "loading" && <div aria-busy="true"><span className="sr-only" role="status">Loading photos</span><GallerySkeleton /></div>}
      {load.state === "ready" && load.rows.length > 0 && <PhotoWall rows={load.rows} eager={6} />}
      {load.state === "ready" && !load.rows.length && (fix ? (
        <div className="mpk-fix">
          <p role="status">Did you mean <button type="button" onClick={() => onWord?.(fix.fix!)}>{heading(fix.fix!)}</button>? Showing {photosWord(fix.total)} for it.</p>
          <PhotoWall rows={fix.rows} eager={6} />
        </div>
      ) : (
        <div className={cn("none", "mpk-none")}>
          <Search size={34} aria-hidden /><h2>{said}</h2>
          {ideas.length > 0 && onTopic && (
            <div className="mpk-ideas" role="group" aria-label="Try these">
              {ideas.map((t) => <button key={t} type="button" onClick={() => onTopic(t)}>{heading(t)}</button>)}
            </div>
          )}
          {fresh.length > 0 && <div className="mpk-new"><b>New photos</b><PhotoWall rows={fresh} /></div>}
          {!(ideas.length > 0 && onTopic) && !fresh.length && <><p>{page.words.noneLine}</p><button type="button" className="main" onClick={onAll}>All photos</button></>}
        </div>
      ))}
      {canMore && (
        <div ref={sentinel} className="mt-10 flex justify-center">
          <Button variant="secondary" className="h-11 px-7" onClick={() => void showMore()} disabled={more}>{more && <Loader2 className="animate-spin" />} Show more photos</Button>
        </div>
      )}
    </section>
  );
}
