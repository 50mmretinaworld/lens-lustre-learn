/** Admin → Photos → Edit photo: what was changed and not saved yet, and how the page names it ("Save your changes?"). */
import type { PhotoPatch } from "./adminPage";
import { saleOf, type AdminPhotoRow, type SaleChoice } from "./photos";

export type PhotoForm = { title: string; description: string; category: string; tags: string[]; choice: boolean; pin: boolean; state: SaleChoice; reason: string };

export const photoForm = (row: AdminPhotoRow): PhotoForm => ({
  title: row.title, description: row.description ?? "", category: row.category ?? "", tags: row.tags, choice: row.choice, pin: row.pin, state: saleOf(row) ?? "on_sale", reason: row.sale?.note ?? "",
});

const FIELD_WORDS: [keyof PhotoForm, string][] = [["title", "the title"], ["description", "the text"], ["category", "the category"], ["tags", "the topics"], ["choice", "Editor's choice"], ["pin", "first place"], ["state", "the state"], ["reason", "the reason"]];

/** The patch for admin_mp_photo_edit. "" category = No category (null): a category can be taken off again. */
export function photoPatch(row: AdminPhotoRow, f: PhotoForm): PhotoPatch {
  const patch: PhotoPatch = {};
  if (f.title.trim() !== row.title) patch.title = f.title;
  if (f.description.trim() !== (row.description ?? "")) patch.description = f.description;
  if (f.category !== (row.category ?? "")) patch.category = f.category || null;
  if (f.tags.join("\n") !== row.tags.join("\n")) patch.tags = f.tags;
  if (f.choice !== row.choice) patch.choice = f.choice;
  if (f.pin !== row.pin) patch.pin = f.pin;
  if (f.state !== (saleOf(row) ?? "on_sale")) patch.state = f.state;
  if (f.state === "hidden" && f.reason.trim() !== (row.sale?.note ?? "")) patch.reason = f.reason.trim() || null;
  return patch;
}

/** "You changed the title." / "You changed the title and the category." */
export function changedWords(patch: PhotoPatch): string {
  const w = FIELD_WORDS.filter(([k]) => k in patch).map(([, t]) => t);
  if (!w.length) return "";
  return `You changed ${w.length === 1 ? w[0] : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`}.`;
}
