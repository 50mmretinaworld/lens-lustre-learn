/**
 * ARE THE ARTICLE'S LINKS ALIVE? Links to our own articles, courses, competitions and members are looked up in the
 * database. Links to other sites are asked by the check-links function (a browser may not read another site's answer).
 */
import { supabase } from "@/integrations/supabase/client";
import { profilesPublic } from "@/lib/profilesPublic";
import { tidyLink } from "@/components/editor/tidyLink";

export type LinkState = "ok" | "broken" | "unknown";
export interface LinkResult { url: string; text: string; state: LinkState }

export function articleLinks(html: string): { url: string; text: string }[] {
  const seen = new Map<string, string>();
  for (const a of new DOMParser().parseFromString(html, "text/html").querySelectorAll("a[href]")) {
    const url = a.getAttribute("href") ?? "";
    if (/^(mailto:|tel:|#)/i.test(url)) continue;
    if (!seen.has(url)) seen.set(url, a.querySelector("strong")?.textContent?.trim() || a.textContent?.trim() || url);
  }
  return [...seen].map(([url, text]) => ({ url, text }));
}

const UUID = /^[0-9a-f-]{36}$/i;

async function ownPage(path: string): Promise<LinkState> {
  const [, first, second] = path.split(/[?#]/)[0].split("/");
  if (!first) return "ok";
  const found = (r: { data: unknown[] | null; error: unknown }): LinkState => (r.error ? "unknown" : r.data?.length ? "ok" : "broken");
  if (first === "journal" && second) return found(await supabase.from("journal_articles").select("id").eq("slug", second).eq("status", "published").limit(1));
  if (first === "courses" && second) return found(await supabase.from("courses").select("id").eq("slug", second).eq("status", "published").limit(1));
  if (first === "competitions" && second) return found(await supabase.from("competitions").select("id").eq(UUID.test(second) ? "id" : "slug", second).limit(1));
  if (second) return "unknown";
  if (["journal", "courses", "competitions", "winners", "feed", "magazine", "about", "contact"].includes(first)) return "ok";
  // a name address is a member; anything else with one part we cannot tell
  return found(await profilesPublic().select("id").ilike("custom_url", first.replace(/[%_\\]/g, "\\$&")).limit(1)) === "ok" ? "ok" : "unknown";
}

export async function checkLinks(html: string): Promise<LinkResult[]> {
  const links = articleLinks(html);
  const own = (u: string) => /^(?:https?:\/\/(?:www\.)?50mmretina\.com)?(\/(?!\/).*)?$/i.exec(u);
  const outside = links.filter((l) => !own(l.url) && /^https?:\/\//i.test(l.url)).map((l) => l.url).slice(0, 40);
  const [answers, ours] = await Promise.all([
    outside.length ? supabase.functions.invoke<{ results: Record<string, LinkState> }>("check-links", { body: { urls: outside } }).then((r) => r.data?.results ?? {}, () => ({}) as Record<string, LinkState>) : ({} as Record<string, LinkState>),
    Promise.all(links.map(async (l) => { const m = own(l.url); return m ? ownPage(m[1] ?? "/").catch((): LinkState => "unknown") : null; })),
  ]);
  return links.map((l, i) => ({ ...l, state: ours[i] ?? (tidyLink(l.url) ? answers[l.url] ?? "unknown" : "broken") }));
}
