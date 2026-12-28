/** Find and replace over the whole text (Ctrl+F while writing). Finds words even where part of them is bold or a link. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { $createRangeSelection, $getRoot, $isTextNode, $setSelection, $isElementNode, type LexicalEditor, type LexicalNode, type TextNode } from "lexical";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface End { key: string; at: number }
interface Hit { from: End; to: End }

/** Runs of text that belong together: one paragraph, heading, list item or table cell. */
function $runs(): TextNode[][] {
  const out: TextNode[][] = [];
  const walk = (n: LexicalNode, run: TextNode[]) => {
    if ($isTextNode(n)) { run.push(n); return; }
    if (!$isElementNode(n)) return;
    const inner = n.isInline() ? run : [];
    for (const k of n.getChildren()) walk(k, inner);
    if (!n.isInline() && inner.length) out.push(inner);
  };
  walk($getRoot(), []);
  return out;
}

function $find(words: string, exact: boolean): Hit[] {
  const hits: Hit[] = [];
  if (!words) return hits;
  const want = exact ? words : words.toLowerCase();
  for (const run of $runs()) {
    const text = run.map((n) => n.getTextContent()).join("");
    const hay = exact ? text : text.toLowerCase();
    const spot = (i: number, end: boolean): End => {
      let left = i;
      for (const n of run) {
        const size = n.getTextContentSize();
        if (left < size || (end && left === size)) return { key: n.getKey(), at: left };
        left -= size;
      }
      return { key: run[run.length - 1].getKey(), at: run[run.length - 1].getTextContentSize() };
    };
    for (let i = hay.indexOf(want); i >= 0; i = hay.indexOf(want, i + want.length)) hits.push({ from: spot(i, false), to: spot(i + want.length, true) });
  }
  return hits;
}

function $select(h: Hit) {
  const s = $createRangeSelection();
  s.anchor.set(h.from.key, h.from.at, "text");
  s.focus.set(h.to.key, h.to.at, "text");
  $setSelection(s);
  return s;
}

function domRange(editor: LexicalEditor, h: Hit): Range | null {
  const text = (e: End) => {
    const walk = editor.getElementByKey(e.key);
    return walk ? document.createTreeWalker(walk, NodeFilter.SHOW_TEXT).nextNode() : null;
  };
  const a = text(h.from), b = text(h.to);
  if (!a || !b) return null;
  const r = document.createRange();
  try { r.setStart(a, h.from.at); r.setEnd(b, h.to.at); } catch { return null; }
  return r;
}

/** The browser paints the found words; the text itself is not touched. Older browsers show only the current one, selected. */
function paint(name: string, ranges: Range[]) {
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges)); else CSS.highlights.delete(name);
}

export default function FindBar({ editor, onClose }: { editor: LexicalEditor; onClose: () => void }) {
  const [words, setWords] = useState(() => {
    const t = window.getSelection()?.toString().trim() ?? "";
    return t.length <= 60 && !t.includes("\n") ? t : "";
  });
  const [to, setTo] = useState("");
  const [exact, setExact] = useState(false);
  const [at, setAt] = useState(0);
  const [tick, setTick] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  useEffect(() => editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => { if (dirtyElements.size || dirtyLeaves.size) setTick((n) => n + 1); }), [editor]);
  const hits = useMemo(() => {
    void tick; // the text changed: look again
    return editor.getEditorState().read(() => $find(words, exact));
  }, [editor, words, exact, tick]);
  const now = hits.length ? Math.min(at, hits.length - 1) : 0;

  useEffect(() => {
    const ranges = hits.map((h) => domRange(editor, h));
    paint("ed-find", ranges.filter((r): r is Range => r !== null));
    const r = ranges[now];
    paint("ed-find-now", r ? [r] : []);
    r?.startContainer.parentElement?.scrollIntoView({ block: "center" });
    return () => { paint("ed-find", []); paint("ed-find-now", []); };
  }, [editor, hits, now]);

  const step = useCallback((d: number) => setAt(hits.length ? (now + d + hits.length) % hits.length : 0), [hits.length, now]);
  const swap = (all: boolean) => editor.update(() => {
    const list = $find(words, exact);
    // from the end, so the places still to come do not move
    for (const h of all ? list.reverse() : list.slice(now, now + 1)) $select(h).insertText(to);
    $setSelection(null);
  }, { discrete: true, tag: "history-push" });

  return (
    <div role="search" data-testid="editor-find" className="relative z-20 flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2 md:justify-center"
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); editor.focus(); } }}>
      <Input ref={box} value={words} onChange={(e) => { setWords(e.target.value); setAt(0); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); } }} placeholder="Find" aria-label="Find" className="h-9 w-40 flex-1 md:w-52 md:flex-none" />
      <span className="w-20 text-center text-sm tabular-nums text-muted-foreground" aria-live="polite">{words ? (hits.length ? `${now + 1} of ${hits.length}` : "Not found") : ""}</span>
      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" disabled={!hits.length} onClick={() => step(-1)} aria-label="Previous"><ChevronUp /></Button>
      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" disabled={!hits.length} onClick={() => step(1)} aria-label="Next"><ChevronDown /></Button>
      <Input value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); swap(false); } }} placeholder="Replace with" aria-label="Replace with" className="h-9 w-40 flex-1 md:w-52 md:flex-none" />
      <Button type="button" size="sm" variant="outline" className="h-9" disabled={!hits.length} onClick={() => swap(false)}>Replace</Button>
      <Button type="button" size="sm" variant="outline" className="h-9" disabled={!hits.length} onClick={() => swap(true)}>Replace all</Button>
      <Button type="button" size="sm" variant={exact ? "secondary" : "ghost"} className="h-9" aria-pressed={exact} title="Capital letters must match" aria-label="Capital letters must match" onClick={() => setExact((v) => !v)}>Aa</Button>
      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" onClick={() => { onClose(); editor.focus(); }} aria-label="Close find"><X /></Button>
    </div>
  );
}
