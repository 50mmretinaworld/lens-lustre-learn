/** The article as a reader will see it, on a computer or a phone. Text and photos are the published page's own (ArticleBody). */
import ArticleImg from "@/components/journal/ArticleImg";
import ArticleBody from "@/components/journal/ArticleBody";
import { textStats } from "@/lib/articleHtml";
import { cn } from "@/lib/utils";
import type { ArticleFields } from "@/components/journal/studio/useArticleDraft";

export default function ArticlePreview({ fields, device }: { fields: Pick<ArticleFields, "title" | "excerpt" | "body" | "tags" | "coverUrl" | "coverFocus" | "gallery">; device: "computer" | "phone" }) {
  const { minutes } = textStats(fields.body);
  const phone = device === "phone";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-muted/40" data-testid="article-preview">
      <div className={cn("bg-background", phone ? "a-phone mx-auto my-6 h-[calc(100%-48px)] w-[390px] max-w-[calc(100%-24px)] overflow-y-auto rounded-[28px] border-[6px] border-foreground/80 shadow-xl" : "min-h-full")}>
        {fields.coverUrl && (
          <div className={cn("relative overflow-hidden", phone ? "h-56" : "h-[46vh]")}>
            <ArticleImg src={fields.coverUrl} alt="" className="h-full w-full object-cover" style={{ objectPosition: fields.coverFocus || undefined }} />
            <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
          </div>
        )}
        <article className={cn("mx-auto max-w-[720px]", phone ? "px-4 pb-16 pt-6" : "px-4 pb-24 pt-10 md:px-0")}>
          {fields.tags.length > 0 && <p className="mb-5 flex flex-wrap gap-3 text-xs text-primary">{fields.tags.map((t) => <span key={t}>#{t}</span>)}</p>}
          <h1 className={cn("mb-6 break-words font-light leading-[1.05] tracking-tight", phone ? "text-3xl" : "text-3xl md:text-5xl lg:text-6xl")}>{fields.title || "Untitled article"}</h1>
          {fields.excerpt && <p className={cn("mb-8 font-light italic leading-relaxed text-muted-foreground", phone ? "text-lg" : "text-lg md:text-2xl")}>{fields.excerpt}</p>}
          <p className="mb-6 border-b border-border pb-6 text-xs text-muted-foreground">{minutes} min read</p>
          <ArticleBody body={fields.body} gallery={fields.gallery} title={fields.title} narrow={phone} />
        </article>
      </div>
    </div>
  );
}
