/** Admin → Marketplace → Collections (SQL 20261226_8120). Every function checks the admin role again in the database. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

const db = supabase as unknown as SupabaseClient;

export interface CollectionPhoto { id: string; title: string; preview_key: string | null; on_sale: boolean }
export interface AdminCollection {
  id: string; slug: string; name: string; blurb: string | null; shown: boolean; updated_at: string; photos: CollectionPhoto[];
}
export const MAX_COLLECTION_PHOTOS = 200;

export async function adminCollections(): Promise<AdminCollection[]> {
  const { data, error } = await db.rpc("admin_mp_collections");
  if (error) throw new Error(error.message);
  return ((data ?? []) as AdminCollection[]).map((c) => ({ ...c, photos: c.photos ?? [] }));
}

/** Photos on sale to choose from (title, tag or photographer), newest first. */
export async function pickPhotos(q: string, offset = 0, limit = 30): Promise<{ rows: CollectionPhoto[]; total: number }> {
  const { data, error } = await db.rpc("admin_mp_collection_pick", { _q: q.trim() || null, _limit: limit, _offset: offset });
  if (error) throw new Error(error.message);
  const raw = (data ?? []) as Array<{ id: string; title: string; preview_key: string | null; total: number | string }>;
  return { rows: raw.map((r) => ({ id: r.id, title: r.title, preview_key: r.preview_key, on_sale: true })), total: Number(raw[0]?.total ?? 0) };
}

/** `id` null = a new one. The photos keep the given order; the first is the cover. */
export async function saveCollection(c: { id: string | null; name: string; blurb: string; photos: string[]; shown: boolean }): Promise<void> {
  const { error } = await db.rpc("admin_mp_collection_save", {
    _id: c.id, _name: c.name.trim(), _blurb: c.blurb.trim() || null, _photos: c.photos, _shown: c.shown,
  });
  if (error) throw new Error(error.message);
}

export async function deleteCollection(id: string): Promise<void> {
  const { error } = await db.rpc("admin_mp_collection_delete", { _id: id });
  if (error) throw new Error(error.message);
}
