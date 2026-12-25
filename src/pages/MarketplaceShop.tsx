/**
 * /marketplace — the Photo Marketplace shop (step 3, SQL 20261224_8020).
 *
 * Search, tag chips, sort and "Show more". The address keeps the search (?q=, ?tag=, ?sort=) so a link can be
 * shared. The database decides who may see the shop (mp_shop_open: switch Everyone → anyone, Selected → listed
 * members, admins always); a closed shop shows "not open yet". iPhone app: redirected away in App.tsx until the
 * in-app purchase step.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Camera, Loader2, Search, ShoppingBag, X } from "lucide-react";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip, PageHeader } from "@/components/ui/page-kit";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ShopClosed, ShopEmpty, ShopGrid, ShopLoading } from "@/components/marketplace/ShopParts";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { ShopClosedError, shopPhotos, shopTags, SORT_WORDS, type ShopPhoto, type ShopSort, useShopNoindex } from "@/lib/marketplace/shop";

const SORTS = Object.keys(SORT_WORDS) as ShopSort[];

type Load = { state: "loading" } | { state: "closed" } | { state: "error"; message: string }
  | { state: "ready"; rows: ShopPhoto[]; total: number };

export default function MarketplaceShop() {
  const noindex = useShopNoindex();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const tag = params.get("tag");
  const sortParam = params.get("sort") as ShopSort | null;
  const sort: ShopSort = sortParam && SORTS.includes(sortParam) ? sortParam : "new";

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);
  const [tags, setTags] = useState<{ tag: string; photos: number }[]>([]);
  const [typed, setTyped] = useState(q);
  const ask = useRef(0);

  useEffect(() => setTyped(q), [q]);

  const fetchPage = useCallback(async () => {
    const mine = ++ask.current;
    setLoad((l) => (l.state === "ready" ? l : { state: "loading" }));
    try {
      const r = await shopPhotos({ q, tag, sort, offset: 0 });
      if (mine === ask.current) setLoad({ state: "ready", rows: r.rows, total: r.total });
    } catch (e) {
      if (mine !== ask.current) return;
      setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) });
    }
  }, [q, tag, sort]);

  useEffect(() => { void fetchPage(); }, [fetchPage]);
  useEffect(() => { shopTags(16).then(setTags).catch(() => setTags([])); }, []);

  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const showMore = async () => {
    if (load.state !== "ready") return;
    setMore(true);
    try {
      const r = await shopPhotos({ q, tag, sort, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      setLoad({ state: "ready", rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))], total: r.total || load.total });
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    } finally {
      setMore(false);
    }
  };

  if (load.state === "loading") return <ShopLoading />;
  if (load.state === "closed") return <ShopClosed />;

  const filtered = Boolean(q || tag);
  return (
    <main className="min-h-screen bg-background">
      <PageSEO
        title="Photo Marketplace — licences for real photographers' photos"
        description="Buy a Standard or Extended licence for photos by 50mm Retina World photographers. Watermarked previews; the full photo after payment."
        noindex={noindex}
      />
      <div className="mx-auto w-full max-w-6xl space-y-4 px-4 pb-12 pt-4 sm:space-y-5 sm:pt-5 md:py-10">
        <PageHeader
          title="Photo Marketplace"
          subtitle={<><span className="sm:hidden">Photo licences by real photographers, checked by our team.</span><span className="hidden sm:inline">Licences for photos by 50mm Retina World photographers. Every photo is checked by our team before it goes on sale.</span></>}
        />

        {/* shop shortcuts (Owner 25 Dec, "pro eCommerce"): my purchases + selling, one tap away */}
        {user && (
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm" className="flex-1 sm:flex-none">
              <Link to="/marketplace/purchases"><ShoppingBag /> My purchases</Link>
            </Button>
            {!isNativeIOSApp() && (
              <Button asChild variant="outline" size="sm" className="flex-1 sm:flex-none">
                <Link to="/marketplace/sell"><Camera /> Sell your photos</Link>
              </Button>
            )}
          </div>
        )}

        <div className="flex flex-row items-center gap-2 sm:gap-3">
          <form
            role="search"
            className="relative flex-1"
            onSubmit={(e) => { e.preventDefault(); set("q", typed.trim() || null); }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value.slice(0, 80))}
              placeholder="Search photos, places, photographers"
              aria-label="Search photos"
              className="pl-9 pr-9"
              enterKeyHint="search"
            />
            {typed && (
              <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Clear search"
                onClick={() => { setTyped(""); set("q", null); }}>
                <X className="h-4 w-4" />
              </button>
            )}
          </form>
          <Select value={sort} onValueChange={(v) => set("sort", v === "new" ? null : v)}>
            <SelectTrigger className="w-32 shrink-0 sm:w-52" aria-label="Sort"><SelectValue /></SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => <SelectItem key={s} value={s}>{SORT_WORDS[s]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {tags.length > 0 && (
          // phones: one row that scrolls sideways (like a shop's category bar); wider screens: wrapped
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&::-webkit-scrollbar]:hidden" aria-label="Topics">
            <Chip on={!tag} onClick={() => set("tag", null)} className="shrink-0">All</Chip>
            {tags.map((t) => (
              <Chip key={t.tag} on={tag === t.tag} onClick={() => set("tag", tag === t.tag ? null : t.tag)} className="shrink-0">#{t.tag}</Chip>
            ))}
          </div>
        )}

        {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}

        {load.state === "ready" && (
          <>
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {load.total === 1 ? "1 photo" : `${load.total.toLocaleString("en-IN")} photos`}
              {q ? <> for “{q}”</> : null}{tag ? <> in #{tag}</> : null}
            </p>
            {load.rows.length === 0
              ? <ShopEmpty>{filtered ? "No photos match. Try another word or topic." : "No photos on sale yet."}</ShopEmpty>
              : <ShopGrid rows={load.rows} />}
            {load.rows.length < load.total && load.rows.length < 5000 && (
              <div className="flex justify-center">
                <Button variant="outline" onClick={() => void showMore()} disabled={more}>
                  {more && <Loader2 className="animate-spin" />} Show more
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
