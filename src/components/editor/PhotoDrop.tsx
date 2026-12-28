/**
 * DRAG AND DROP. Photo files from the computer, or a photo already in the article, can be dropped anywhere on the page.
 * While it is held, a line shows where it will land: across the text = its own place, upright beside a photo = side by
 * side. Phones cannot drag into a page; there the photo's own "up" and "down" buttons move it.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { $getNearestNodeFromDOMNode, COMMAND_PRIORITY_CRITICAL, DROP_COMMAND, type LexicalEditor } from "lexical";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { insertPhotos, movePhoto, type Source, type Spot } from "@/components/editor/photoMoves";
import type { EditorServices } from "@/components/editor/blockViewsContext";
import { $isGridNode, $isImageNode } from "@/components/editor/nodes";
import { toast } from "@/hooks/core/use-toast";
import { cn } from "@/lib/utils";

const MINE = "application/x-article-photo";
/** What is being dragged right now: the browser hides a drag's data until it is dropped. */
let held: Source | null = null;

export const dragPhoto = (from: Source) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    held = from;
    e.stopPropagation();
    e.dataTransfer.setData(MINE, "1");
    e.dataTransfer.effectAllowed = "move";
  },
  onDragEnd: () => { held = null; },
});

interface Place { spot: Spot; line: { left: number; top: number; width: number; height: number }; label: string }

function findPlace(editor: LexicalEditor, x: number, y: number): Place | null {
  const root = editor.getRootElement();
  if (!root) return null;
  const col = document.elementsFromPoint(x, y).find((el) => el.classList.contains("a-col") && root.contains(el));
  const box = (col ?? root) as HTMLElement;
  const kids = [...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.offsetHeight > 0);
  if (!kids.length) return null;
  let at = kids[kids.length - 1];
  for (const k of kids) if (y < k.getBoundingClientRect().bottom) { at = k; break; }
  const r = at.getBoundingClientRect();
  return editor.getEditorState().read(() => {
    const node = $getNearestNodeFromDOMNode(at);
    if (!node) return null;
    // beside a photo: near its left or right edge, not near its top or bottom
    const cells = $isGridNode(node) || $isImageNode(node) ? [...at.querySelectorAll<HTMLElement>("[data-photo-cell]")] : [];
    if (cells.length) {
      const i = cells.findIndex((c) => { const b = c.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; });
      const b = cells[i]?.getBoundingClientRect();
      const grid = $isGridNode(node);
      if (b && (grid || (y > b.top + b.height * 0.15 && y < b.bottom - b.height * 0.15 && (x < b.left + b.width * 0.35 || x > b.right - b.width * 0.35)))) {
        const right = x > b.left + b.width / 2;
        return {
          spot: { key: node.getKey(), where: "beside" as const, index: i + (right ? 1 : 0) },
          line: { left: (right ? b.right + 2 : b.left - 6), top: b.top, width: 4, height: b.height },
          label: grid ? "In this grid" : "Side by side",
        };
      }
    }
    const after = y > r.top + r.height / 2;
    return {
      spot: { key: node.getKey(), where: after ? "after" as const : "before" as const },
      line: { left: r.left, top: (after ? r.bottom + 4 : r.top - 8), width: r.width, height: 4 },
      label: "Photo goes here",
    };
  }, { editor });
}

export default function PhotoDrop({ area, uploadImage, off }: { area: HTMLElement | null; uploadImage: EditorServices["uploadImage"]; off: boolean }) {
  const [editor] = useLexicalComposerContext();
  const [place, setPlace] = useState<Place | null>(null);
  const last = useRef<Place | null>(null);

  // A box inside the article that takes its own photo (before/after): the text engine must not add the photo as well.
  useEffect(() => editor.registerCommand(DROP_COMMAND, (e) => !!(e.target as Element | null)?.closest?.("[data-own-drop]"), COMMAND_PRIORITY_CRITICAL), [editor]);

  useEffect(() => {
    if (!area || off) return;
    const show = (p: Place | null) => { last.current = p; setPlace(p); };
    const ours = (e: DragEvent) => {
      if ((e.target as Element | null)?.closest?.("[data-own-drop]")) return false;
      const t = e.dataTransfer?.types ?? [];
      return t.includes(MINE) || t.includes("Files");
    };
    const over = (e: DragEvent) => {
      if (!ours(e)) { if (last.current) show(null); return; }
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = held ? "move" : "copy";
      show(findPlace(editor, e.clientX, e.clientY));
    };
    const drop = (e: DragEvent) => {
      if (!ours(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const spot = findPlace(editor, e.clientX, e.clientY)?.spot ?? null;
      show(null);
      const from = held;
      held = null;
      if (from) { if (spot) movePhoto(editor, from, spot); return; }
      const all = [...(e.dataTransfer?.files ?? [])];
      const photos = all.filter((f) => f.type.startsWith("image/"));
      if (all.length > photos.length) toast({ title: photos.length ? "Only the photos were added" : "Only photos can be dropped here", variant: photos.length ? undefined : "destructive" });
      if (photos.length) void insertPhotos(editor, photos, uploadImage, spot);
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget || !area.contains(e.relatedTarget as Node)) show(null); };
    const end = () => show(null);
    // Before the text engine sees it: its own handler would drop photos at the caret, not at the line.
    area.addEventListener("dragenter", over, true);
    area.addEventListener("dragover", over, true);
    area.addEventListener("drop", drop, true);
    area.addEventListener("dragleave", leave);
    window.addEventListener("dragend", end);
    return () => {
      area.removeEventListener("dragenter", over, true);
      area.removeEventListener("dragover", over, true);
      area.removeEventListener("drop", drop, true);
      area.removeEventListener("dragleave", leave);
      window.removeEventListener("dragend", end);
    };
  }, [area, editor, uploadImage, off]);

  if (!place) return null;
  const upright = place.line.height > place.line.width;
  return createPortal(
    <div aria-hidden data-testid="photo-drop-line" className="pointer-events-none fixed z-50 rounded-full bg-primary" style={place.line}>
      <span className={cn("absolute whitespace-nowrap rounded-md bg-primary px-2.5 py-1.5 text-sm font-medium leading-none text-primary-foreground shadow", upright ? "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" : "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2")}>{place.label}</span>
    </div>,
    document.body,
  );
}
