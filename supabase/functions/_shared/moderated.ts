/**
 * B · ONE RULE FOR "NOT OFFERED TO SEARCH": a banned or suspended member.
 *
 * seo-route-metadata already marks such a member's profile and posts noindex
 * ("profile-moderated", "post-author-moderated"), but the sitemap listed them
 * anyway — Search Console 25 Nov 2026 found /member.db9be324 in sitemap.xml with
 * a noindex head (a sitemap that contradicts the page). Both now read the rule
 * from here, so they cannot drift apart again.
 */

// deno-lint-ignore no-explicit-any
type Db = { from: (table: string) => any };

const MODERATED = "is_banned.eq.true,is_suspended.eq.true";

/** The ids in `ids` whose member is banned or suspended (the head's per-page check). */
export async function moderatedIds(db: Db, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { data } = await db.from("profiles_public_data").select("id, is_banned, is_suspended").in("id", ids);
  // deno-lint-ignore no-explicit-any
  return ((data ?? []) as any[]).filter((p) => p.is_banned || p.is_suspended).map((p) => p.id);
}

/**
 * Item 23 (Owner "go", 29 Nov 2026): measured on the live logs, a post page cost seo-route-metadata 7 database
 * reads, about 2,150 post pages a day. The author's handle, name and the moderation check now come from ONE read
 * of the same view, judged by the same rule as moderatedIds above. A failed read throws (never "not moderated").
 */
export async function authorCard(
  db: Db,
  id: string,
): Promise<{ custom_url: string | null; full_name: string | null; moderated: boolean } | null> {
  const r = await db.from("profiles_public_data").select("id, custom_url, full_name, is_banned, is_suspended")
    .eq("id", id).maybeSingle();
  if (r.error) throw r.error;
  const p = r.data;
  if (!p) return null;
  return { custom_url: p.custom_url ?? null, full_name: p.full_name ?? null, moderated: !!(p.is_banned || p.is_suspended) };
}

/** Every banned or suspended member at once (the sitemap's whole-list check; a short list). */
export async function moderatedSet(db: Db): Promise<Set<string>> {
  const { data } = await db.from("profiles_public_data").select("id").or(MODERATED).limit(10000);
  // deno-lint-ignore no-explicit-any
  return new Set(((data ?? []) as any[]).map((p) => p.id as string));
}
