import AutoBadge from "@/components/AutoBadge";
import { memberPhotoSrc } from "@/lib/photoProtection";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Plus } from "lucide-react";
import { useAuth } from "@/hooks/core/useAuth";
import { toast } from "@/hooks/core/use-toast";
import { useProfileCore } from "@/hooks/profile/useProfileData";
import { timedRpc } from "@/lib/logger";
import OptimizedImage from "@/components/OptimizedImage";
import { StoryTile, STORY_TILE_LABEL, STORY_TILE_LABEL_WRAP } from "@/components/stories/StoryTile";
import { fetchProfileMap } from "@/lib/profileMapCache";
import { useVideoPoster } from "@/hooks/video/useVideoPoster";
import {
  addPhotoStory, fetchStoryBar, fetchUserStories, type StoryBarUser, type StoryPerson, type StoryRow,
} from "@/lib/stories/storyData";
import { displayName } from "@/lib/displayName";

/**
 * STORIES v2 — the feed's story row (Owner, 6 Nov 2026: "No Round … Make it
 * square corner rounded but show image category don't hide that").
 *
 * Under the category tabs (unchanged), one SQUARE tile with rounded corners
 * per person: the newest story's PHOTO, the person's face small in the corner,
 * a blue → gold border while unseen and grey once seen. The member's own tile
 * first, with a + to add a photo story. Tapping opens the one StoryViewer.
 *
 * Approved screen: _control/out/OWNER/stories-sample/approved-2026-11-06/new-1-feed-phone.png
 * — sizes and spacing are copied from it; change them only with a new yes.
 * Owner, 7 Nov 2026: no "Your Story" name and no "Share a story…" line under
 * the own tile; border "blue gold". A story has its own address,
 * /<handle>/stories/<id> (and /stories/<id> from the bell), which opens it here.
 */
const headingFont = { fontFamily: "var(--font-heading)" };

// The viewer loads only when a story is opened (P13 entry-bundle ceiling).
const StoryViewer = lazy(() => import("@/components/stories/StoryViewer"));

/** One person's tile: the newest photo, else the newest video's frame (Owner 13 Nov), else the face. */
function BarTile({ b }: { b: StoryBarUser }) {
  const poster = useVideoPoster(!b.cover_url && b.cover_video_id ? { videoId: b.cover_video_id } : null);
  return (
    <StoryTile
      ring={b.has_unseen ? "unseen" : "seen"}
      cover={memberPhotoSrc(b.cover_url, 320) ?? poster ?? b.avatar_url}
      alt={b.full_name || "Story"}
      corner={b.avatar_url && <OptimizedImage src={b.avatar_url} alt="" className="absolute -bottom-1 -right-1 h-7 w-7 rounded-full border-2 border-background object-cover" />}
    />
  );
}

const FeedStoriesBar = () => {
  const { user } = useAuth();
  const { data: me } = useProfileCore(user?.id);
  // N2 · instant screens: the row is ONE React Query entry, kept on the device (queryPersistence.ts
  // "feed-stories-bar"), so it shows at once on the next open and survives a poor network. A failed
  // refresh keeps the last row instead of blanking it (the old code turned every error into []).
  const storiesQ = useQuery({
    queryKey: ["feed-stories-bar", user?.id ?? ""] as const,
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async (): Promise<{ bar: StoryBarUser[]; own: StoryRow[] }> => {
      const [b, own] = await Promise.all([
        timedRpc("rpc.get_feed_stories_bar", "src/components/feed/FeedStoriesBar.tsx", () => fetchStoryBar()),
        fetchUserStories((user as { id: string }).id),
      ]);
      return { bar: b, own };
    },
  });
  const bar: StoryBarUser[] = storiesQ.data?.bar ?? [];
  const ownStories: StoryRow[] = storiesQ.data?.own ?? [];
  const [uploading, setUploading] = useState(false);
  const [open, setOpen] = useState<{ people: StoryPerson[]; start: number; storyId?: string } | null>(null);
  const [params, setParams] = useSearchParams();
  // /<handle>/stories/<id> or /stories/<id> (route) — or the older /feed?story=<id>
  const { storyId: routeStory } = useParams<{ storyId?: string }>();
  const navigate = useNavigate();
  const linkedStory = routeStory ?? params.get("story");
  /** Leave a story address for the plain feed once the linked story is closed or gone. */
  const clearLink = useCallback(() => {
    if (routeStory) navigate("/feed", { replace: true });
    else setParams((p) => { p.delete("story"); return p; }, { replace: true });
  }, [routeStory, navigate, setParams]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { refetch: refetchBar } = storiesQ;
  const loadBar = useCallback(async () => { await refetchBar(); }, [refetchBar]);

  // A bell / push link: /feed?story=<id> opens that story in the viewer.
  useEffect(() => {
    if (!user || !linkedStory) return;
    let gone = false;
    void (async () => {
      const { data } = await supabase.from("stories" as never).select("user_id").eq("id", linkedStory).maybeSingle();
      const owner = (data as { user_id: string } | null)?.user_id;
      if (gone) return;
      if (!owner) {
        toast({ title: "This story has ended", description: "Stories stay for 24 hours." });
        clearLink();
        return;
      }
      const isOwn = owner === user.id;
      let name = "";
      let avatar: string | null = null;
      if (isOwn) { name = "Your story"; avatar = me?.avatar_url ?? null; }
      else {
        // the shared profile cache (name + face + handle, usually already loaded)
        const pr = (await fetchProfileMap([owner])).get(owner);
        name = pr?.full_name || name;
        avatar = pr?.avatar_url ?? null;
      }
      if (!gone) setOpen({ people: [{ userId: owner, name, avatar, cover: null, isOwn }], start: 0, storyId: linkedStory });
    })();
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, linkedStory]);

  const handleAddStory = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    setUploading(true);
    try {
      await addPhotoStory(user.id, file);
      await loadBar();
      toast({ title: "Story added!", description: "Visible for 24 hours" });
    } catch (err) {
      toast({ title: "Upload failed", description: err instanceof Error ? err.message : "Please try again.", variant: "destructive" });
    }
    setUploading(false);
    e.target.value = "";
  };

  const people: StoryPerson[] = bar.map((b) => ({
    userId: b.user_id,
    name: b.is_official ? "50mm Retina World" : displayName(b.full_name),
    avatar: b.avatar_url,
    cover: b.cover_url,
    isOwn: false,
  }));

  const ownPhoto = ownStories.length > 0
    ? (ownStories[0].thumbs[0] ?? ownStories[0].media[0] ?? null)
    : null;
  // Owner 13 Nov: a video story's tile shows the video's frame, never a bare "+".
  const ownVideoPost = !ownPhoto ? ownStories.find((s) => s.is_video && s.post_id)?.post_id ?? null : null;
  const ownPoster = useVideoPoster(ownVideoPost ? { postId: ownVideoPost } : null);
  const ownCover = ownPhoto ?? ownPoster;

  const openOwn = () => {
    if (!user) return;
    if (ownStories.length === 0) { fileInputRef.current?.click(); return; }
    setOpen({ people: [{ userId: user.id, name: "Your story", avatar: me?.avatar_url ?? null, cover: ownCover, isOwn: true }], start: 0 });
  };

  const closeViewer = useCallback(() => {
    setOpen(null);
    if (linkedStory) clearLink();
    void loadBar(); // seen state, deletes
  }, [loadBar, linkedStory, clearLink]);

  // Always render (the own tile is a persistent entry point)
  if (!user) return null;

  return (
    <>
      <div className="md:mb-6">
        {/* items-start: the own tile has no name under it (Owner 7 Nov), so the
            squares line up along their top edge, not their middles. */}
        <div className="flex items-start gap-3.5 overflow-x-auto pb-1 md:pb-2 scrollbar-hide px-1">
          <button onClick={openOwn} aria-label="Your story" className="flex-shrink-0 flex flex-col items-center gap-1.5 group">
            <StoryTile
              ring={ownStories.length > 0 ? "unseen" : "none"}
              dashed={ownStories.length === 0}
              cover={uploading ? null : ownPhoto ? (memberPhotoSrc(ownPhoto, 320) ?? ownPhoto) : ownPoster}
              alt="Your story"
              center={uploading
                ? <div className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                : <Plus className="h-5 w-5 text-primary/70 group-hover:text-primary" />}
              corner={ownStories.length > 0 && (
                <span
                  onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }}
                  className="absolute -bottom-1 -right-1 h-6 w-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center border-2 border-background cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </span>
              )}
            />
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAddStory} />
          </button>

          {bar.map((b, i) => (
            <button
              key={b.user_id}
              onClick={() => setOpen({ people, start: i })}
              className="flex-shrink-0 flex flex-col items-center gap-1.5 group"
            >
              <BarTile b={b} />
              <span className="flex items-center justify-center gap-0.5 max-w-[80px]">
                <span className={b.is_official ? STORY_TILE_LABEL_WRAP : STORY_TILE_LABEL} style={headingFont}>
                  {b.is_official ? "50mm Retina World" : displayName(b.full_name)}
                </span>
                <AutoBadge userId={b.user_id} only="verified" />
              </span>
            </button>
          ))}
        </div>
      </div>

      {open && (
        <Suspense fallback={null}>
          <StoryViewer people={open.people} startIndex={open.start} startStoryId={open.storyId} viewerId={user.id} onClose={closeViewer} onChanged={() => void loadBar()} />
        </Suspense>
      )}
    </>
  );
};

export default FeedStoriesBar;
