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
import { lookVars } from "@/lib/marketplace/page";
import { cn } from "@/lib/utils";
import { useDraft } from "./draft";
import { Tabs } from "./fields";

const COMPUTER = 1280, PHONE = 390;
const nothing = () => undefined;
const stop = (e: SyntheticEvent) => { e.stopPropagation(); };

export function LivePreview({ look, onOpen }: { look: string; onOpen: (part: string) => void }) {
  const { doc } = useDraft();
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
  useEffect(() => {
    const el = frame.current, part = look ? el?.querySelector(look) : null;
    if (el && part) el.scrollTop += part.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
  }, [look, size, w]);

  const cats = shownCats(doc, useShopCats());
  const width = size === "Phone" ? PHONE : COMPUTER;
  const { who } = doc;
  const may = { buy: who.buy !== "off", sell: who.sell !== "off", hearts: who.hearts !== "off", picture: who.picture !== "off" };
  const style = { ...lookVars(doc.look), width, zoom: w ? Math.min(1, w / width) : 1 } as CSSProperties;

  return (
    <aside className="mpa-pv" aria-label="The page with your changes">
      <header className="mpa"><b>The page with your changes</b><Tabs<"Computer" | "Phone"> label="Size" value={size} onPick={setSize} options={[["Computer", "Computer"], ["Phone", "Phone"]] as const} /></header>
      <div ref={frame} className={cn("mpa-fr", size === "Phone" && "tel")} tabIndex={0} role="group" aria-label="Preview"
        onPointerDownCapture={stop} onKeyDownCapture={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); } }} onSubmitCapture={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onClickCapture={(e) => { e.preventDefault(); e.stopPropagation(); const part = (e.target as HTMLElement).closest("[data-edit]")?.getAttribute("data-edit"); if (part) onOpen(part); }}>
        <div className="mp-theme mps" data-mps={doc.look.theme} style={style}>
          <ShopProvider value={{ open: true, ready: true, page: doc, may }}>
            <NoticeBar n={{ ...doc.notice, from: "", to: "" }} />
            <ShopHome search={<ShopSearch typed="" onType={nothing} onSearch={nothing} cat={null} onCat={nothing} cats={cats} tags={[]} topics={doc.search.topics} onTopic={nothing} onPicture={nothing} />} />
          </ShopProvider>
        </div>
      </div>
    </aside>
  );
}
