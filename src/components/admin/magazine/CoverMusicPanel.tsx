/**
 * Cover and music of an issue (plan v3.3 §5.2 "Cover, Music"). Each file is uploaded straight to the file
 * store under a brand-new name, then its record (key, bytes, MD5 fingerprint, size) is saved at once.
 * A changed file means the server file check must run again before Publish (the database tracks that).
 */
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Music2, Trash2 } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { Slider } from "@/components/ui/slider";
import { toast } from "@/hooks/core/use-toast";
import { mediaUrlFor } from "@/lib/media/postMediaRead";
import { saveIssue } from "@/lib/magazine/api";
import { coverKey, musicExtOf, musicKey, MUSIC_MAX_BYTES, MUSIC_TYPES } from "@/lib/magazine/keys";
import { md5OfBlob } from "@/lib/magazine/md5";
import { imageToWebp } from "@/lib/magazine/pictures";
import { formatBytes, MIN_SIDE } from "@/lib/magazine/sizes";
import { uploadMagazineFile } from "@/lib/magazine/upload";
import type { MagazineIssue } from "@/lib/magazine/types";

export default function CoverMusicPanel({
  issue,
  musicTitle,
  musicVolume,
  onMusicTitle,
  onMusicVolume,
  onSaved,
}: {
  issue: MagazineIssue;
  musicTitle: string;
  musicVolume: number;
  onMusicTitle: (t: string) => void;
  onMusicVolume: (v: number) => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState<"cover" | "music" | null>(null);
  const [note, setNote] = useState("");
  const coverInput = useRef<HTMLInputElement>(null);
  const musicInput = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => { if (audio.current) audio.current.volume = musicVolume; }, [musicVolume, issue.music_key]);

  const fail = (what: string, e: unknown) =>
    toast({ title: `${what} was not saved`, description: e instanceof Error ? e.message : String(e), variant: "destructive" });

  const pickCover = async (file: File | undefined) => {
    if (!file) return;
    setBusy("cover");
    try {
      setNote("Making the WebP picture…");
      const made = await imageToWebp(file);
      if (Math.min(made.w, made.h) < MIN_SIDE) throw new Error(`The picture is too small (${made.w} × ${made.h} px).`);
      const key = coverKey(issue.id);
      setNote(`Uploading ${formatBytes(made.bytes)}…`);
      await uploadMagazineFile(key, made.blob, "image/webp", { onWait: (s) => setNote(`Upload limit reached — continuing in ${s} s…`) });
      await saveIssue(issue.id, { cover_key: key, cover_bytes: made.bytes, cover_md5: made.md5, cover_w: made.w, cover_h: made.h });
      toast({ title: "Cover saved", description: "Run “Check files on server” before Publish." });
      onSaved();
    } catch (e) {
      fail("The cover", e);
    } finally {
      setBusy(null);
      setNote("");
    }
  };

  const pickMusic = async (file: File | undefined) => {
    if (!file) return;
    const ext = musicExtOf(file.name);
    if (!ext) { fail("The music", new Error("Use an MP3, M4A or OGG file.")); return; }
    if (file.size > MUSIC_MAX_BYTES) { fail("The music", new Error(`The file is ${formatBytes(file.size)}; the most is 10 MB.`)); return; }
    setBusy("music");
    try {
      setNote("Taking the fingerprint…");
      const md5 = await md5OfBlob(file);
      const key = musicKey(issue.id, ext);
      setNote(`Uploading ${formatBytes(file.size)}…`);
      await uploadMagazineFile(key, file, MUSIC_TYPES[ext], { onWait: (s) => setNote(`Upload limit reached — continuing in ${s} s…`) });
      const title = musicTitle.trim() || file.name.replace(/\.[^.]+$/, "").slice(0, 120);
      await saveIssue(issue.id, { music_key: key, music_bytes: file.size, music_md5: md5, music_title: title });
      onMusicTitle(title);
      toast({ title: "Music saved", description: "Run “Check files on server” before Publish." });
      onSaved();
    } catch (e) {
      fail("The music", e);
    } finally {
      setBusy(null);
      setNote("");
    }
  };

  const removeMusic = async () => {
    setBusy("music");
    try {
      await saveIssue(issue.id, { music_key: null, music_bytes: null, music_md5: null });
      toast({ title: "Music removed" });
      onSaved();
    } catch (e) {
      fail("The change", e);
    } finally {
      setBusy(null);
    }
  };

  const cover = mediaUrlFor(issue.cover_key);
  const music = mediaUrlFor(issue.music_key);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel className="space-y-3 p-4">
        <h3 className="text-sm font-medium">Cover</h3>
        <div className="flex items-start gap-4">
          {cover ? (
            <OptimizedImage src={cover} alt="Cover" className="h-40 w-32 rounded-md border border-border object-cover" />
          ) : (
            <div className="flex h-40 w-32 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">No cover</div>
          )}
          <div className="space-y-2 text-sm">
            {issue.cover_w && issue.cover_h && <p className="text-muted-foreground">{issue.cover_w} × {issue.cover_h} px · {formatBytes(issue.cover_bytes)}</p>}
            <p className="text-muted-foreground">Any JPG, PNG or WebP picture; it is turned into WebP here before upload.</p>
            <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              onChange={(e) => { void pickCover(e.target.files?.[0]); e.target.value = ""; }} />
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => coverInput.current?.click()}>
              {busy === "cover" ? <Loader2 className="animate-spin" /> : <ImagePlus />} {cover ? "Replace cover" : "Choose cover"}
            </Button>
          </div>
        </div>
      </Panel>

      <Panel className="space-y-3 p-4">
        <h3 className="text-sm font-medium">Background music</h3>
        {music ? (
          <>
            <audio ref={audio} controls src={music} className="w-full" preload="none" />
            <p className="text-xs text-muted-foreground">{formatBytes(issue.music_bytes)}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No music. MP3, M4A or OGG, up to 10 MB.</p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="mag-music-title">Music title</Label>
          <Input id="mag-music-title" value={musicTitle} maxLength={120} onChange={(e) => onMusicTitle(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Volume: {Math.round(musicVolume * 100)}%</Label>
          <Slider value={[musicVolume]} min={0} max={1} step={0.05} onValueChange={([v]) => onMusicVolume(v)} aria-label="Music volume" />
        </div>
        <p className="text-xs text-muted-foreground">Use only music you have the right to use. Title and volume are saved with “Save”.</p>
        <input ref={musicInput} type="file" accept=".mp3,.m4a,.ogg,audio/mpeg,audio/mp4,audio/ogg" className="hidden"
          onChange={(e) => { void pickMusic(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => musicInput.current?.click()}>
            {busy === "music" ? <Loader2 className="animate-spin" /> : <Music2 />} {music ? "Replace music" : "Choose music"}
          </Button>
          {music && (
            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void removeMusic()}>
              <Trash2 /> Remove
            </Button>
          )}
        </div>
      </Panel>
      {note && <p className="text-sm text-muted-foreground lg:col-span-2" role="status">{note}</p>}
    </div>
  );
}
