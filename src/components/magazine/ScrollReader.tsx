/**
 * SCROLL VIEW — pages one under another, like reading a PDF, no animation (plan v3.3 §4.3).
 * Chosen automatically for people who switch animations off, and whenever the page-turn engine has a problem.
 * Every page has its own bookmark and zoom buttons. Pictures load only when near the screen.
 */
import OptimizedImage from "@/components/OptimizedImage";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Bookmark, ZoomIn } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ScrollReaderHandle {
  goTo(page: number, smooth?: boolean): void;
}

interface Props {
  pageCount: number;
  pageUrl(page: number, size: "l" | "m"): string | null;
  /** Width of one page on screen, CSS px. */
  width: number;
  ratio: number;
  size: "l" | "m";
  startPage: number;
  marked(page: number): boolean;
  onPage(page: number): void;
  onBookmark(page: number): void;
  onZoom(page: number): void;
  storyOf(page: number): string;
}

const ScrollReader = forwardRef<ScrollReaderHandle, Props>(function ScrollReader(p, ref) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<Set<number>>(() => new Set([p.startPage, p.startPage + 1]));
  const scrolling = useRef(false);
  const cur = useRef(p.startPage);
  const cb = useRef(p);
  cb.current = p;
  const h = Math.round(p.width / p.ratio);

  useImperativeHandle(ref, () => ({
    goTo(page: number, smooth = false) {
      const el = boxRef.current?.querySelector<HTMLElement>(`[data-page="${page}"]`);
      if (!el) return;
      cur.current = page;
      scrolling.current = true;
      el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
      window.setTimeout(() => (scrolling.current = false), 700);
      cb.current.onPage(page);
    },
  }));

  // Pictures draw only when the page is near the screen.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const io = new IntersectionObserver(
      (ents) => {
        const add = ents.filter((e) => e.isIntersecting).map((e) => Number((e.target as HTMLElement).dataset.page));
        if (add.length) setNear((s) => (add.every((n) => s.has(n)) ? s : new Set([...s, ...add])));
      },
      { root: box, rootMargin: "900px 0px" },
    );
    box.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [p.pageCount, h]);

  // Open at the start page.
  useEffect(() => {
    const el = boxRef.current?.querySelector<HTMLElement>(`[data-page="${cb.current.startPage}"]`);
    el?.scrollIntoView({ block: "start" });
  }, []);

  // The page whose top passed a third of the screen is the current page.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let tick = false;
    const onScroll = () => {
      if (scrolling.current || tick) return;
      tick = true;
      requestAnimationFrame(() => {
        tick = false;
        const mark = box.scrollTop + box.clientHeight * 0.35;
        let page = 1;
        box.querySelectorAll<HTMLElement>("[data-page]").forEach((el) => {
          if (el.offsetTop <= mark) page = Number(el.dataset.page);
        });
        if (page !== cur.current) {
          cur.current = page;
          cb.current.onPage(page);
        }
      });
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => box.removeEventListener("scroll", onScroll);
  }, []);

  const pages = Array.from({ length: p.pageCount }, (_, i) => i + 1);
  return (
    <div ref={boxRef} className="mz-scroll" data-testid="magazine-scroll">
      {pages.map((n) => {
        const on = p.marked(n);
        const url = near.has(n) ? p.pageUrl(n, p.size) : null;
        return (
          <div key={n} className="mz-sp" data-page={n} style={{ width: p.width, height: h }}>
            {url && <OptimizedImage src={url} alt={`Page ${n}${p.storyOf(n) ? `: ${p.storyOf(n)}` : ""}`} loading="eager" />}
            <span className="mz-pnum">Page {n}</span>
            <div className="mz-ptools">
              <Button
                variant="ghost"
                size="icon"
                className="mz-ib"
                aria-pressed={on}
                aria-label={on ? `Remove bookmark from page ${n}` : `Bookmark page ${n}`}
                title={on ? `Remove bookmark from page ${n}` : `Bookmark page ${n}`}
                onClick={() => p.onBookmark(n)}
              >
                <Bookmark />
              </Button>
              <Button variant="ghost" size="icon" className="mz-ib" aria-label={`Zoom page ${n}`} title={`Zoom page ${n}`} onClick={() => p.onZoom(n)}>
                <ZoomIn />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
});

export default ScrollReader;
