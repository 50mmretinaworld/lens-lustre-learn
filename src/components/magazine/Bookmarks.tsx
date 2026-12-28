/**
 * BOOKMARKS (plan v3.3 §4.4): kept on this device, most recent first, kept between visits.
 *  · BookmarksPanel — the list: thumbnail, page number, story name, when; tap to jump, ✕ to remove.
 *  · ChooseBookmark — two pages open: "Bookmark which page?" (tap again to remove).
 */
import { Bookmark, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Bookmark as Mark } from "@/lib/magazine/reader/readingState";
import { ago } from "@/lib/magazine/reader/readingState";
import { PageThumb, ReaderPanel } from "./ReaderPanels";

interface Common {
  ratio: number;
  thumbUrl(page: number): string | null;
  storyOf(page: number): string;
  onClose(): void;
}

export function BookmarksPanel({ bookmarks, onGo, onRemove, ...c }: Common & { bookmarks: Mark[]; onGo(page: number): void; onRemove(page: number): void }) {
  return (
    <ReaderPanel title="Bookmarks" onClose={c.onClose} testId="magazine-bookmarks">
      {bookmarks.length === 0 ? (
        <p className="mz-muted">
          No bookmarks yet. Tap <Bookmark className="inline h-4 w-4 align-middle" aria-label="the bookmark button" /> or press B to bookmark a page.
          Bookmarks stay on this device for your next visit.
        </p>
      ) : (
        <>
          <p className="mz-muted">Saved on this device. Most recent first.</p>
          {bookmarks.map((b) => (
            <div key={b.p} className="mz-row">
              <PageThumb url={c.thumbUrl(b.p)} ratio={c.ratio} />
              <Button variant="ghost" className="mz-rowbtn" onClick={() => onGo(b.p)}>
                Page {b.p}
                <small>
                  {c.storyOf(b.p) ? `${c.storyOf(b.p)} · ` : ""}
                  {ago(b.t)}
                </small>
              </Button>
              <Button variant="ghost" size="icon" className="mz-ib" aria-label={`Remove bookmark for page ${b.p}`} onClick={() => onRemove(b.p)}>
                <X />
              </Button>
            </div>
          ))}
        </>
      )}
    </ReaderPanel>
  );
}

export function ChooseBookmark({ pages, marked, onToggle, ...c }: Common & { pages: number[]; marked(page: number): boolean; onToggle(page: number): void }) {
  return (
    <ReaderPanel title="Bookmark which page?" onClose={c.onClose} testId="magazine-bookmark-choose">
      <p className="mz-muted">Two pages are open. Tap the page you want to bookmark (tap again to remove).</p>
      {pages.map((p) => {
        const on = marked(p);
        return (
          <div key={p} className="mz-row">
            <PageThumb url={c.thumbUrl(p)} ratio={c.ratio} />
            <div>
              Page {p}
              <small>{c.storyOf(p)}</small>
            </div>
            <Button variant={on ? "outline" : "default"} aria-pressed={on} onClick={() => onToggle(p)}>
              {on ? "Bookmarked ✓" : "Bookmark"}
            </Button>
          </div>
        );
      })}
    </ReaderPanel>
  );
}
