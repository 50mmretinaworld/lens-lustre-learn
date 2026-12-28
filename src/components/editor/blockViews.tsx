/**
 * HOW THE BLOCKS LOOK WHILE WRITING. A block looks exactly as it will be published; its buttons appear when it is
 * selected (or tapped).
 */
import { useContext, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import {
  AlignCenter, AlignLeft, AlignRight, Camera, ImagePlus, Loader2, Replace, SplitSquareVertical, Trash2, Type, X,
} from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import { Bar, BarButton, Line, MoveButtons, ring, useBlock } from "@/components/editor/blockParts";
import { $isGridNode, $isImageNode, imageClass, toWidth, type GridImage, type ImageData, type ImageWidth } from "@/components/editor/nodes";
import { EditorServicesContext, type BlockViewSet } from "@/components/editor/blockViewsContext";
import { dragPhoto } from "@/components/editor/PhotoDrop";
import { readCamera, usePhoto } from "@/components/editor/pendingPhotos";
import { insertPhotos, separateGrid } from "@/components/editor/photoMoves";
import { SmartBlock } from "@/components/editor/smartBlockViews";
import { sanitizeArticleHtml, youTubeEmbedUrl } from "@/lib/articleHtml";
import { cn } from "@/lib/utils";

/** Pull the corner: the photo follows the pointer and stops at half, three quarters and full width when close. */
function useResize(data: ImageData, done: (w: ImageWidth) => void) {
  const [live, setLive] = useState<ImageWidth | null>(null);
  const start = (e: PointerEvent<HTMLElement>, side: 1 | -1) => {
    const fig = e.currentTarget.closest("figure");
    const room = fig?.parentElement?.clientWidth ?? 0;
    if (!fig || !room) return;
    e.preventDefault();
    e.stopPropagation();
    const from = fig.offsetWidth;
    const x = e.clientX;
    const grow = data.align === "center" || data.width === 100 ? 2 : 1;
    let now = data.width;
    const move = (m: globalThis.PointerEvent) => {
      const w = toWidth(((from + (m.clientX - x) * side * grow) / room) * 100);
      now = [50, 75, 100].find((n) => Math.abs(n - w) <= 2) ?? w;
      setLive(now);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLive(null);
      done(now);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return { live, start };
}

function ImageView({ nodeKey, data }: { nodeKey: string; data: ImageData }) {
  const { selected, select, change, remove } = useBlock(nodeKey);
  const { uploadImage } = useContext(EditorServicesContext);
  const [altOpen, setAltOpen] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const photo = usePhoto(data.src);
  const uploading = photo.waiting || busy;
  const set = (patch: Partial<ImageData>) => change((n) => { if ($isImageNode(n)) n.setData(patch); });
  const { live, start } = useResize(data, (width) => set({ width }));
  const width = live ?? data.width;
  const replace = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    const [url, exif] = await Promise.all([uploadImage(f), readCamera(f)]);
    setBusy(false);
    if (url) set({ src: url, exif });
  };
  return (
    <figure className={cn(imageClass(width, data.align), "relative")} style={{ "--w": `${width}%` } as CSSProperties} data-testid="editor-image">
      <div className={cn("group relative", ring(selected))} onClick={select} data-photo-cell>
        {broken === photo.src ? (
          <div className="flex min-h-40 items-center justify-center rounded-lg bg-muted px-4 text-center font-sans text-sm text-muted-foreground">
            This photo cannot be shown. Select it and choose Replace.
          </div>
        ) : (
          <ArticleImg src={photo.src} alt={data.alt} {...dragPhoto({ key: nodeKey })} onError={() => setBroken(photo.src)} className={cn("cursor-grab active:cursor-grabbing", uploading && "opacity-50")} />
        )}
        {uploading && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 font-sans text-sm font-medium text-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Uploading
          </span>
        )}
        {([["left", -1], ["right", 1]] as const).map(([side, dir]) => (
          <span
            key={side} role="presentation" title="Pull to resize" data-testid={`resize-${side}`} onPointerDown={(e) => start(e, dir)}
            className={cn("absolute -bottom-1.5 z-10 hidden h-4 w-4 touch-none rounded-full border-2 border-background bg-primary shadow md:block", side === "left" ? "-left-1.5 cursor-nesw-resize" : "-right-1.5 cursor-nwse-resize", selected ? "opacity-100" : "opacity-0 group-hover:opacity-100")}
          />
        ))}
        {live !== null && <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-background/90 px-2 py-1 font-sans text-sm font-medium leading-none text-foreground shadow">{live}%</span>}
        {selected && !uploading && live === null && (
          <Bar>
            {([50, 75, 100] as ImageWidth[]).map((w) => (
              <BarButton key={w} label={w === 100 ? "Full width" : `${w}% wide`} on={data.width === w} onClick={() => set({ width: w })}>{w === 100 ? "Full" : `${w}%`}</BarButton>
            ))}
            {data.width !== 100 && (
              <>
                <Line />
                <BarButton icon={AlignLeft} label="Text on the right" on={data.align === "left"} onClick={() => set({ align: "left" })} />
                <BarButton icon={AlignCenter} label="Centre" on={data.align === "center"} onClick={() => set({ align: "center" })} />
                <BarButton icon={AlignRight} label="Text on the left" on={data.align === "right"} onClick={() => set({ align: "right" })} />
              </>
            )}
            <Line />
            <MoveButtons nodeKey={nodeKey} />
            <Line />
            {data.exif && <BarButton icon={Camera} label={data.showExif ? "Hide camera details" : "Show camera details"} on={data.showExif} onClick={() => set({ showExif: !data.showExif })} />}
            <BarButton icon={Type} label="Describe the photo" on={altOpen || !!data.alt} onClick={() => setAltOpen((v) => !v)} />
            <BarButton icon={Replace} label="Replace photo" onClick={() => file.current?.click()} />
            <BarButton icon={Trash2} label="Remove photo" onClick={remove} />
          </Bar>
        )}
      </div>
      {selected && altOpen && (
        <input
          value={data.alt} onChange={(e) => set({ alt: e.target.value })} maxLength={200} autoFocus
          placeholder="Describe the photo for Google and for people who cannot see it"
          aria-label="Photo description"
          className="mt-3 h-9 w-full rounded-md border border-input bg-background px-3 font-sans text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"
        />
      )}
      <input
        value={data.caption} onChange={(e) => set({ caption: e.target.value })} maxLength={300}
        placeholder="Add a caption" aria-label="Photo caption"
        className={cn("mt-2 block w-full bg-transparent text-center text-sm text-muted-foreground outline-none placeholder:text-muted-foreground/60", !data.caption && !selected && "opacity-0 focus:opacity-100")}
      />
      {data.exif && data.showExif && <p className="a-exif">{data.exif}</p>}
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { void replace(e.target.files?.[0]); e.target.value = ""; }} />
    </figure>
  );
}

function GridCell({ nodeKey, image, index, count, strong, onRemove }: { nodeKey: string; image: GridImage; index: number; count: number; strong: boolean; onRemove: () => void }) {
  const photo = usePhoto(image.src);
  return (
    <div className="group relative" data-photo-cell>
      <ArticleImg src={photo.src} alt={image.alt} {...dragPhoto({ key: nodeKey, index })} title={count > 1 ? "Drag to another place" : undefined} className={cn("cursor-grab active:cursor-grabbing", photo.waiting && "opacity-50")} />
      {photo.waiting && <Loader2 className="pointer-events-none absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 animate-spin text-foreground" />}
      <button type="button" aria-label={`Remove photo ${index + 1}`} title="Remove" onClick={onRemove}
        className={cn("absolute right-1.5 top-1.5 rounded-full bg-background/90 p-1.5 text-foreground shadow transition-opacity focus-visible:opacity-100", strong ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function GridView({ nodeKey, images, columns }: { nodeKey: string; images: GridImage[]; columns: 2 | 3 }) {
  const { editor, selected, select, change, remove } = useBlock(nodeKey);
  const { uploadImage } = useContext(EditorServicesContext);
  const file = useRef<HTMLInputElement>(null);
  const add = (list: FileList | null) => { if (list?.length) void insertPhotos(editor, [...list], uploadImage, { key: nodeKey, where: "beside", index: images.length }); };
  return (
    <div className={cn("relative my-8", ring(selected))} onClick={select} data-testid="editor-grid">
      <div className={`a-grid a-grid--${columns}`} style={{ margin: 0 }}>
        {images.map((i, k) => (
          <GridCell key={`${i.src}-${k}`} nodeKey={nodeKey} image={i} index={k} count={images.length} strong={selected} onRemove={() => change((n) => { if ($isGridNode(n)) n.setImages(n.getImages().filter((_, x) => x !== k)); })} />
        ))}
        {(images.length === 0 || selected) && (
          <button
            type="button" onClick={() => file.current?.click()}
            className="flex aspect-[4/5] flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border font-sans text-sm text-muted-foreground transition-colors hover:border-primary hover:text-primary"
          >
            <ImagePlus className="h-5 w-5" /> Add photos
          </button>
        )}
      </div>
      {selected && images.length > 0 && (
        <Bar>
          {([2, 3] as const).map((c) => (
            <BarButton key={c} label={`${c} in a row`} on={columns === c} onClick={() => change((n) => { if ($isGridNode(n)) n.setColumns(c); })}>{c} in a row</BarButton>
          ))}
          <Line />
          <MoveButtons nodeKey={nodeKey} />
          <Line />
          <BarButton icon={ImagePlus} label="Add photos" onClick={() => file.current?.click()} />
          <BarButton icon={SplitSquareVertical} label="Make them separate photos" onClick={() => separateGrid(editor, nodeKey)} />
          <BarButton icon={Trash2} label="Remove grid" onClick={remove} />
        </Bar>
      )}
      <input ref={file} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
    </div>
  );
}

function VideoView({ nodeKey, videoId }: { nodeKey: string; videoId: string }) {
  const { selected, select, remove } = useBlock(nodeKey);
  return (
    <div className={cn("relative my-8", ring(selected))} onClick={select} data-testid="editor-video">
      <div className="a-video" style={{ margin: 0 }}>
        <iframe src={youTubeEmbedUrl(videoId)} title="Video" loading="lazy" allowFullScreen className={cn(!selected && "pointer-events-none")} />
      </div>
      {selected && <Bar><BarButton icon={Trash2} label="Remove video" onClick={remove} /></Bar>}
    </div>
  );
}

function RawView({ nodeKey, html }: { nodeKey: string; html: string }) {
  const { selected, select, remove } = useBlock(nodeKey);
  return (
    <div className={cn("relative my-6", ring(selected))} onClick={select} data-testid="editor-raw">
      <div dangerouslySetInnerHTML={{ __html: sanitizeArticleHtml(html) }} />
      {selected && <Bar><BarButton icon={Trash2} label="Remove block" onClick={remove} /></Bar>}
    </div>
  );
}

export const blockViewSet: BlockViewSet = { Image: ImageView, Grid: GridView, Video: VideoView, Block: SmartBlock, Raw: RawView };
