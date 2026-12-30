/**
 * Photo Marketplace — the front page of the shop (design approved by the Owner, 28 Dec 2026): the top photo with the search
 * box, then the sections in the order an admin chose. Drawn only from the page settings, so Admin's live preview uses it too.
 */
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Camera, Check, ChevronDown, ChevronRight, ImageOff, ShoppingBag } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import PresenceAvatar from "@/components/PresenceAvatar";
import { CollectionCard } from "@/components/marketplace/CollectionCard";
import { PhotoCard, PhotoWall } from "@/components/marketplace/PhotoWall";
import { ShopEmpty } from "@/components/marketplace/ShopParts";
import { useShop } from "@/components/marketplace/ShopFrame";
import { useAuth } from "@/hooks/core/useAuth";
import { categoryIcon } from "@/lib/categories";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { heroPicture, iconName, photoOfPreview, pictureUrl, type LicenceWords, type SectionId, type ShopCategory, type ShopPage } from "@/lib/marketplace/page";
import { previewUrl } from "@/lib/marketplace/photos";
import {
  COLLECTIONS_PATH, noSave, sellerShopPath, shopCats, shopCollections, shopPeople, shopPhoto, shopPhotos,
  type CatCount, type ShopPerson, type ShopPhoto, useFigures,
} from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

export const catPath = (id: string) => `/marketplace?cat=${encodeURIComponent(id)}`;
export const ALL_PATH = "/marketplace?all=1";
export const photosWord = (n: number) => (n === 1 ? "1 photo" : `${n.toLocaleString("en-IN")} photos`);

/** Categories a visitor sees, each with its number of photos. */
export function shownCats(page: ShopPage, counts: CatCount[] | undefined): (ShopCategory & { photos: number })[] {
  const n = new Map((counts ?? []).map((c) => [c.category, c.photos]));
  return page.cats.filter((c) => c.on).map((c) => ({ ...c, photos: n.get(c.id) ?? 0 })).filter((c) => !page.hideEmpty || c.photos > 0);
}

export function useShopCats() {
  return useQuery({ queryKey: ["marketplace", "cats"], queryFn: shopCats, staleTime: 60_000 }).data;
}

/** The numbers change once a day / once per visit; both stay the same while the page is open. */
const SEED = { day: Math.floor(Date.now() / 86_400_000), visit: Math.floor(Math.random() * 1000) };

function useHomeData(page: ShopPage) {
  const { user } = useAuth();
  const me = user?.id ?? "guest";
  const s = (id: SectionId) => page.sections.find((x) => x.id === id);
  const n = (id: SectionId) => s(id)?.count ?? 0;
  const on = (id: SectionId) => s(id)?.on === true;
  const opt = { staleTime: 60_000 };
  const key = (...k: unknown[]) => ["marketplace", "home", ...k];
  return {
    choice: useQuery({ ...opt, queryKey: key("choice", me), queryFn: async () => (await shopPhotos({ choice: true, limit: 24 })).rows }),
    fresh: useQuery({ ...opt, queryKey: key("fresh", me, n("fresh")), queryFn: async () => (await shopPhotos({ limit: Math.max(1, n("fresh")) })).rows }),
    loved: useQuery({ ...opt, enabled: on("loved"), queryKey: key("loved", me, n("loved")), queryFn: async () => (await shopPhotos({ sort: "loved_month", limit: n("loved") })).rows }),
    colls: useQuery({ ...opt, enabled: on("colls"), queryKey: key("colls", n("colls")), queryFn: () => shopCollections({ limit: n("colls") }) }),
    people: useQuery({ ...opt, enabled: on("people"), queryKey: key("people", n("people")), queryFn: () => shopPeople(n("people")) }),
  };
}

function Section({ id, title, more, children }: { id: SectionId; title: string; more?: string; children: ReactNode }) {
  return (
    <section className={cn("sec", `s-${id}`)} data-edit={id === "sell" ? "sell" : "sections"} aria-labelledby={`mps-${id}`}>
      <header>
        <h2 id={`mps-${id}`}>{title}</h2>
        {more && <Link className="all" to={more} aria-label={`See all: ${title}`}>See all <ChevronRight size={18} aria-hidden /></Link>}
      </header>
      {children}
    </section>
  );
}

export function CategoryTiles({ cats }: { cats: (ShopCategory & { photos: number })[] }) {
  return (
    <div className="tiles">
      {cats.map((c) => {
        const Icon = categoryIcon(iconName(c.icon));
        const src = pictureUrl(c.photo);
        return (
          <Link key={c.id} to={catPath(c.id)} {...noSave}>
            {src ? <OptimizedImage src={src} alt="" /> : <i><Icon size={30} aria-hidden /></i>}
            <b>{c.name}<small>{photosWord(c.photos)}</small></b>
          </Link>
        );
      })}
    </div>
  );
}

export function LicenceBoxes({ lic }: { lic: { std: LicenceWords; ext: LicenceWords } }) {
  return (
    <div className="two">
      {[lic.std, lic.ext].map((l, i) => (
        <div key={i}>
          <h3>{l.name}</h3><p>{l.line}</p>
          <ul>{l.yes.map((x, j) => <li key={j}><Check className="ic" size={18} aria-hidden />{x}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

/**
 * One photographer of "Meet the photographers" (work 79): the picture an admin chose, else the photographer's best photo on
 * sale, and on its corner the photographer's own profile picture of today (Owner, 30 Dec 2026). The about text is the one the
 * shop shows (an admin can change or hide it, SQL 8320).
 */
function PersonCard({ x }: { x: ShopPerson }) {
  const src = pictureUrl(x.cover) ?? pictureUrl(x.best);
  return (
    <Link to={sellerShopPath({ seller_handle: x.handle, seller_id: x.seller_id })}>
      <span className="pic" aria-hidden>
        {src && <OptimizedImage src={src} alt="" className="cover" />}
        <span className="face"><PresenceAvatar src={x.avatar} name={x.name} userId={x.seller_id} size={58} showDot={false} showRing={false} /></span>
      </span>
      <b><MemberName userId={x.seller_id} name={x.name} /></b>{x.bio && <small className="line-clamp-2">{x.bio}</small>}<small>{photosWord(x.photos)}</small>
    </Link>
  );
}

/** The photographer's part: its picture, words and side are all set in Admin → Marketplace → Shop page → Sell. */
function SellBanner({ page, spare }: { page: ShopPage; spare: string | null }) {
  const src = pictureUrl(page.sell.photo) ?? spare;
  return (
    <section className="sec s-sell" data-edit="sell" aria-labelledby="mps-sell">
      <div className={cn("sell", page.sell.side)} {...noSave}>
        {src && <OptimizedImage src={src} alt="" />}
        <i style={{ opacity: page.sell.dark / 100 }} />
        <div>
          <h2 id="mps-sell">{page.sections.find((s) => s.id === "sell")?.title}</h2>
          <p>{page.words.sellLine}</p>
          <Link className="main inline-flex items-center" to="/marketplace/sell">{page.words.sellBtn}</Link>
        </div>
      </div>
    </section>
  );
}

export function ShopHome({ search }: { search: ReactNode }) {
  const { page, may } = useShop();
  const { user } = useAuth();
  const counts = useShopCats();
  const d = useHomeData(page);
  const cats = shownCats(page, counts);
  const choice = useMemo(() => d.choice.data ?? [], [d.choice.data]);
  const figures = useFigures(choice);
  const spare = previewUrl((choice[0] ?? d.fresh.data?.[0])?.preview_key ?? null);
  const chosen = heroPicture(page, choice, SEED);
  const heroUrl = chosen.url ?? spare;
  // whose photo is on top: from Editor's choice, or asked for when the admin chose any other photo of the shop
  const topId = chosen.url && !chosen.by ? photoOfPreview(page.hero.photo) : null;
  const top = useQuery({ queryKey: ["marketplace", "home", "top", topId], queryFn: () => shopPhoto(topId!), enabled: !!topId && page.hero.credit, staleTime: 300_000 }).data;
  const by = chosen.by ?? (chosen.url ? top : choice[0] ?? d.fresh.data?.[0]) ?? null;
  const selling = may.sell && !isNativeIOSApp(); // selling is not offered in the iPhone app
  const wall = (rows: ShopPhoto[] | undefined) => (rows?.length ? <PhotoWall rows={rows} /> : null);

  const draw = (id: SectionId, title: string, count: number): ReactNode => {
    switch (id) {
      case "cats": return cats.length > 0 && <Section id={id} title={title}><CategoryTiles cats={cats.slice(0, count)} /></Section>;
      case "choice": {
        const l = choice.slice(0, Math.min(count, 5));
        return l.length > 0 && <Section id={id} title={title}><div className={cn("mosaic mpc-m", `n${l.length}`)}>{l.map((p) => <PhotoCard key={p.id} p={p} score={figures[p.id]?.score} />)}</div></Section>;
      }
      case "colls": return (d.colls.data?.length ?? 0) > 0 && (
        <Section id={id} title={title} more={COLLECTIONS_PATH}>
          <div className="colls">{d.colls.data!.map((c) => <CollectionCard key={c.slug} c={c} />)}</div>
        </Section>
      );
      case "fresh": return d.fresh.data?.length === 0 ? (
        <ShopEmpty icon={<ImageOff />} title="No photos on sale yet">Photographers are adding their first photos. Please come back soon.</ShopEmpty>
      ) : wall(d.fresh.data) && <Section id={id} title={title} more={ALL_PATH}>{wall(d.fresh.data)}</Section>;
      case "loved": return wall(d.loved.data) && <Section id={id} title={title}>{wall(d.loved.data)}</Section>;
      case "people": return (d.people.data?.length ?? 0) > 0 && (
        <Section id={id} title={title}>
          <div className="folk">
            {d.people.data!.map((x) => <PersonCard key={x.seller_id} x={x} />)}
          </div>
        </Section>
      );
      case "licence": return <Section id={id} title={title}><LicenceBoxes lic={page.lic} /></Section>;
      case "sell": return selling && <SellBanner page={page} spare={spare} />;
      case "faq": return page.words.faq.length > 0 && (
        <Section id={id} title={title}>
          <div className="faq">{page.words.faq.map(([q, a], i) => <details key={i}><summary>{q}<ChevronDown className="ic" size={20} aria-hidden /></summary><p>{a}</p></details>)}</div>
        </Section>
      );
    }
  };

  return (
    <>
      <section className={cn("hero", page.hero.size, page.hero.place)} data-edit="hero" aria-labelledby="mps-title" {...noSave}>
        {heroUrl && <OptimizedImage src={heroUrl} alt="" className="bg" loading="eager" fetchPriority="high" />}
        <i style={{ opacity: page.hero.dark / 100 }} />
        <nav className="top" aria-label="Your marketplace">
          {user && <Link to="/marketplace/purchases"><ShoppingBag size={18} aria-hidden />My purchases</Link>}
          {selling && <Link to="/marketplace/sell"><Camera size={18} aria-hidden />Sell your photos</Link>}
        </nav>
        <div className="mid">
          <h1 id="mps-title">{page.hero.title}</h1>
          <p>{page.hero.line}</p>
          {search}
        </div>
        {page.hero.credit && by && <small className="credit">Photo: <MemberName userId={by.seller_id} name={by.seller_name} /></small>}
      </section>
      {page.sections.filter((s) => s.on).map((s) => <div key={s.id} className="contents">{draw(s.id, s.title, s.count)}</div>)}
    </>
  );
}
