/**
 * THE ARTICLE'S TEXT AND PHOTOS AS A READER GETS THEM: safe HTML, working contents list, before/after sliders, and every
 * photo (in the text and in the gallery) opening in one full-screen viewer. Used by the published page, the writing
 * page's preview and the private draft link, so the three are always the same.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import ArticleImg from "@/components/journal/ArticleImg";
import PhotoViewer from "@/components/journal/PhotoViewer";
import { enhanceArticle, type ArticlePhoto } from "@/lib/articleEnhance";
import { ensureHtmlBody, sanitizeArticleHtml } from "@/lib/articleHtml";
import { cn } from "@/lib/utils";
import "@/components/editor/article-body.css";

export default function ArticleBody({ body, gallery, title, narrow = false, dropcap = true }: { body: string; gallery: string[]; title: string; narrow?: boolean; dropcap?: boolean }) {
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ photos: ArticlePhoto[]; at: number } | null>(null);
  const html = useMemo(() => sanitizeArticleHtml(ensureHtmlBody(body)), [body]);
  const inGallery = useMemo<ArticlePhoto[]>(() => gallery.map((src, i) => ({ src, alt: `${title} gallery photo ${i + 1}`, caption: "" })), [gallery, title]);
  useEffect(() => {
    if (!root.current) return;
    return enhanceArticle(root.current, { openPhoto: (all, at) => setOpen({ photos: [...all, ...inGallery], at }), openPage: navigate });
  }, [html, inGallery, navigate]);
  return (
    <>
      <div ref={root} className={cn("prose-editorial max-w-none", dropcap && "prose-editorial-dropcap")} dangerouslySetInnerHTML={{ __html: html }} />
      {gallery.length > 0 && (
        <section className="mt-16">
          <h2 className="mb-6 text-sm font-semibold text-foreground">Photo gallery</h2>
          <div className={cn("gap-3 space-y-3", narrow ? "columns-1" : "columns-1 md:columns-2")}>
            {inGallery.map((p, i) => (
              <button key={`${p.src}-${i}`} type="button" onClick={() => setOpen({ photos: inGallery, at: i })} aria-label={`Open gallery photo ${i + 1}`} className="block w-full cursor-zoom-in break-inside-avoid overflow-hidden rounded-md">
                <ArticleImg src={p.src} alt={p.alt} loading="lazy" className="w-full object-cover" />
              </button>
            ))}
          </div>
        </section>
      )}
      {open && <PhotoViewer photos={open.photos} start={open.at} onClose={() => setOpen(null)} />}
    </>
  );
}
