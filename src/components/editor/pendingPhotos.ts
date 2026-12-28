/**
 * PHOTOS ON THEIR WAY UP. A photo is drawn at once from the device (a blob: address) while it uploads. When the site has
 * it, this remembers "that blob is this address", so moving the photo, putting it in a grid or pressing Undo while it
 * uploads can never lose it or save the temporary address.
 */
import { useSyncExternalStore } from "react";
import { extractExif, type PhotoExif } from "@/lib/exifExtract";

const done = new Map<string, string | null>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

/** The stored address when there is one, else what was given. */
export const settledPhoto = (src: string): string => done.get(src) ?? src;

/** For drawing: the address to show, and whether it is still on its way or was refused. */
export function usePhoto(src: string): { src: string; waiting: boolean } {
  const state = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => done.get(src));
  return { src: state ?? src, waiting: src.startsWith("blob:") && state === undefined };
}

export function startPhoto(file: File): string {
  return URL.createObjectURL(file);
}
export function finishPhoto(preview: string, url: string | null) {
  done.set(preview, url);
  tell();
  // The picture stays drawn from the device until the stored one has loaded.
  window.setTimeout(() => URL.revokeObjectURL(preview), 60_000);
}

const shutter = (s: number) => (s >= 1 ? `${s} s` : `1/${Math.round(1 / s)} s`);
export function cameraLine(e: PhotoExif): string {
  return [e.camera, e.lens && !e.camera?.includes(e.lens) ? e.lens : null, e.focal_length && `${Math.round(e.focal_length)}mm`, e.aperture && `f/${e.aperture}`, e.shutter_speed && shutter(e.shutter_speed), e.iso && `ISO ${e.iso}`]
    .filter(Boolean).join(", ");
}
/** Camera, lens and settings of one photo file, "" when the file has none. Never its place. */
export async function readCamera(file: File): Promise<string> {
  const { exif, exif_available } = await extractExif(file);
  return exif_available ? cameraLine(exif) : "";
}
