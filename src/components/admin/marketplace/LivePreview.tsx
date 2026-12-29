/**
 * Admin → Marketplace: the shop page with the draft's changes, beside the editor. It is the real front page (ShopHome) with
 * real photos; pressing a part opens its settings instead of the part itself.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type SyntheticEvent } from "react";
import "@/styles/marketplace.css";
import "@/styles/marketplace-page.css";
import { NoticeBar, ShopProvider } from "@/components/marketplace/ShopFrame";
import { ShopHome, shownCats, useShopCats } from "@/components/marketplace/ShopHome";
import { ShopSearch } from "@/components/marketplace/ShopSearch";
import { lookVars, useShopPage, type ShopPage } from "@/lib/marketplace/page";
import { useAuth } from "@/hooks/core/useAuth";
import { cn } from "@/lib/utils";
import { useDraft } from "./draft";

const COMPUTER = 1280, PHONE = 390;
const nothing = () => undefined;
const stop = (e: SyntheticEvent) => { e.stopPropagation(); };

/** `doc`: show this page instead of the draft (an old version, History → Look). */
export function LivePreview({ look, onOpen, doc: shown, title = "The page with your changes" }: { look: string; onOpen: (part: string) => void; doc?: ShopPage; title?: string }) {
  const draft = useDraft();
  const doc = shown ?? draft.doc;
  const { figureWords } = useShopPage(useAuth().user?.id);
  const [size, setSize] = useState<"Computer" | "Phone">("Computer");
  const frame = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);
  // show the part this page changes; photos and lists arrive later and move it, so aim again until the admin scrolls
  const moved = useRef(false);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    moved.current = false;
    const aim = () => {
      const part = look ? el.querySelector(look) : null;
      if (!moved.current && part) el.scrollTop += part.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
    };
    const mine = () => { moved.current = true; };
    aim();
    const watch = typeof MutationObserver === "undefined" ? null : new MutationObserver(aim);
    watch?.observe(el, { childList: true, subtree: true });
    el.addEventListener("load", aim, true);
    el.addEventListener("wheel", mine, { passive: true });
    el.addEventListener("touchstart", mine, { passive: true });
    const end = setTimeout(() => { watch?.disconnect(); el.removeEventListener("load", aim, true); }, 5000);
    return () => { clearTimeout(end); watch?.disconnect(); el.removeEventListener("load", aim, true); el.removeEventListener("wheel", mine); el.removeEventListener("touchstart", mine); };
  }, [look, size, w]);

  const cats = shownCats(doc, useShopCats());
  const width = size === "Phone" ? PHONE : COMPUTER;
  const { who } = doc;
  const may = { buy: who.buy !== "off", sell: who.sell !== "off", hearts: who.hearts !== "off", picture: who.picture !== "off" };
  const style = { ...lookVars(doc.look), width, zoom: w ? Math.min(1, w / width) : 1 } as CSSProperties;

  // a click, or Enter on a link inside, opens the settings of that part; nothing in the preview works as in the shop
  const openPart = (e: React.SyntheticEvent) => {
    e.preventDefault(); e.stopPropagation();
    const part = (e.target as HTMLElement).closest("[data-edit]")?.getAttribute("data-edit");
    if (part) onOpen(part);
  };

  return (
    <aside className="mpa-pv" aria-label={title}>
      <header className="mpa"><b>{title}</b><div className="seg" role="group" aria-label="Size">{(["Computer", "Phone"] as const).map((v) => <button key={v} type="button" aria-pressed={size === v} onClick={() => setSize(v)}>{v}</button>)}</div></header>
      <div ref={frame} className={cn("mpa-fr", size === "Phone" && "tel")} tabIndex={0} role="group" aria-label="Preview"
        onPointerDownCapture={(e) => { moved.current = true; stop(e); }} onKeyDownCapture={(e) => { moved.current = true; if (e.key === "Enter" || e.key === " ") openPart(e); }} onSubmitCapture={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onClickCapture={openPart}>
        <div className="mp-theme mps" data-mps={doc.look.theme} style={style}>
          <ShopProvider value={{ open: true, ready: true, page: doc, may, figureWords }}>
            <NoticeBar n={{ ...doc.notice, from: "", to: "" }} />
            <ShopHome search={<ShopSearch typed="" onType={nothing} onSearch={nothing} cat={null} onCat={nothing} cats={cats} tags={[]} topics={doc.search.topics} onTopic={nothing} onPicture={nothing} />} />
          </ShopProvider>
        </div>
      </div>
    </aside>
  );
}
