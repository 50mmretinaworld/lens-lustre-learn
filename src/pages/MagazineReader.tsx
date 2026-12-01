/**
 * BOOK READER — /magazine/<slug>/read (plan v3.3 §4.3–4.8, §10.4; Owner-approved clickable preview
 * _control/tools/magazine-preview is the reference: its behaviour is ported here, not re-invented).
 *
 *  · Full screen, a dark reading room; real page turn (FlipBook) in Book (two facing pages on a computer /
 *    sideways screen) and Single page views; Scroll view (ScrollReader) for people who switch animations off and
 *    whenever the page-turn engine fails. The view is chosen on the "Read now" card or with the book button and
 *    remembered on the device.
 *  · Toolbar (hides while reading): back · "5 / 48" slider + progress "35% · about 6 min left" · All pages ·
 *    Bookmark (asks which page when two are open) · Bookmarks · Zoom (‹ › stays zoomed) · Magnifier · Search ·
 *    Text view · Full screen · ♪ music · page sound · reading view. On phones the extras live in ⋯ More.
 *  · Phone must-fix (§4.8): pinch zooms the page, a swipe ANYWHERE turns it, the page fills the visible screen
 *    (visual viewport) upright and sideways, laid out again on every resize / rotation.
 *  · Last page and bookmarks are kept on this device. The screen stays on while the book is open.
 *  · Music only after the "Read now" tap, 3 s fade-in; page sound separate and off by default.
 *  · Every 2 minutes and on tab return the issue is re-checked; unpublished → "This issue is no longer available".
 *  · Keys: ← → turn, B bookmark, T text view, M magnifier (+ / − strength), / or Ctrl+F search, Esc closes.
 *  · Not in search results (noindex); the issue page is the page Google lists.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlignLeft,
  Bookmark,
  BookMarked,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Loader2,
  Maximize,
  MoreHorizontal,
  Music,
  ScanSearch,
  Search,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from "lucide-react";
import PageSEO from "@/components/PageSEO";
import NotFound from "@/pages/NotFound";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mediaUrlFor } from "@/lib/media/postMediaRead";
import { rowForPage } from "@/lib/magazine/describe";
import { bookSlots, bookmarkAction, pageLabel, slotOfPage, spreadSlots, visiblePages } from "@/lib/magazine/reader/spreads";
import { fitBook, pickPageSize, showsTwoPages, visibleArea, BAR_TOP, type Area } from "@/lib/magazine/reader/fit";
import { pageMinutes, progressAt, progressWords } from "@/lib/magazine/reader/progress";
import { deviceStore, readPref, writePref } from "@/lib/magazine/reader/readingState";
import { magazineKeys, useIssueLiveCheck, useMagazineIssue, useMagazinePages, type PublicIssue, type PublicPage } from "@/hooks/magazine/useMagazine";
import { useReadingState } from "@/hooks/magazine/useReadingState";
import FlipBook, { type FlipBookHandle } from "@/components/magazine/FlipBook";
import ScrollReader, { type ScrollReaderHandle } from "@/components/magazine/ScrollReader";
import TextView from "@/components/magazine/TextView";
import ZoomViewer from "@/components/magazine/ZoomViewer";
import Magnifier, { readMagLevel, stepMagLevel } from "@/components/magazine/Magnifier";
import { BookmarksPanel, ChooseBookmark } from "@/components/magazine/Bookmarks";
import { MorePanel, SearchPanel, ThumbsPanel, ViewPanel, VIEWS, type ReaderView } from "@/components/magazine/ReaderPanels";
import { issueRatio } from "@/components/magazine/IssueCover";
import { useReaderAudio } from "@/components/magazine/readerAudio";
import "@/components/magazine/magazine.css";

/** Placed inline (not only in the lazy stylesheet) so the first measurement already sees the reader where it will be. */
const ROOM = { position: "fixed", left: 0, right: 0, top: "var(--safe-top, 0px)" } as const;
const isView = (v: unknown): v is ReaderView => v === "book" || v === "single" || v === "scroll";
const prefersReduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The visible screen, kept current through resizes, turns and the browser's own bars (§4.8). */
function useVisibleArea(ref: RefObject<HTMLElement | null>): Area {
  const [area, setArea] = useState<Area>(() => visibleArea());
  useEffect(() => {
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const v = visibleArea();
        // The reader starts below the iPhone app's status strip (app-ios --safe-top); the rest is ours.
        const top = ref.current ? Math.max(0, ref.current.getBoundingClientRect().top - (window.visualViewport?.offsetTop ?? 0)) : 0;
        const next = { width: Math.round(v.width), height: Math.round(Math.max(240, v.height - top)) };
        setArea((a) => (a.width === next.width && a.height === next.height ? a : next));
      });
    };
    update();
    const vv = window.visualViewport;
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
    };
  }, [ref]);
  return area;
}

/** Keep the screen on while the book is open (where the browser allows it). */
function useWakeLock() {
  useEffect(() => {
    type Lock = { release(): Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<Lock> } };
    let lock: Lock | null = null;
    let gone = false;
    const take = async () => {
      try {
        if (nav.wakeLock && !lock && !document.hidden) {
          const l = await nav.wakeLock.request("screen");
          if (gone) void l.release().catch(() => {});
          else lock = l;
        }
      } catch {
        lock = null;
      }
    };
    const onVis = () => {
      if (!document.hidden) {
        lock = null;
        void take();
      }
    };
    void take();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release().catch(() => {});
    };
  }, []);
}

type Panel = null | "thumbs" | "bookmarks" | "choose" | "search" | "view" | "text" | "more";

function Reader({ issue, pages }: { issue: PublicIssue; pages: PublicPage[] }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const rootRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<FlipBookHandle>(null);
  const scrollRef = useRef<ScrollReaderHandle>(null);
  const area = useVisibleArea(rootRef);
  useWakeLock();

  const n = pages.length;
  const slots = useMemo(() => bookSlots(n), [n]);
  const byNo = useMemo(() => new Map(pages.map((p) => [p.page_no, p])), [pages]);
  const ratio = issueRatio(issue);
  const pageW = issue.page_w ?? pages[0]?.width ?? 900;
  const pageH = issue.page_h ?? pages[0]?.height ?? 1230;
  const storyOf = useCallback((p: number) => rowForPage(issue.contents, p)?.title ?? "", [issue.contents]);
  const pageUrl = useCallback((p: number, size: "l" | "m") => {
    const pg = byNo.get(p);
    return pg ? mediaUrlFor(size === "l" ? pg.key_l : pg.key_m) : null;
  }, [byNo]);
  const thumbUrl = useCallback((p: number) => mediaUrlFor(byNo.get(p)?.key_s), [byNo]);
  const textPages = useMemo(() => pages.map((p) => ({ page: p.page_no, story: storyOf(p.page_no), text: p.text, description: p.description })), [pages, storyOf]);
  const minutes = useMemo(() => pages.map((p) => pageMinutes(p.text)), [pages]);

  const rs = useReadingState(issue.id, issue.live_version, n);
  const live = useIssueLiveCheck(issue);
  const audio = useReaderAudio(mediaUrlFor(issue.music_key), issue.music_volume);
  const stopAudio = audio.stop;

  /* ---------- where to open ---------- */
  const asked = Math.trunc(Number(params.get("page")));
  const askedPage = asked >= 1 && asked <= n ? asked : null;
  const [startPage] = useState(() => askedPage ?? Math.min(Math.max(1, rs.state.last), Math.max(1, n)));

  /* ---------- view ---------- */
  const reduceMotion = useMemo(prefersReduced, []);
  const [view, setViewState] = useState<ReaderView>(() => readPref(deviceStore(), "view", reduceMotion ? "scroll" : "book", isView));
  const [engineFailed, setEngineFailed] = useState(false);
  const effView: ReaderView = engineFailed ? "scroll" : view;
  const isScroll = effView === "scroll";
  const two = !isScroll && showsTwoPages(effView, area);
  const fit = useMemo(() => fitBook(area, ratio, two), [area, ratio, two]);

  /* ---------- where we are ---------- */
  const [slot, setSlot] = useState(() => slotOfPage(slots, startPage));
  const [scrollPage, setScrollPage] = useState(startPage);
  const visible = isScroll ? [scrollPage] : visiblePages(slots, slot, two);
  const firstVisible = visible[0] ?? 1;
  const lastVisible = visible[visible.length - 1] ?? 1;
  const progress = progressAt(lastVisible, minutes);

  /* ---------- bars, panels, notices ---------- */
  const [panel, setPanel] = useState<Panel>(null);
  const [zoomPage, setZoomPage] = useState<number | null>(null);
  const [magOn, setMagOn] = useState(false);
  const [magK, setMagK] = useState(readMagLevel);
  const [started, setStarted] = useState(false);
  const [idle, setIdle] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [slider, setSlider] = useState<number | null>(null);
  const idleTimer = useRef(0);
  const noticeTimer = useRef(0);
  const busy = panel !== null || zoomPage !== null || !started;

  const say = useCallback((t: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice(t);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 3200);
  }, []);

  const wake = useCallback(() => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 3500);
  }, []);
  const hideBars = fit.overlayBars && !isScroll;
  useEffect(() => {
    if (busy) {
      window.clearTimeout(idleTimer.current);
      setIdle(false);
    } else if (hideBars) {
      // Phones and sideways tablets: the bars float over the page, so they are hidden while reading (tap shows them).
      window.clearTimeout(idleTimer.current);
      setIdle(true);
    } else wake();
  }, [busy, wake, hideBars]);
  useEffect(() => () => window.clearTimeout(idleTimer.current), []);

  /* ---------- turning ---------- */
  const lastSlotRef = useRef<number | null>(null);
  const onSlot = useCallback(
    (s: number) => {
      setSlot(s);
      const v = visiblePages(slots, s, two);
      const p = v[0] ?? 1;
      rs.setLast(p);
      setSaid(`Page ${v.join(" and ")} of ${n}.${storyOf(p) ? ` ${storyOf(p)}.` : ""}`);
      if (lastSlotRef.current !== null && lastSlotRef.current !== s) audio.rustle();
      lastSlotRef.current = s;
    },
    [slots, two, n, storyOf, rs, audio],
  );
  const onScrollPage = useCallback(
    (p: number) => {
      setScrollPage(p);
      rs.setLast(p);
      setSaid(`Page ${p} of ${n}.`);
    },
    [rs, n],
  );

  const goTo = useCallback(
    (p: number, animate = false) => {
      const page = Math.max(1, Math.min(n, p));
      if (isScroll) scrollRef.current?.goTo(page, animate);
      else flipRef.current?.turnTo(slotOfPage(slots, page), animate);
    },
    [isScroll, n, slots],
  );
  const next = useCallback(() => (isScroll ? goTo(scrollPage + 1, true) : flipRef.current?.next()), [isScroll, goTo, scrollPage]);
  const prev = useCallback(() => (isScroll ? goTo(scrollPage - 1, true) : flipRef.current?.prev()), [isScroll, goTo, scrollPage]);

  // Switching between Book / Single page / Scroll keeps the page.
  const keepPage = useRef(firstVisible);
  keepPage.current = firstVisible;
  const setView = useCallback(
    (v: ReaderView) => {
      if (v === view) return;
      writePref(deviceStore(), "view", v);
      setScrollPage(keepPage.current);
      setSlot(slotOfPage(slots, keepPage.current));
      setViewState(v);
      setEngineFailed(false);
      say(`${VIEWS[v][0]} view`);
    },
    [view, slots, say],
  );
  const onEngineFailed = useCallback(() => {
    setScrollPage(keepPage.current);
    setEngineFailed(true);
    say("Page turn could not load — showing Scroll view");
  }, [say]);

  /* ---------- bookmarks ---------- */
  const bookmark = useCallback(() => {
    const a = bookmarkAction(visible);
    if (a.kind === "toggle") {
      const on = rs.toggle(a.page);
      say(on ? `Page ${a.page} bookmarked` : "Bookmark removed");
    } else if (a.kind === "choose") setPanel("choose");
  }, [visible, rs, say]);
  const anyMarked = visible.some((p) => rs.marked(p));

  /* ---------- open / close ---------- */
  const startReading = (fromStart: boolean) => {
    setStarted(true);
    audio.start();
    if (fromStart) goTo(1);
  };
  const close = useCallback(() => {
    audio.stop();
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate(`/magazine/${issue.slug}`);
  }, [audio, navigate, issue.slug]);
  const fullScreen = () => {
    const el = rootRef.current;
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    else if (el?.requestFullscreen) void el.requestFullscreen().catch(() => say("Full screen is not available here"));
    else say("Full screen is not available here");
  };

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Admin published new pages while the book is open: load them (bookmarks past the new end are dropped).
  useEffect(() => {
    if (live === "replaced") {
      void qc.invalidateQueries({ queryKey: magazineKeys.issue(issue.slug) });
      say("This issue was updated");
    }
    if (live === "gone") stopAudio();
  }, [live, qc, issue.slug, say, stopAudio]);
  useEffect(() => {
    if (rs.removed.length) say(`Bookmarks past page ${n} were removed — this issue now has ${n} pages`);
  }, [rs.removed, n, say]);

  /* ---------- keys ---------- */
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) {
      if (e.key === "Escape") {
        setPanel(null);
        e.preventDefault();
      }
      return;
    }
    wake();
    if (zoomPage !== null) {
      if (e.key === "ArrowRight" && zoomPage < n) setZoomPage(zoomPage + 1);
      else if (e.key === "ArrowLeft" && zoomPage > 1) setZoomPage(zoomPage - 1);
      else if (e.key === "Escape") closeZoom();
      else return;
      e.preventDefault();
      return;
    }
    if (!started) return;
    if (magOn && (e.key === "+" || e.key === "=")) setMagK((k) => stepMagLevel(k, 1));
    else if (magOn && (e.key === "-" || e.key === "_")) setMagK((k) => stepMagLevel(k, -1));
    else if (e.key === "m" || e.key === "M") toggleMag();
    else if (e.key === "/" || ((e.ctrlKey || e.metaKey) && (e.key === "f" || e.key === "F"))) setPanel("search");
    else if (e.key === "Escape") {
      if (panel) setPanel(null);
      else if (magOn) setMagOn(false);
      else close();
    } else if (e.key === "ArrowRight") next();
    else if (e.key === "ArrowLeft") prev();
    else if ((e.key === "b" || e.key === "B") && !e.ctrlKey && !e.metaKey) bookmark();
    else if ((e.key === "t" || e.key === "T") && !e.ctrlKey && !e.metaKey) setPanel("text");
    else if (e.key === "Tab") {
      // Focus stays inside the reader.
      const f = [...(rootRef.current?.querySelectorAll<HTMLElement>("button, input, [href]") ?? [])].filter((x) => x.offsetParent !== null && !(x as HTMLButtonElement).disabled);
      if (!f.length) return;
      const a = f[0];
      const z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) z.focus();
      else if (!e.shiftKey && document.activeElement === z) a.focus();
      else return;
    } else return;
    e.preventDefault();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const toggleMag = () => {
    setPanel(null);
    setMagOn((m) => !m);
  };
  const openZoom = (p?: number) => {
    setPanel(null);
    setMagOn(false);
    setZoomPage(p ?? firstVisible);
  };
  const closeZoom = () => {
    const p = zoomPage;
    setZoomPage(null);
    if (p) goTo(p);
  };
  const goAndClose = (p: number) => {
    setPanel(null);
    goTo(p);
  };

  const showFold = two && spreadSlots(slot, slots.length, true).length === 2;
  const scrollW = Math.max(160, Math.min(area.width - 16, 760));
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const zoomLabel = visible.length === 2 ? `Zoom page ${visible[0]} or ${visible[1]}` : "Zoom this page";
  const bmLabel = visible.length === 2 ? `Bookmark page ${visible[0]} or ${visible[1]} (B)` : anyMarked ? "Remove bookmark (B)" : "Bookmark this page (B)";
  // The title line is the issue TITLE; the issue name (and number) is the smaller second line.
  const sub = issue.issue_number != null ? `${issue.issue_label} · Issue ${issue.issue_number}` : issue.issue_label;

  if (live === "gone") {
    return (
      <div ref={rootRef} className="mz-reader" style={{ ...ROOM, height: area.height }} role="dialog" aria-modal="true" aria-label="Magazine reader">
        <div className="mz-gone" role="alert">
          <div className="grid max-w-sm gap-4">
            <b className="mz-display text-2xl">This issue is no longer available</b>
            <span className="mz-muted">The editors have taken it down. Other issues are in the magazine library.</span>
            <Button onClick={() => navigate("/magazine", { replace: true })}>Back to the magazine</Button>
          </div>
        </div>
      </div>
    );
  }

  const moreItems = [
    { icon: <LayoutGrid />, label: "All pages", onClick: () => setPanel("thumbs") },
    { icon: <BookOpen />, label: `Reading view: ${VIEWS[effView][0]}`, onClick: () => setPanel("view") },
    { icon: <BookMarked />, label: `Bookmarks (${rs.state.bms.length})`, onClick: () => setPanel("bookmarks") },
    { icon: <Search />, label: "Search this issue", onClick: () => setPanel("search") },
    { icon: <ScanSearch />, label: magOn ? "Magnifier: on — tap to turn off" : "Magnifier (drag your finger over the page)", onClick: toggleMag },
    ...visible.map((p) => ({ icon: <ZoomIn />, label: `Zoom page ${p}`, onClick: () => openZoom(p) })),
    { icon: <AlignLeft />, label: "Text view", onClick: () => setPanel("text") },
    { icon: <Maximize />, label: "Full screen", onClick: () => (setPanel(null), fullScreen()) },
    {
      icon: audio.pageSoundOn ? <Volume2 /> : <VolumeX />,
      label: `Page-turn sound: ${audio.pageSoundOn ? "on" : "off"}`,
      onClick: () => {
        setPanel(null);
        audio.togglePageSound();
        say(`Page-turn sound ${audio.pageSoundOn ? "off" : "on"}`);
      },
    },
  ];

  return (
    <div
      ref={rootRef}
      className={cn("mz-reader", (fit.overlayBars || isScroll) && "mz-overlay", idle && "mz-idle")}
      style={{ ...ROOM, height: area.height }}
      role="dialog"
      aria-modal="true"
      aria-label={`${issue.issue_label} · ${issue.title} — magazine reader`}
      data-testid="magazine-reader"
      onPointerMove={(e) => e.pointerType === "mouse" && wake()}
      onPointerDown={(e) => e.pointerType !== "mouse" && (isScroll || !idle) && wake()}
    >
      <PageSEO title={`${issue.issue_label} — ${issue.title}`} noindex />

      {/* the book or the scroll of pages */}
      {isScroll ? (
        <ScrollReader
          ref={scrollRef}
          pageCount={n}
          pageUrl={pageUrl}
          width={scrollW}
          ratio={ratio}
          size={pickPageSize(scrollW, dpr, pageW, pageH)}
          startPage={scrollPage}
          marked={rs.marked}
          onPage={onScrollPage}
          onBookmark={(p) => say(rs.toggle(p) ? `Page ${p} bookmarked` : "Bookmark removed")}
          onZoom={openZoom}
          storyOf={storyOf}
        />
      ) : (
        <FlipBook
          ref={flipRef}
          slots={slots}
          pageUrl={pageUrl}
          pageW={pageW}
          pageH={pageH}
          fit={fit}
          startSlot={slot}
          showFold={showFold}
          reduceMotion={reduceMotion}
          onSlot={onSlot}
          onFailed={onEngineFailed}
          // A finger tap shows / hides the bars; the mouse already shows them by moving, so a click only keeps them.
          onTap={(kind) => (kind === "mouse" || idle ? wake() : setIdle(true))}
        />
      )}

      {/* top bar */}
      <div className="mz-bar mz-top" role="toolbar" aria-label="Reader tools">
        <Button variant="ghost" size="icon" className="mz-ib" aria-label="Close reader" title="Close (Esc)" onClick={close}>
          <X />
        </Button>
        <div className="mz-title">
          <b>
            {issue.title}
          </b>
          <span>{audio.hasMusic && audio.musicOn && issue.music_title ? `${sub} · ♪ ${issue.music_title}` : sub}</span>
        </div>
        {audio.hasMusic && (
          <Button
            variant="ghost"
            size="icon"
            className="mz-ib"
            aria-pressed={audio.musicOn}
            aria-label={audio.musicOn ? "Music on — tap to mute" : "Music off — tap to play"}
            title={audio.musicOn ? "Music on — tap to mute" : "Music off — tap to play"}
            onClick={audio.toggleMusic}
          >
            <Music />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-pressed={audio.pageSoundOn} aria-label="Page-turn sound" title="Page-turn sound (off by default)" onClick={audio.togglePageSound}>
          {audio.pageSoundOn ? <Volume2 /> : <VolumeX />}
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib" aria-pressed={anyMarked} aria-label={bmLabel} title={bmLabel} onClick={bookmark} data-testid="magazine-bookmark">
          <Bookmark />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-label="Bookmarks" title="Bookmarks" onClick={() => setPanel("bookmarks")}>
          <BookMarked />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-label="All pages" title="All pages" onClick={() => setPanel("thumbs")}>
          <LayoutGrid />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-label="Text view" title="Text view (T)" onClick={() => setPanel("text")}>
          <AlignLeft />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-label={`Reading view: ${VIEWS[effView][0]}`} title={`Reading view: ${VIEWS[effView][0]}`} onClick={() => setPanel("view")}>
          <BookOpen />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-label="Search this issue" title="Search this issue (/)" onClick={() => setPanel("search")}>
          <Search />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-pressed={magOn} aria-label="Magnifier" title="Magnifier (M)" onClick={toggleMag}>
          <ScanSearch />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-label={zoomLabel} title={zoomLabel} onClick={() => openZoom()}>
          <ZoomIn />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-opt" aria-label="Full screen" title="Full screen" onClick={fullScreen}>
          <Maximize />
        </Button>
        <Button variant="ghost" size="icon" className="mz-ib mz-more" aria-label="More: search, magnifier, zoom, text view, full screen, page sound" title="More" onClick={() => setPanel("more")}>
          <MoreHorizontal />
        </Button>
      </div>

      {/* bottom bar */}
      <div className="mz-bar mz-bottom">
        <Button variant="ghost" size="icon" className="mz-ib" aria-label="Previous page" title="Previous (←)" onClick={prev} disabled={firstVisible <= 1}>
          <ChevronLeft />
        </Button>
        <input
          type="range"
          className="mz-range"
          min={1}
          max={Math.max(1, n)}
          value={slider ?? firstVisible}
          aria-label="Go to page"
          aria-valuetext={`Page ${slider ?? firstVisible} of ${n}`}
          onChange={(e) => setSlider(Number(e.target.value))}
          onPointerUp={() => {
            if (slider != null) goTo(slider);
            setSlider(null);
          }}
          onKeyUp={() => {
            if (slider != null) goTo(slider);
            setSlider(null);
          }}
        />
        <span className="mz-pn">{slider != null ? `${slider} / ${n}` : pageLabel(visible, n)}</span>
        <span className="mz-prog">
          {progress.pct}%<span className="mz-long"> · {progressWords(progress)}</span>
        </span>
        <Button variant="ghost" size="icon" className="mz-ib" aria-label="Next page" title="Next (→)" onClick={next} disabled={lastVisible >= n}>
          <ChevronRight />
        </Button>
      </div>

      {magOn && started && (
        <Magnifier
          level={magK}
          onLevel={setMagK}
          onOff={() => setMagOn(false)}
          sharpUrl={(p) => pageUrl(p, "l")}
          onScroll={(dy) => rootRef.current?.querySelector(".mz-scroll")?.scrollBy(0, dy)}
        />
      )}

      {panel === "thumbs" && <ThumbsPanel pageCount={n} ratio={ratio} thumbUrl={thumbUrl} visible={visible} marked={rs.marked} onGo={goAndClose} onClose={() => setPanel(null)} />}
      {panel === "bookmarks" && (
        <BookmarksPanel bookmarks={rs.state.bms} ratio={ratio} thumbUrl={thumbUrl} storyOf={storyOf} onGo={goAndClose} onRemove={rs.remove} onClose={() => setPanel(null)} />
      )}
      {panel === "choose" && (
        <ChooseBookmark pages={visible} marked={rs.marked} onToggle={(p) => void rs.toggle(p)} ratio={ratio} thumbUrl={thumbUrl} storyOf={storyOf} onClose={() => setPanel(null)} />
      )}
      {panel === "search" && <SearchPanel pages={textPages} onGo={goAndClose} onClose={() => setPanel(null)} />}
      {panel === "view" && <ViewPanel view={effView} onView={setView} onClose={() => setPanel(null)} />}
      {panel === "text" && <TextView pages={textPages} contents={issue.contents} currentPage={firstVisible} onGo={goAndClose} onClose={() => setPanel(null)} />}
      {panel === "more" && <MorePanel items={moreItems} onClose={() => setPanel(null)} />}

      {zoomPage !== null && (
        <ZoomViewer page={zoomPage} pageCount={n} url={pageUrl(zoomPage, "l")} story={storyOf(zoomPage)} onPage={(p) => (setZoomPage(p), rs.setLast(p), audio.rustle())} onClose={closeZoom} />
      )}

      {!started && (
        <div className="mz-start" data-testid="magazine-start">
          <div className="mz-in">
            <b className="mz-display text-2xl">{issue.title}</b>
            <span className="mz-muted" style={{ fontSize: 14 }}>
              {askedPage ? `Opens on page ${askedPage}.` : startPage > 1 ? `You stopped on page ${startPage}.` : "Choose how you like to read. You can change it any time with the book button at the top."}
            </span>
            <span className="mz-muted">Read as</span>
            <div className="mz-seg" role="group" aria-label="Reading view">
              {(Object.keys(VIEWS) as ReaderView[]).map((k) => (
                <Button key={k} variant="ghost" aria-pressed={view === k} onClick={() => setView(k)}>
                  {VIEWS[k][0]}
                </Button>
              ))}
            </div>
            <span className="mz-muted" style={{ minHeight: "2.6em" }}>
              {VIEWS[view][1]}
            </span>
            <Button autoFocus onClick={() => startReading(false)} data-testid="magazine-go">
              <BookOpen /> {askedPage ? `Open page ${askedPage}` : startPage > 1 ? `Continue from page ${startPage}` : "Read now"}
            </Button>
            {!askedPage && startPage > 1 && (
              <Button variant="outline" className="mz-ghost-out" onClick={() => startReading(true)}>
                Start from the beginning
              </Button>
            )}
            {audio.hasMusic && <span className="mz-muted text-xs">Soft music plays while you read; ♪ turns it off.</span>}
          </div>
        </div>
      )}

      {notice && (
        <div className="mz-notice" role="status" style={{ top: fit.overlayBars || isScroll ? BAR_TOP + 8 : 8 }}>
          {notice}
        </div>
      )}
      <div className="mz-sr" aria-live="polite">
        {said}
      </div>
    </div>
  );
}

export default function MagazineReader() {
  const { slug } = useParams<{ slug: string }>();
  const issueQ = useMagazineIssue(slug);
  const issue = issueQ.data ?? null;
  const pagesQ = useMagazinePages(issue);

  if (issueQ.isLoading || (issue && pagesQ.isLoading)) {
    return createPortal(
      <div className="mz-reader" style={{ ...ROOM, bottom: 0 }} aria-busy="true">
        <div className="mz-gone">
          <Loader2 className="h-7 w-7 animate-spin" aria-label="Opening the book" />
        </div>
      </div>
    , document.body);
  }
  if (issueQ.isError || pagesQ.isError) {
    return createPortal(
      <div className="mz-reader" style={{ ...ROOM, bottom: 0 }}>
        <div className="mz-gone" role="alert">
          <div className="grid max-w-sm gap-4">
            <b>The book could not be opened.</b>
            <span className="mz-muted">Check your connection and try again.</span>
            <Button onClick={() => (void issueQ.refetch(), void pagesQ.refetch())}>Try again</Button>
          </div>
        </div>
      </div>
    , document.body);
  }
  if (!issue || !pagesQ.data || pagesQ.data.length === 0) return <NotFound />;
  // On document.body: the page frame around routes can hold its own containing block (it is shorter than the
  // screen), and the reader must cover the whole visible screen.
  return createPortal(<Reader key={issue.id} issue={issue} pages={pagesQ.data} />, document.body);
}
