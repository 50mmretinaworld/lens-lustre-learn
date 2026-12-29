/**
 * /marketplace — the Photo Marketplace shop (design approved by the Owner, 28 Dec 2026; SQL 20261228_8160 and 8170).
 *
 * Without a search: the front page an admin edits (ShopHome). With one: the results. The address keeps the search
 * (?q=, ?tag=, ?cat=, ?sort=, ?shape=, ?colour=, ?all=1) so a link can be shared. The database decides who may see the
 * shop (mp_shop_open: switch Everyone → anyone, Selected → listed members, admins always).
 */
import OptimizedImage from "@/components/OptimizedImage";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, X } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { Button } from "@/components/ui/button";
import { GallerySkeleton, MP_PAGE, ShopClosed } from "@/components/marketplace/ShopParts";
import { PhotoWall } from "@/components/marketplace/PhotoWall";
import { useShop } from "@/components/marketplace/ShopFrame";
import { ShopHome, shownCats, useShopCats } from "@/components/marketplace/ShopHome";
import { asSort, ResultFilters, Results, ResultTools, useShopTags, useShopTopics } from "@/components/marketplace/ShopResults";
import { ShopSearch } from "@/components/marketplace/ShopSearch";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { pictureUrl } from "@/lib/marketplace/page";
import { readPicture } from "@/lib/marketplace/picture";
import { asColour, asShape, shopByPicture, type ShopPhoto, useShopNoindex } from "@/lib/marketplace/shop";

/** Any of these in the address means "show photos", not the front page. */
const RESULT_KEYS = ["q", "tag", "cat", "shape", "colour", "all"];

type Pic = { url: string } & ({ state: "busy" } | { state: "ready"; rows: ShopPhoto[]; same: number } | { state: "error"; message: string });

export default function MarketplaceShop() {
  const noindex = useShopNoindex();
  const shop = useShop();
  const { page } = shop;
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const tag = params.get("tag");
  const cat = params.get("cat");
  const sort = asSort(params.get("sort"));
  const shape = asShape(params.get("shape"));
  const colour = asColour(params.get("colour"));

  const [typed, setTyped] = useState(q);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pic, setPic] = useState<Pic | null>(null);
  const showing = pic !== null || RESULT_KEYS.some((k) => params.get(k));

  useEffect(() => setTyped(q), [q]);

  const cats = shownCats(page, useShopCats());
  const tags = useShopTags();
  // the admin's own topics; the most searched words when they chose that; the most used tags when there is nothing yet
  const topics = useShopTopics();

  // two quick taps (a shape, then a colour) come before the page is drawn again: each change starts from the last one
  const latest = useRef(params);
  useEffect(() => { latest.current = params; }, [params]);
  const change = useCallback((edit: (p: URLSearchParams) => void, push = false) => {
    const next = new URLSearchParams(latest.current);
    edit(next);
    if (![...RESULT_KEYS].some((k) => next.get(k)) && push) next.set("all", "1");
    latest.current = next;
    setPic(null);
    setParams(next, { replace: !push });
  }, [setParams]);
  const set = (k: string, v: string | null) => change((p) => { if (v) p.set(k, v); else p.delete(k); if (!v && k !== "sort") p.set("all", "1"); });
  const only = useCallback((k: string, v: string | null) => {
    change((p) => { for (const x of ["q", "tag", "cat", "all"]) p.delete(x); if (v) p.set(k, v); }, true);
  }, [change]);

  const picUrl = pic?.url;
  useEffect(() => () => { if (picUrl) URL.revokeObjectURL(picUrl); }, [picUrl]);
  const findPicture = async (f: File) => {
    const url = URL.createObjectURL(f);
    setPic({ url, state: "busy" });
    try { const r = await shopByPicture(await readPicture(f)); setPic({ url, state: "ready", ...r }); }
    catch (e) { setPic({ url, state: "error", message: marketErrorText(e) }); }
  };
  // a picture chosen in the search bar of another shop page arrives here
  const { state: sent } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const f = (sent as { picture?: unknown } | null)?.picture;
    if (!(f instanceof Blob)) return;
    navigate("/marketplace", { replace: true, state: null });
    void findPicture(f as File);
  }, [sent, navigate]);

  const onTopic = (t: string) => (tags.some((x) => x.tag === t.toLowerCase()) ? only("tag", t.toLowerCase()) : only("q", t));
  const search = (
    <ShopSearch typed={typed} onType={setTyped} onSearch={(v) => only("q", v || null)} cat={cat} onCat={(c) => only("cat", c)} cats={cats} tags={tags}
      topics={showing ? [] : topics} onTopic={onTopic} onPicture={(f) => void findPicture(f)} />
  );

  if (shop.ready && !shop.open) return <ShopClosed />;

  const clear = () => change((p) => { p.delete("shape"); p.delete("colour"); p.set("all", "1"); });
  return (
    <main className={MP_PAGE}>
      <PageSEO title={page.seo.title} description={page.seo.text} ogImage={pictureUrl(page.seo.share) ?? undefined} noindex={noindex} />
      {!shop.ready ? (
        <div className="sec" aria-busy="true"><span className="sr-only" role="status">Loading</span><GallerySkeleton /></div>
      ) : !showing ? (
        <ShopHome search={search} />
      ) : (
        <>
          <div className="strip" data-edit="topics">
            <button type="button" className="back" onClick={() => { setTyped(""); setPic(null); latest.current = new URLSearchParams(); setParams({}); }}><ArrowLeft size={20} aria-hidden />Marketplace</button>
            <div className="grow">{search}</div>
          </div>
          {pic ? <PictureResult pic={pic} onClose={() => setPic(null)} /> : (
            <Results key={user?.id ?? "guest"} query={{ q, tag, cat, sort, shape, colour }} title={q ? `“${q}”` : tag ? `“${tag}”` : page.cats.find((c) => c.id === cat)?.name ?? "All photos"}
              onAll={() => { setTyped(""); change((p) => { for (const k of [...p.keys()]) p.delete(k); }, true); }}
              onWord={(w) => only("q", w)} onTopic={onTopic}
              tools={<ResultTools shape={shape} colour={colour} sort={sort} open={filtersOpen} onOpen={() => setFiltersOpen((o) => !o)} set={set} />}
              filters={(total) => (
                <ResultFilters shape={shape} colour={colour} open={filtersOpen} onOpenChange={setFiltersOpen} total={total} set={set} onClear={clear}
                  cats={cats} cat={cat} allOn={!cat && !q && !tag} onAll={() => only("all", "1")} onCat={(c) => only("cat", c)} />
              )} />
          )}
        </>
      )}
    </main>
  );
}

function PictureResult({ pic, onClose }: { pic: Pic; onClose: () => void }) {
  const { page } = useShop();
  const none = pic.state === "ready" && !pic.rows.length;
  return (
    <section className="sec res" aria-live="polite">
      <header>
        <div className="flex items-center gap-4">
          <OptimizedImage src={pic.url} alt="Your picture" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
          <div>
            <h1>{pic.state === "busy" ? "Looking for your picture…" : pic.state === "error" ? "Search with a picture did not work" : pic.same ? "We found your picture" : none ? page.words.none : "Photos like your picture"}</h1>
            <p>{pic.state === "error" ? pic.message : pic.state === "ready" && pic.same ? "The same photo is first, then photos that look like it." : pic.state === "ready" && !none ? "The closest photos on sale come first, by colours and shape." : ""}</p>
          </div>
        </div>
        <Button variant="secondary" size="icon" aria-label="Close picture search" className="h-11 w-11 shrink-0" onClick={onClose}><X /></Button>
      </header>
      {pic.state === "busy" ? <GallerySkeleton /> : pic.state === "ready" ? <PhotoWall rows={pic.rows} /> : null}
    </section>
  );
}
