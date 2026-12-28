/**
 * Last page + bookmarks for one issue, kept on this device (plan v3.3 §4.4; logic in lib/magazine/reader/readingState).
 */
import { useCallback, useEffect, useState } from "react";
import {
  deviceStore,
  isBookmarked,
  loadReadingState,
  removeBookmark,
  saveReadingState,
  toggleBookmark,
  withLast,
  type ReadingState,
} from "@/lib/magazine/reader/readingState";

export interface ReadingStateApi {
  state: ReadingState;
  /** Bookmarked pages removed because Admin replaced the pages with a shorter version (shown once as a note). */
  removed: number[];
  setLast(page: number): void;
  toggle(page: number): boolean;
  remove(page: number): void;
  marked(page: number): boolean;
}

export function useReadingState(issueId: string | undefined, version: string | null | undefined, pageCount: number): ReadingStateApi {
  const [loaded, setLoaded] = useState(() => (issueId ? loadReadingState(deviceStore(), issueId, version ?? null, pageCount) : { state: { v: null, last: 1, bms: [] }, removed: [] }));

  useEffect(() => {
    if (issueId) setLoaded(loadReadingState(deviceStore(), issueId, version ?? null, pageCount));
  }, [issueId, version, pageCount]);

  // Other tabs (the issue page open beside the reader) follow along.
  useEffect(() => {
    if (!issueId) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === `mag.rs.${issueId}`) setLoaded(loadReadingState(deviceStore(), issueId, version ?? null, pageCount));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [issueId, version, pageCount]);

  const update = useCallback(
    (fn: (s: ReadingState) => ReadingState) => {
      setLoaded((cur) => {
        const next = fn(cur.state);
        if (issueId) saveReadingState(deviceStore(), issueId, next);
        return { state: next, removed: cur.removed };
      });
    },
    [issueId],
  );

  const state = loaded.state;
  return {
    state,
    removed: loaded.removed,
    setLast: useCallback((page: number) => update((s) => (s.last === page ? s : withLast(s, page))), [update]),
    toggle: useCallback(
      (page: number) => {
        const was = isBookmarked(state, page);
        update((s) => toggleBookmark(s, page));
        return !was;
      },
      [update, state],
    ),
    remove: useCallback((page: number) => update((s) => removeBookmark(s, page)), [update]),
    marked: useCallback((page: number) => isBookmarked(state, page), [state]),
  };
}
