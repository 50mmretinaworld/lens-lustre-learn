/** Earlier versions of an article. The site keeps one each time a new writing session starts (SQL journal_keep_version). */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ensureHtmlBody, textStats } from "@/lib/articleHtml";
import type { ArticleFields } from "@/components/journal/studio/useArticleDraft";
import { cn } from "@/lib/utils";

export type VersionFields = Pick<ArticleFields, "title" | "excerpt" | "body" | "tags" | "coverUrl" | "coverFocus" | "gallery">;
export interface Version { id: string; at: string; fields: VersionFields }

const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function loadVersions(articleId: string): Promise<Version[]> {
  const { data, error } = await supabase.from("journal_versions").select("id, created_at, snapshot").eq("article_id", articleId).order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  return (data ?? []).map((v) => {
    const s = (v.snapshot ?? {}) as Record<string, unknown>;
    return {
      id: v.id, at: v.created_at,
      fields: { title: str(s.title), excerpt: str(s.excerpt), body: ensureHtmlBody(str(s.body)), tags: list(s.tags), coverUrl: str(s.cover_image_url), coverFocus: str(s.cover_focus), gallery: list(s.photo_gallery) },
    };
  });
}

export const versionTime = (at: string) => {
  const d = new Date(at);
  return d.toLocaleString([], { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
};

export default function VersionList({ articleId, openId, onOpen }: { articleId: string | null; openId: string | null; onOpen: (v: Version) => void }) {
  const [versions, setVersions] = useState<Version[] | "error" | null>(null);
  useEffect(() => {
    if (!articleId) { setVersions([]); return; }
    let live = true;
    loadVersions(articleId).then((v) => { if (live) setVersions(v); }, () => { if (live) setVersions("error"); });
    return () => { live = false; };
  }, [articleId]);
  if (versions === null) return <Loader2 className="mx-auto mt-10 h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />;
  if (versions === "error") return <p className="p-4 text-sm text-destructive">The versions could not be loaded. Close this and try again.</p>;
  if (!versions.length) return <p className="p-4 text-sm text-muted-foreground">No earlier version yet. One is kept each time the article is changed in a new sitting.</p>;
  return (
    <ul className="space-y-1 p-2">
      {versions.map((v) => (
        <li key={v.id}>
          <button type="button" onClick={() => onOpen(v)} aria-pressed={openId === v.id} className={cn("block w-full rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted", openId === v.id && "bg-primary/10")}>
            <span className="block text-sm font-medium text-foreground">{versionTime(v.at)}</span>
            <span className="block truncate text-xs text-muted-foreground">{textStats(v.fields.body).words.toLocaleString()} words, {v.fields.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
