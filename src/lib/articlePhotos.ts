/** One way to store an article's photo: checked, made small (WebP), uploaded. Null when refused; the person is told why. */
import { toast } from "@/hooks/core/use-toast";
import { scanFileWithToast } from "@/lib/fileSecurityScanner";
import { compressImageToFiles } from "@/lib/imageCompression";
import { generateImagePath, uploadImage } from "@/lib/imageUpload";

const MAX_BYTES = 50 * 1024 * 1024;

export type ArticlePhotoKind = "inline" | "gallery" | "cover" | "course";

export function acceptPhoto(file: File): boolean {
  if (!file.type.startsWith("image/")) { toast({ title: `${file.name} is not a photo`, variant: "destructive" }); return false; }
  if (file.size > MAX_BYTES) { toast({ title: `${file.name} is too large`, description: "The limit is 50 MB.", variant: "destructive" }); return false; }
  return true;
}

export async function uploadArticlePhoto(file: File, kind: ArticlePhotoKind): Promise<string | null> {
  if (!acceptPhoto(file)) return null;
  try {
    if (!(await scanFileWithToast(file, toast, { allowedTypes: "image" }))) return null;
    const name = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const { webpFile } = await compressImageToFiles(file, name);
    if (kind === "course") return (await uploadImage({ bucket: "course-images", file: webpFile, path: generateImagePath({ type: "course-cover", ext: "webp" }), type: "course-cover", fileName: `${name}.webp` })).url;
    const type = kind === "cover" ? "journal-cover" : kind === "gallery" ? "journal" : "inline";
    const path = kind === "cover" ? generateImagePath({ type: "journal-cover", ext: "webp" }) : `${kind}/${name}.webp`;
    const { url } = await uploadImage({ bucket: "journal-images", file: webpFile, path, type, fileName: `${name}.webp` });
    return url;
  } catch (e) {
    toast({ title: "Upload failed", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    return null;
  }
}
