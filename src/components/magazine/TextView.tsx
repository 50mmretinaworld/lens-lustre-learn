/**
 * TEXT VIEW (plan v3.3 §4.3, §4.6, §10.6) — the screen-reader path and the Kindle-style reading mode.
 *
 * The contents list plus every page's text (or, for a photograph, its description) as plain readable text.
 * Bigger / smaller text (A− / A+), Dark / Sepia / Light, and Read aloud with the device's built-in voice
 * (the page being read is outlined). Choices are remembered on the device. Tap a page title to open it in the book.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { deviceStore, readPref, writePref } from "@/lib/magazine/reader/readingState";
import { ReaderPanel } from "./ReaderPanels";

export interface TextPage {
  page: number;
  story: string;
  text: string;
  description: string;
}

type Theme = "dark" | "sepia" | "light";
const isTheme = (v: unknown): v is Theme => v === "dark" || v === "sepia" || v === "light";
const isSize = (v: unknown): v is number => typeof v === "number" && v >= 14 && v <= 28;

export default function TextView({
  pages,
  contents,
  currentPage,
  onGo,
  onClose,
}: {
  pages: TextPage[];
  contents: { page: number; title: string; photographer?: string }[];
  currentPage: number;
  onGo(page: number): void;
  onClose(): void;
}) {
  const store = deviceStore();
  const [size, setSize] = useState(() => readPref(store, "tv.size", 17, isSize));
  const [theme, setTheme] = useState<Theme>(() => readPref(store, "tv.theme", "dark", isTheme));
  const [reading, setReading] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const canSay = typeof window !== "undefined" && "speechSynthesis" in window;

  useEffect(() => writePref(deviceStore(), "tv.size", size), [size]);
  useEffect(() => writePref(deviceStore(), "tv.theme", theme), [theme]);

  // Open at the page the reader is on.
  useEffect(() => {
    const t = window.setTimeout(() => bodyRef.current?.querySelector(`[data-tv="${currentPage}"]`)?.scrollIntoView({ block: "start" }), 30);
    return () => window.clearTimeout(t);
  }, [currentPage]);

  const stop = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* fine */
    }
    setReading(null);
  }, []);
  useEffect(() => stop, [stop]);

  const sayFrom = useCallback(
    (k: number) => {
      if (k >= pages.length) {
        setReading(null);
        return;
      }
      const p = pages[k];
      setReading(p.page);
      bodyRef.current?.querySelector(`[data-tv="${p.page}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      const u = new SpeechSynthesisUtterance(`Page ${p.page}. ${p.story ? `${p.story}. ` : ""}${p.text || p.description}`);
      u.onend = () => sayFrom(k + 1);
      u.onerror = () => setReading(null);
      window.speechSynthesis.speak(u);
    },
    [pages],
  );

  const toggleSay = () => {
    if (reading !== null) return stop();
    const k = Math.max(0, pages.findIndex((p) => p.page >= currentPage));
    sayFrom(k);
  };

  return (
    <ReaderPanel title="Text view" wide onClose={() => (stop(), onClose())} className={cn("mz-tv", theme === "sepia" && "mz-sepia", theme === "light" && "mz-light")} testId="magazine-textview">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mz-seg" role="group" aria-label="Text size">
          <Button variant="ghost" aria-label="Smaller text" onClick={() => setSize((s) => Math.max(14, s - 2))}>
            A−
          </Button>
          <Button variant="ghost" aria-label="Bigger text" onClick={() => setSize((s) => Math.min(28, s + 2))}>
            A+
          </Button>
        </div>
        <div className="mz-seg" role="group" aria-label="Background">
          {(["dark", "sepia", "light"] as Theme[]).map((t) => (
            <Button key={t} variant="ghost" aria-pressed={theme === t} onClick={() => setTheme(t)}>
              {t === "dark" ? "Dark" : t === "sepia" ? "Sepia" : "Light"}
            </Button>
          ))}
        </div>
        {canSay && (
          <Button onClick={toggleSay} aria-pressed={reading !== null}>
            {reading !== null ? <Square /> : <Play />} {reading !== null ? "Stop reading" : "Read aloud"}
          </Button>
        )}
      </div>
      <p className="mz-muted">Every page as plain text. Photographs are described. Tap a page title to open it in the book.</p>
      <div ref={bodyRef} style={{ fontSize: size }}>
        {contents.length > 0 && (
          <section aria-label="In this issue">
            <h3>In this issue</h3>
            <ol className="m-0 list-none p-0">
              {contents.map((c, k) => (
                <li key={`${c.page}-${k}`}>
                  <Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={() => onGo(c.page)}>
                    Page {c.page} · {c.title}
                    {c.photographer ? ` · ${c.photographer}` : ""}
                  </Button>
                </li>
              ))}
            </ol>
          </section>
        )}
        {pages.map((p) => (
          <section key={p.page} data-tv={p.page} className={cn(reading === p.page && "mz-reading")}>
            <h3>
              <Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={() => onGo(p.page)}>
                Page {p.page}
                {p.story ? ` · ${p.story}` : ""}
              </Button>
            </h3>
            <div className="mz-src">{p.text ? "Text from the page" : "Description of the photograph"}</div>
            <p className="mt-1">{p.text || p.description}</p>
          </section>
        ))}
      </div>
    </ReaderPanel>
  );
}
