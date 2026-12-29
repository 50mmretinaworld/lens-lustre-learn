/**
 * Photo Marketplace — the small parts of the photo page added on 29 Dec 2026 (works 38, 39, 51, 77; drawing "Shop: Photo page"):
 * the preview as large as the screen with zoom, Share beside the heart, the photo number with a Copy button, and the full
 * licence beside the licence choice. None of them is about paying, so the apps show them too.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Link2, Maximize2, MessageCircle, Share2, X } from "lucide-react";
import ZoomableImage from "@/components/media/ZoomableImage";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { useShop } from "@/components/marketplace/ShopFrame";
import { useIsMobile } from "@/hooks/core/use-mobile";
import { fullLicence } from "@/lib/marketplace/page";
import { photoNo } from "@/lib/marketplace/photos";
import { noSave, photoShopPath } from "@/lib/marketplace/shop";
import { publicUrl, shareLink } from "@/lib/publicUrl";
import { cn } from "@/lib/utils";
import "@/styles/mp-K.css";

/** Copies words; true when it worked. Old browsers: a hidden text box. */
export async function copyText(t: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* below */ }
  try {
    const el = document.createElement("textarea");
    el.value = t; el.setAttribute("readonly", ""); el.style.position = "fixed"; el.style.opacity = "0";
    document.body.appendChild(el); el.select();
    const ok = document.execCommand("copy");
    el.remove();
    return ok;
  } catch { return false; }
}

/** "Copied" for a moment after a copy. */
function useCopied(): [boolean, (t: string) => void] {
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 1800); return () => clearTimeout(t); }, [done]);
  return [done, (t: string) => void copyText(t).then(setDone)];
}

// ── 39 · the preview as large as the screen ─────────────────────────────────────────────────────────────────────
/** Opens on a click or a tap on the photo. Pinch, drag and double tap come from THE ONE zoomable picture; Esc or ✕ close. */
export function PreviewViewer({ src, alt, mark, onClose }: { src: string; alt: string; mark: string | null; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = prev; was?.focus?.(); };
  }, [onClose]);
  return createPortal(
    <div className="mpk-view" role="dialog" aria-modal="true" aria-label={`${alt}, full screen`} onClick={onClose} {...noSave}>
      <div className="bar" onClick={(e) => e.stopPropagation()}>
        <span>Pinch or double tap to zoom. The watermark stays.</span>
        <button ref={close} type="button" className="x" aria-label="Close full screen" onClick={onClose}><X size={24} aria-hidden /></button>
      </div>
      <div className="area">
        <ZoomableImage src={src} alt={alt} className="max-h-full max-w-full select-none object-contain" wrapperClassName="absolute inset-0"
          imgProps={{ onContextMenu: (e) => e.preventDefault() }} />
        {mark && <span aria-hidden className={cn("wm", mark)}>50mm Retina World</span>}
      </div>
    </div>,
    document.body,
  );
}

/** The words on the photo that say it opens large: "Click" with a mouse, "Tap" on a touch screen. */
export function ZoomHint() {
  return <span className="mpk-zm" aria-hidden><Maximize2 size={15} /><span className="ms">Click for full screen</span><span className="tc">Tap for full screen</span></span>;
}

// ── 51 · Share ──────────────────────────────────────────────────────────────────────────────────────────────────
const canSheet = () => {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.() || (typeof navigator !== "undefined" && typeof (navigator as { share?: unknown }).share === "function");
};

/** The Share button beside the heart, and its small menu: Copy link, WhatsApp, and the phone's own share sheet ("More apps"). */
export function ShareButton({ id, title }: { id: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [copied, copy] = useCopied();
  const url = publicUrl(photoShopPath(id));
  const box = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    menu.current?.scrollIntoView?.({ block: "nearest" }); // on a phone the menu can open under the Buy bar
    // "click", not "pointerdown": closing moves what stands below, and a press that began there (Buy) would be lost
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("click", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("click", away); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="mpk-share" ref={box}>
      <button type="button" className="sh" aria-expanded={open} aria-controls="mpk-share-menu" onClick={() => setOpen((o) => !o)}><Share2 size={17} aria-hidden />Share</button>
      {open && (
        <div ref={menu} id="mpk-share-menu" className="ins" role="group" aria-label="Share this photo">
          <b>Share this photo</b>
          <div>
            <button type="button" onClick={() => copy(url)}>{copied ? <Check size={16} aria-hidden /> : <Link2 size={16} aria-hidden />}{copied ? "Link copied" : "Copy link"}</button>
            <a href={`https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden />WhatsApp</a>
            {canSheet() && <button type="button" onClick={() => { void shareLink({ title, text: title, url }); setOpen(false); }}><Share2 size={16} aria-hidden />More apps</button>}
          </div>
          <span className="sr-only" role="status">{copied ? "Link copied" : ""}</span>
        </div>
      )}
    </div>
  );
}

// ── 77 · the photo number ───────────────────────────────────────────────────────────────────────────────────────
export function PhotoNumber({ id }: { id: string }) {
  const [copied, copy] = useCopied();
  const no = photoNo(id);
  return (
    <div className="bg-background p-3 col-span-full mpk-no">
      <dt className="text-xs text-muted-foreground">Photo number</dt>
      <dd className="mt-0.5"><b>{no}</b>
        <button type="button" aria-label={`Copy the photo number ${no}`} onClick={() => copy(no)}>{copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}{copied ? "Copied" : "Copy"}</button>
        <span className="sr-only" role="status">{copied ? "Copied" : ""}</span>
      </dd>
    </div>
  );
}

// ── 38 · the full licence ───────────────────────────────────────────────────────────────────────────────────────
/** "Read the full licence" beside the licence choice: the whole text of the chosen licence, the same words an order keeps. */
export function FullLicence({ pick }: { pick: "std" | "ext" }) {
  const { page: { lic } } = useShop();
  const [open, setOpen] = useState(false);
  const [k, setK] = useState(pick);
  const mobile = useIsMobile();
  const l = lic[k], licTitle = (x: "std" | "ext") => lic[x].name; // a licence, not a person
  return (
    <>
      <p className="mpk-full"><button type="button" onClick={() => { setK(pick); setOpen(true); }}>Read the full licence</button></p>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side={mobile ? "bottom" : "right"} className={cn(MP_THEME, "mpk-lic overflow-y-auto", mobile ? "max-h-[85dvh] rounded-t-2xl pb-[calc(1.25rem+var(--safe-bottom))]" : "w-full sm:max-w-lg")}>
          <SheetHeader className="text-left">
            <SheetTitle>{licTitle(k)} licence</SheetTitle>
            <SheetDescription>{l.line}</SheetDescription>
          </SheetHeader>
          <div className="mps mpk-lictabs" role="group" aria-label="Licence">
            {(["std", "ext"] as const).map((x) => <button key={x} type="button" aria-pressed={k === x} className={k === x ? "now" : undefined} onClick={() => setK(x)}>{licTitle(x)}</button>)}
          </div>
          <div className="mpk-lictext">{fullLicence(l, k)}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}
