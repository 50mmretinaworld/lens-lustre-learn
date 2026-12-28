/** How the smart blocks (blocks.ts) look while writing. Each is edited where it stands; no pop-up forms. */
import { useContext, useEffect, useRef, useState, type ComponentType, type DragEvent } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ArrowLeftRight, ImagePlus, Loader2, Plus, Trash2, X } from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import { Bar, BarButton, Line, ring, useBlock } from "@/components/editor/blockParts";
import type { BlockDataMap, BlockKind, ButtonData, CardData, CompareData, FaqData, InstagramData } from "@/components/editor/blocks";
import { EditorServicesContext } from "@/components/editor/blockViewsContext";
import { $isBlockNode } from "@/components/editor/nodes";
import { usePhoto } from "@/components/editor/pendingPhotos";
import { insertComparePhoto } from "@/components/editor/photoMoves";
import { tidyLink } from "@/components/editor/tidyLink";
import { instagramEmbedUrl } from "@/lib/articleHtml";
import { cn } from "@/lib/utils";

type Block<K extends BlockKind> = ReturnType<typeof useBlock> & { nodeKey: string; data: BlockDataMap[K]; set: (p: Partial<BlockDataMap[K]>) => void };

const field = "w-full rounded-md border border-input bg-background px-3 font-sans text-sm text-foreground outline-none placeholder:text-muted-foreground/70 focus:ring-2 focus:ring-ring";

function Side({ nodeKey, side, src }: { nodeKey: string; side: "before" | "after"; src: string }) {
  const [editor] = useLexicalComposerContext();
  const { uploadImage } = useContext(EditorServicesContext);
  const photo = usePhoto(src);
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const label = side === "before" ? "Before" : "After";
  const take = (f: File | undefined) => { if (f?.type.startsWith("image/")) void insertComparePhoto(editor, nodeKey, side, f, uploadImage); };
  const drop = {
    onDragOver: (e: DragEvent) => { e.preventDefault(); setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); },
  };
  return (
    <button type="button" data-own-drop {...drop} onClick={() => file.current?.click()} aria-label={`${label} photo`}
      className={cn("relative flex aspect-[4/3] flex-1 flex-col items-center justify-center gap-2 overflow-hidden rounded-lg font-sans text-sm", src ? "bg-muted" : "border-2 border-dashed text-muted-foreground hover:border-primary hover:text-primary", over && "border-primary text-primary ring-2 ring-primary")}>
      {src ? <ArticleImg src={photo.src} alt="" className={cn("!m-0 h-full w-full !rounded-[inherit] object-cover", photo.waiting && "opacity-50")} /> : <><ImagePlus className="h-5 w-5" /> {label} photo</>}
      {src && <span className="absolute left-2 top-2 rounded-md bg-background/85 px-2 py-1 text-xs font-medium leading-none text-foreground">{label}</span>}
      {photo.waiting && <Loader2 className="absolute h-5 w-5 animate-spin text-foreground" />}
      <input ref={file} type="file" accept="image/*" className="hidden" onClick={(e) => e.stopPropagation()} onChange={(e) => { take(e.target.files?.[0]); e.target.value = ""; }} />
    </button>
  );
}

function CompareView({ nodeKey, data, set, selected, remove }: Block<"compare">) {
  return (
    <>
      <div className="flex gap-2"><Side nodeKey={nodeKey} side="before" src={data.before} /><Side nodeKey={nodeKey} side="after" src={data.after} /></div>
      <input value={data.caption} onChange={(e) => set({ caption: e.target.value })} maxLength={300} placeholder="Add a caption. Readers get a slider over the two photos." aria-label="Before and after caption"
        className="mt-2 block w-full bg-transparent text-center text-sm text-muted-foreground outline-none placeholder:text-muted-foreground/60" />
      {selected && (
        <Bar>
          <BarButton icon={ArrowLeftRight} label="Swap the two photos" onClick={() => set({ before: data.after, after: data.before } satisfies Partial<CompareData>)} />
          <BarButton icon={Trash2} label="Remove" onClick={remove} />
        </Bar>
      )}
    </>
  );
}

function ButtonView({ data, set, selected, remove }: Block<"button">) {
  const [url, setUrl] = useState(data.url);
  const bad = !!url.trim() && !tidyLink(url);
  const open = selected || !data.label || !data.url;
  return (
    <>
      <div className={cn("a-btn !m-0", data.look === "line" && "a-btn--line")}><a>{data.label || "Button"}</a></div>
      {open && (
        <div className="mx-auto mt-3 grid max-w-md gap-2">
          <input className={cn(field, "h-9")} value={data.label} maxLength={60} onChange={(e) => set({ label: e.target.value })} placeholder="Words on the button" aria-label="Button text" />
          <input className={cn(field, "h-9")} value={url} onChange={(e) => { setUrl(e.target.value); set({ url: tidyLink(e.target.value) ?? "" }); }} placeholder="Where it goes, for example /courses" aria-label="Button link" aria-invalid={bad} />
          {bad && <p className="!m-0 font-sans text-sm text-destructive">This is not a web address.</p>}
        </div>
      )}
      {selected && (
        <Bar>
          <BarButton label="Filled button" on={data.look === "solid"} onClick={() => set({ look: "solid" } satisfies Partial<ButtonData>)}>Filled</BarButton>
          <BarButton label="Outline button" on={data.look === "line"} onClick={() => set({ look: "line" } satisfies Partial<ButtonData>)}>Outline</BarButton>
          <Line />
          <BarButton icon={Trash2} label="Remove button" onClick={remove} />
        </Bar>
      )}
    </>
  );
}

function FaqView({ data, set, selected, remove }: Block<"faq">) {
  const change = (i: number, patch: Partial<FaqData["items"][number]>) => set({ items: data.items.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
  return (
    <div className="space-y-3 font-sans">
      {data.items.map((x, i) => (
        <div key={i} className="relative rounded-lg border border-border p-3 pr-10">
          <input value={x.q} maxLength={200} onChange={(e) => change(i, { q: e.target.value })} placeholder="Question" aria-label={`Question ${i + 1}`} className="block w-full bg-transparent text-base font-semibold text-foreground outline-none placeholder:text-muted-foreground/60" />
          <textarea value={x.a} rows={2} maxLength={3000} onChange={(e) => change(i, { a: e.target.value })} placeholder="Answer" aria-label={`Answer ${i + 1}`} className="mt-1.5 block w-full resize-y bg-transparent text-sm leading-6 text-foreground/85 outline-none [field-sizing:content] placeholder:text-muted-foreground/60" />
          {data.items.length > 1 && <button type="button" aria-label={`Remove question ${i + 1}`} title="Remove" onClick={() => set({ items: data.items.filter((_, k) => k !== i) })} className="absolute right-2 top-2 rounded-md p-1.5 text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>}
        </div>
      ))}
      <button type="button" onClick={() => set({ items: [...data.items, { q: "", a: "" }] })} className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-primary hover:bg-primary/10"><Plus className="h-4 w-4" /> Add a question</button>
      {selected && <Bar><BarButton icon={Trash2} label="Remove questions" onClick={remove} /></Bar>}
    </div>
  );
}

function TocView({ selected, remove }: Block<"toc">) {
  const [editor] = useLexicalComposerContext();
  const [heads, setHeads] = useState<{ text: string; sub: boolean }[]>([]);
  useEffect(() => {
    const read = () => {
      const next = [...(editor.getRootElement()?.querySelectorAll("h1, h2, h3") ?? [])].map((h) => ({ text: h.textContent?.trim() ?? "", sub: h.tagName === "H3" })).filter((h) => h.text);
      setHeads((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    const t = window.setTimeout(read, 0);
    const off = editor.registerUpdateListener(read);
    return () => { window.clearTimeout(t); off(); };
  }, [editor]);
  return (
    <>
      <div className="a-toc !m-0">
        {heads.length ? <ol>{heads.map((h, i) => <li key={i} className={h.sub ? "a-toc-sub" : undefined}><a>{h.text}</a></li>)}</ol> : <p className="!m-0 font-sans text-sm text-muted-foreground">The headings you add appear here as a list.</p>}
      </div>
      {selected && <Bar><BarButton icon={Trash2} label="Remove contents" onClick={remove} /></Bar>}
    </>
  );
}

const InstagramView = ({ data, selected, remove }: Block<"instagram">) => (
  <>
    <div className="a-insta !m-0"><iframe src={instagramEmbedUrl((data as InstagramData).ref)} title="Instagram post" loading="lazy" className={cn(!selected && "pointer-events-none")} /></div>
    {selected && <Bar><BarButton icon={Trash2} label="Remove Instagram post" onClick={remove} /></Bar>}
  </>
);

const CardView = ({ data, selected, remove }: Block<"card">) => {
  const c = data as CardData;
  return (
    <>
      <div className="a-card !m-0"><a>{c.image && <ArticleImg src={c.image} alt="" draggable={false} />}<span><strong>{c.title}</strong>{c.sub && <span>{c.sub}</span>}</span></a></div>
      {selected && <Bar><BarButton icon={Trash2} label="Remove card" onClick={remove} /></Bar>}
    </>
  );
};

const VIEWS: { [K in BlockKind]: ComponentType<Block<K>> } = { compare: CompareView, button: ButtonView, faq: FaqView, toc: TocView, instagram: InstagramView, card: CardView };

export function SmartBlock({ nodeKey, kind, data }: { nodeKey: string; kind: BlockKind; data: BlockDataMap[BlockKind] }) {
  const block = useBlock(nodeKey);
  const Inside = VIEWS[kind] as ComponentType<Block<BlockKind>>;
  return (
    <div className={cn("relative my-8", ring(block.selected))} onClick={block.select} data-testid={`editor-${kind}`}>
      <Inside {...block} nodeKey={nodeKey} data={data} set={(p) => block.change((n) => { if ($isBlockNode(n)) n.setData(p); })} />
    </div>
  );
}
