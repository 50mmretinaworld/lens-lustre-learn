/**
 * Photo Marketplace — the list of photos a search, a category, a collection or a photographer leads to (design approved by
 * the Owner, 28 Dec 2026), and the bar above it: back to the front page and the search.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Search } from "lucide-react";
import { PhotoWall } from "@/components/marketplace/PhotoWall";
import { useShop } from "@/components/marketplace/ShopFrame";
import { photosWord, shownCats, useShopCats } from "@/components/marketplace/ShopHome";
import { GallerySkeleton, MP_PAGE } from "@/components/marketplace/ShopParts";
import { ShopSearch } from "@/components/marketplace/ShopSearch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { asShape, noteSearch, ShopClosedError, shopPhotos, shopTags, SORT_WORDS, type asColour, type ShopPhoto, type ShopSort } from "@/lib/marketplace/shop";

export const SORTS = Object.keys(SORT_WORDS) as ShopSort[];
export const SHAPES = [[null, "All"], ["landscape", "Wide"], ["portrait", "Tall"]] as const;
export const asSort = (v: string | null): ShopSort => (SORTS.includes(v as ShopSort) ? (v as ShopSort) : "new");

/** The search bar of a page that is not the shop's front page. A search opens /marketplace with it. */
export function ShopStrip({ back = "Marketplace", onBack }: { back?: string; onBack?: () => void }) {
  const { page } = useShop();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const cats = shownCats(page, useShopCats());
  const tags = useQuery({ queryKey: ["marketplace", "tags"], queryFn: () => shopTags(40), staleTime: 300_000 }).data ?? [];
  const go = (k: string, v: string | null) => navigate(v ? `/marketplace?${k}=${encodeURIComponent(v)}` : "/marketplace?all=1");
  return (
    <div className="strip">
      <button type="button" className="back" onClick={onBack ?? (() => navigate("/marketplace"))}><ArrowLeft size={20} aria-hidden />{back}</button>
      <div className="grow"><ShopSearch typed={typed} onType={setTyped} onSearch={(v) => go("q", v)} cat={null} onCat={(c) => go("cat", c)} cats={cats} tags={tags} onTopic={(t) => go("tag", t.toLowerCase())}
        onPicture={(f) => navigate("/marketplace", { state: { picture: f } })} /></div>
    </div>
  );
}

/** One collection or one photographer, in the same view as a search. */
export function ScopedResults({ collection, seller, title, text }: { collection?: string; seller?: string; title: ReactNode; text?: string | null }) {
  const { page } = useShop();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const cats = shownCats(page, useShopCats());
  const shape = asShape(params.get("shape")), sort = asSort(params.get("sort"));
  const set = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  return (
    <main className={MP_PAGE}>
      <ShopStrip />
      <Results query={{ q: "", tag: null, cat: null, sort, shape, colour: null, collection, seller }} title={title} text={text} onAll={() => navigate("/marketplace?all=1")}
        tools={(
          <div className="sorts">
            {SHAPES.map(([k, w]) => <button key={w} type="button" aria-pressed={shape === k} className={shape === k ? "now" : undefined} onClick={() => set("shape", k)}>{w}</button>)}
            <select aria-label="Order" value={sort} onChange={(e) => set("sort", e.target.value === "new" ? null : e.target.value)}>
              {SORTS.map((x) => <option key={x} value={x}>{SORT_WORDS[x]}</option>)}
            </select>
          </div>
        )}
        filters={() => (
          <nav className="cats2" aria-label="Categories">
            <Link to="/marketplace?all=1">All photos</Link>
            {cats.map((c) => <Link key={c.id} to={`/marketplace?cat=${encodeURIComponent(c.id)}`}>{c.name}</Link>)}
          </nav>
        )} />
    </main>
  );
}

type Load = { state: "loading" } | { state: "closed" } | { state: "error"; message: string } | { state: "ready"; q: string; rows: ShopPhoto[]; total: number };

export interface ResultQuery {
  q: string; tag: string | null; cat: string | null; sort: ShopSort; shape: ReturnType<typeof asShape>; colour: ReturnType<typeof asColour>;
  collection?: string; seller?: string;
}

export function Results({ query, title, text, tools, filters, onAll }: {
  query: ResultQuery; title: ReactNode; text?: string | null; tools: ReactNode; filters: (total: number | null) => ReactNode; onAll: () => void;
}) {
  const { page } = useShop();
  const { user } = useAuth();
  const { q, tag, cat, sort, shape, colour, collection, seller } = query;
  const ask = useMemo(() => ({ q, tag, cat, sort, shape, colour, collection, seller }), [q, tag, cat, sort, shape, colour, collection, seller]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);
  const turn = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mine = ++turn.current;
    setLoad((l) => (l.state === "ready" ? l : { state: "loading" }));
    shopPhotos({ ...ask, offset: 0 }).then(
      (r) => { if (mine === turn.current) setLoad({ state: "ready", q: ask.q, ...r }); },
      (e) => { if (mine === turn.current) setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) }); });
  }, [ask]);

  // counted once per finished search, for Admin → Search ("searched, but nothing found")
  const noted = useRef("");
  useEffect(() => {
    if (!user || !ask.q || load.state !== "ready" || load.q !== ask.q || noted.current === ask.q) return; // the photos of the last search stay until the new ones are here
    noted.current = ask.q;
    noteSearch(ask.q, load.total > 0);
  }, [user, ask.q, load]);

  const canMore = load.state === "ready" && load.rows.length < load.total && load.rows.length < 5000;
  const showMore = useCallback(async () => {
    if (load.state !== "ready" || more) return;
    const mine = turn.current;
    setMore(true);
    try {
      const r = await shopPhotos({ ...ask, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      if (mine === turn.current) setLoad({ state: "ready", q: load.q, rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))], total: r.total || load.total });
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

  return (
    <section className="sec res" aria-labelledby="mps-res">
      <header>
        <div><h1 id="mps-res">{title}</h1><p aria-live="polite">{text ? `${text.replace(/[.\s]+$/, "")}. ` : ""}{load.state === "ready" ? photosWord(load.total) : " "}</p></div>
        {tools}
      </header>
      {filters(load.state === "ready" ? load.total : null)}
      {load.state === "closed" && <p>{page.words.closed}</p>}
      {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
      {load.state === "loading" && <div aria-busy="true"><span className="sr-only" role="status">Loading photos</span><GallerySkeleton /></div>}
      {load.state === "ready" && (load.rows.length ? <PhotoWall rows={load.rows} eager={6} /> : (
        <div className="none"><Search size={34} aria-hidden /><h2>{page.words.none}</h2><p>{page.words.noneLine}</p><button type="button" className="main" onClick={onAll}>All photos</button></div>
      ))}
      {canMore && (
        <div ref={sentinel} className="mt-10 flex justify-center">
          <Button variant="secondary" className="h-11 px-7" onClick={() => void showMore()} disabled={more}>{more && <Loader2 className="animate-spin" />} Show more photos</Button>
        </div>
      )}
    </section>
  );
}
