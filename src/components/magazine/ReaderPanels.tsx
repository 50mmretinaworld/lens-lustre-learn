/**
 * The reader's side panels (Owner-approved preview): All pages, Search this issue, Reading view, and the phone's
 * ⋯ More menu. Bookmarks, Text view and Zoom have their own files.
 */
import OptimizedImage from "@/components/OptimizedImage";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bookmark, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { searchPages, type SearchablePage } from "@/lib/magazine/reader/search";
import { ratioStyle } from "./IssueCover";

export type ReaderView = "book" | "single" | "scroll";

export const VIEWS: Record<ReaderView, [string, string]> = {
  book: ["Book", "Two pages side by side with a real page turn — like holding the magazine."],
  single: ["Single page", "One page at a time with a real page turn — easiest on small screens."],
  scroll: ["Scroll", "Pages one under another, like reading a PDF. No animation."],
};

export function ReaderPanel({
  title,
  wide,
  onClose,
  children,
  className,
  testId,
}: {
  title: string;
  wide?: boolean;
  onClose(): void;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus(), []);
  return (
    <div className={cn("mz-panel", wide && "mz-wide", className)} role="dialog" aria-label={title} data-testid={testId}>
      <header>
        <b>{title}</b>
        <Button ref={closeRef} variant="ghost" size="icon" className="mz-ib" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="mz-body">{children}</div>
    </div>
  );
}

/** A small page picture (thumbnail copy). */
export function PageThumb({ url, ratio, className }: { url: string | null; ratio: number; className?: string }) {
  return (
    <span className={cn("mz-thumb block", className)} style={ratioStyle(ratio)}>
      {url && <OptimizedImage src={url} alt="" />}
    </span>
  );
}

export function ThumbsPanel({
  pageCount,
  ratio,
  thumbUrl,
  visible,
  marked,
  onGo,
  onClose,
}: {
  pageCount: number;
  ratio: number;
  thumbUrl(page: number): string | null;
  visible: number[];
  marked(page: number): boolean;
  onGo(page: number): void;
  onClose(): void;
}) {
  return (
    <ReaderPanel title="All pages" wide onClose={onClose} testId="magazine-thumbs">
      <div className="mz-tgrid">
        {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
          <Button
            key={n}
            variant="ghost"
            className={cn("mz-tbtn", visible.includes(n) && "mz-cur")}
            aria-label={`Go to page ${n}${marked(n) ? ", bookmarked" : ""}`}
            aria-current={visible.includes(n) ? "page" : undefined}
            onClick={() => onGo(n)}
          >
            <PageThumb url={thumbUrl(n)} ratio={ratio} className="w-full" />
            <span className="inline-flex items-center gap-1">
              {n}
              {marked(n) && <Bookmark className="h-3 w-3" aria-hidden="true" />}
            </span>
          </Button>
        ))}
      </div>
    </ReaderPanel>
  );
}

export function SearchPanel({ pages, onGo, onClose }: { pages: SearchablePage[]; onGo(page: number): void; onClose(): void }) {
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, []);
  const hits = searchPages(pages, q);
  return (
    <ReaderPanel title="Search this issue" onClose={onClose} testId="magazine-search">
      <input
        ref={inputRef}
        className="mz-input"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search words, places, photographers"
        aria-label="Search this issue"
        autoComplete="off"
      />
      <div className="mz-hits" aria-live="polite">
        {hits === null ? (
          <p className="mz-muted">Type at least 2 letters. Searches the text of every page, photo descriptions and story names.</p>
        ) : hits.length === 0 ? (
          <p className="mz-muted">No page contains &ldquo;{q.trim()}&rdquo;.</p>
        ) : (
          <>
            <p className="mz-muted">
              {hits.length} page{hits.length > 1 ? "s" : ""}
            </p>
            {hits.map((h) => (
              <Button key={h.page} variant="ghost" className="mz-opt-btn" onClick={() => onGo(h.page)}>
                <b>
                  Page {h.page}
                  {h.story ? ` · ${h.story}` : ""}
                </b>
                <small>
                  {h.before}
                  <mark>{h.match}</mark>
                  {h.after}
                </small>
              </Button>
            ))}
          </>
        )}
      </div>
    </ReaderPanel>
  );
}

export function ViewPanel({ view, onView, onClose }: { view: ReaderView; onView(v: ReaderView): void; onClose(): void }) {
  return (
    <ReaderPanel title="Reading view" onClose={onClose} testId="magazine-view">
      {(Object.keys(VIEWS) as ReaderView[]).map((k) => (
        <Button key={k} variant="ghost" className="mz-opt-btn" aria-pressed={view === k} onClick={() => onView(k)}>
          <b>
            {VIEWS[k][0]}
            {view === k ? " ✓" : ""}
          </b>
          <small>{VIEWS[k][1]}</small>
        </Button>
      ))}
      <p className="mz-muted">Your choice is remembered on this device.</p>
    </ReaderPanel>
  );
}

export interface MoreItem {
  icon: ReactNode;
  label: string;
  onClick(): void;
}

export function MorePanel({ items, onClose }: { items: MoreItem[]; onClose(): void }) {
  return (
    <ReaderPanel title="More" onClose={onClose} className="mz-sheet" testId="magazine-more">
      {items.map((it) => (
        <Button key={it.label} variant="ghost" className="mz-opt-btn mz-flex" onClick={it.onClick}>
          {it.icon}
          <span className="font-semibold">{it.label}</span>
        </Button>
      ))}
    </ReaderPanel>
  );
}
