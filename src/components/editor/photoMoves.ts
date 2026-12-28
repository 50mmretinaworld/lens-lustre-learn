/**
 * PUTTING PHOTOS INTO THE TEXT AND MOVING THEM. One set of rules for the button, "/", paste, dropping files and dragging
 * a photo that is already in the article (PhotoDrop.tsx finds the place; this file changes the article).
 *   one photo             becomes a photo block
 *   several at once       become a grid
 *   beside a photo        makes a grid of the two; beside a photo in a grid, joins it there
 *   out of a grid         a grid left with one photo becomes that photo again
 */
import { $createParagraphNode, $getNodeByKey, $getRoot, $isParagraphNode, type LexicalEditor, type LexicalNode, type NodeKey } from "lexical";
import { $dfs } from "@lexical/utils";
import type { EditorServices } from "@/components/editor/blockViewsContext";
import { $insertBlock } from "@/components/editor/inserts";
import { $createGridNode, $createImageNode, $isBlockNode, $isGridNode, $isImageNode, type GridImage, type GridNode, type ImageNode } from "@/components/editor/nodes";
import type { CompareData } from "@/components/editor/blocks";
import { finishPhoto, readCamera, startPhoto } from "@/components/editor/pendingPhotos";

export interface Spot { key: NodeKey | null; where: "before" | "after" | "beside"; /** beside: the photo's new place in the grid */ index?: number }
export interface Source { key: NodeKey; index?: number }
interface Photo { src: string; alt: string; caption: string; exif: string }

const columnsFor = (n: number): 2 | 3 => (n === 2 || n === 4 ? 2 : 3);
const plain = (p: Photo | GridImage): GridImage => ({ src: p.src, alt: p.alt, ...(p.caption ? { caption: p.caption } : {}) });
const block = (photos: Photo[]): ImageNode | GridNode => (photos.length === 1 ? $createImageNode(photos[0]) : $createGridNode(photos.map(plain), columnsFor(photos.length)));

/** There is always a line to type on below a block that ends the article or a column. */
function $lineBelow(n: LexicalNode) {
  if (!n.getNextSibling()) n.insertAfter($createParagraphNode());
}

function $put(photos: Photo[], spot: Spot | null) {
  const at = spot?.key ? $getNodeByKey(spot.key) : null;
  if (!spot || (spot.key && !at)) return $insertBlock(block(photos));
  if (!at) {
    const n = block(photos);
    $getRoot().append(n);
    return $lineBelow(n);
  }
  if (spot.where === "beside") {
    const old: GridImage[] | null = $isGridNode(at) ? at.getImages() : $isImageNode(at) ? [plain(at.getData())] : null;
    if (old) {
      const i = Math.min(Math.max(spot.index ?? old.length, 0), old.length);
      const next = [...old.slice(0, i), ...photos.map(plain), ...old.slice(i)];
      if ($isGridNode(at)) { at.setImages(next); return; }
      at.replace($createGridNode(next, columnsFor(next.length)));
      return;
    }
  }
  const n = block(photos);
  if ($isParagraphNode(at) && at.isEmpty()) at.replace(n);
  else if (spot.where === "before") at.insertBefore(n);
  else at.insertAfter(n);
  $lineBelow(n);
}

/** Take a photo out of its place; what is left closes up. */
function $take(from: Source): Photo | null {
  const n = $getNodeByKey(from.key);
  if ($isImageNode(n)) {
    const { src, alt, caption, exif } = n.getData();
    n.remove();
    return { src, alt, caption, exif };
  }
  if (!$isGridNode(n) || from.index === undefined) return null;
  const images = n.getImages();
  const one = images[from.index];
  if (!one) return null;
  const rest = images.filter((_, i) => i !== from.index);
  if (rest.length > 1) n.setImages(rest);
  else if (rest.length === 1) n.replace($createImageNode({ ...rest[0], caption: rest[0].caption ?? "" }));
  else n.remove();
  return { src: one.src, alt: one.alt, caption: one.caption ?? "", exif: "" };
}

export function movePhoto(editor: LexicalEditor, from: Source, spot: Spot) {
  editor.update(() => {
    if (spot.key === from.key) {
      // inside its own grid: a new order
      const n = $getNodeByKey(from.key);
      if (spot.where === "beside" && $isGridNode(n) && from.index !== undefined && spot.index !== undefined) {
        const images = [...n.getImages()];
        const [one] = images.splice(from.index, 1);
        images.splice(spot.index > from.index ? spot.index - 1 : spot.index, 0, one);
        n.setImages(images);
        return;
      }
      if (!$isGridNode(n)) return;
      // out of its grid, above or below it: the grid may become a photo, so mark the place first
      const mark = $createParagraphNode();
      if (spot.where === "before") n.insertBefore(mark); else n.insertAfter(mark);
      const one = $take(from);
      if (one) mark.replace($createImageNode(one)); else mark.remove();
      return;
    }
    const one = $take(from);
    if (one) $put([one], spot);
  });
}

/** One step up or down: how a photo is moved on a phone, where nothing can be dragged. */
export function stepBlock(editor: LexicalEditor, key: NodeKey, up: boolean) {
  editor.update(() => {
    const n = $getNodeByKey(key);
    const next = up ? n?.getPreviousSibling() : n?.getNextSibling();
    if (!n || !next) return;
    if (up) next.insertBefore(n); else next.insertAfter(n);
    $lineBelow(n);
  });
}

export function separateGrid(editor: LexicalEditor, key: NodeKey) {
  editor.update(() => {
    const n = $getNodeByKey(key);
    if (!$isGridNode(n)) return;
    for (const i of n.getImages()) n.insertBefore($createImageNode({ ...i, caption: i.caption ?? "" }));
    n.remove();
  });
}

/** Run over every photo drawn from this address, wherever it has been moved to since. */
function $patchPhoto(src: string, patch: { src?: string | null; exif?: string }) {
  for (const { node } of $dfs()) {
    if ($isImageNode(node) && node.getData().src === src) {
      if (patch.src === null) node.remove();
      else node.setData({ ...(patch.src ? { src: patch.src } : {}), ...(patch.exif ? { exif: patch.exif } : {}) });
    } else if ($isGridNode(node) && node.getImages().some((i) => i.src === src)) {
      if (patch.src === undefined) continue;
      const next = node.getImages().flatMap((i) => (i.src !== src ? [i] : patch.src ? [{ ...i, src: patch.src }] : []));
      if (next.length) node.setImages(next); else node.remove();
    } else if ($isBlockNode(node) && node.getKind() === "compare" && patch.src !== undefined) {
      const d = node.getData() as CompareData;
      if (d.before === src) node.setData({ before: patch.src ?? "" });
      if (d.after === src) node.setData({ after: patch.src ?? "" });
    }
  }
}

async function store(editor: LexicalEditor, file: File, preview: string, upload: EditorServices["uploadImage"]) {
  const camera = readCamera(file).catch(() => "");
  const url = await upload(file).catch(() => null);
  const exif = await camera;
  finishPhoto(preview, url);
  editor.update(() => {
    if (exif) $patchPhoto(preview, { exif });
    $patchPhoto(preview, { src: url });
  }, { tag: "history-merge" });
}

/** Shows each photo at once from the device, then swaps in the stored one. A refused photo is taken out again. */
export async function insertPhotos(editor: LexicalEditor, files: File[], upload: EditorServices["uploadImage"], spot: Spot | null = null, apart = false) {
  const jobs = files.map((file) => ({ file, preview: startPhoto(file) }));
  const photos = jobs.map((j) => ({ src: j.preview, alt: "", caption: "", exif: "" }));
  editor.update(() => {
    if (apart) for (const p of photos) $insertBlock($createImageNode(p));
    else $put(photos, spot);
  }, { discrete: true });
  for (const j of jobs) await store(editor, j.file, j.preview, upload);
}

/** Fill one side of a before/after block. */
export function insertComparePhoto(editor: LexicalEditor, key: NodeKey, side: "before" | "after", file: File, upload: EditorServices["uploadImage"]) {
  const preview = startPhoto(file);
  editor.update(() => { const n = $getNodeByKey(key); if ($isBlockNode(n)) n.setData({ [side]: preview }); }, { discrete: true });
  return store(editor, file, preview, upload);
}

/** Photos that are on the site already: nothing to upload. */
export function insertStored(editor: LexicalEditor, urls: string[]) {
  if (urls.length) editor.update(() => $put(urls.map((src) => ({ src, alt: "", caption: "", exif: "" })), null));
}
