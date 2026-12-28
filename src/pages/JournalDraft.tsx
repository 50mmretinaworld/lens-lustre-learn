/** /journal/draft/:token — an article that is not published yet, for the people its writer sent the private link to. */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import ArticlePreview from "@/components/journal/studio/ArticlePreview";
import { supabase } from "@/integrations/supabase/client";

interface Draft { title: string; excerpt: string | null; body: string; tags: string[] | null; cover_image_url: string | null; cover_focus: string | null; photo_gallery: string[] | null }

export default function JournalDraft() {
  const { token = "" } = useParams<{ token: string }>();
  const [draft, setDraft] = useState<Draft | "none" | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.rpc("journal_preview", { _token: token }).then(({ data }) => { if (live) setDraft((data as unknown as Draft | null) ?? "none"); });
    return () => { live = false; };
  }, [token]);
  if (draft === null) return <main className="flex min-h-screen items-center justify-center bg-background"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" /></main>;
  if (draft === "none") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center text-muted-foreground">
        <p>This private link no longer works. The article may be published, or its writer closed the link.</p>
        <Link to="/journal" className="text-sm text-primary underline">Go to the Journal</Link>
      </main>
    );
  }
  return (
    <main className="min-h-screen bg-background text-foreground">
      <PageSEO title={draft.title} noindex />
      <p className="bg-primary/10 px-4 py-2.5 text-center text-sm">Draft, not published yet. Only people with this link can read it.</p>
      <ArticlePreview device="computer" fields={{ title: draft.title, excerpt: draft.excerpt ?? "", body: draft.body, tags: draft.tags ?? [], coverUrl: draft.cover_image_url ?? "", coverFocus: draft.cover_focus ?? "", gallery: draft.photo_gallery ?? [] }} />
    </main>
  );
}
