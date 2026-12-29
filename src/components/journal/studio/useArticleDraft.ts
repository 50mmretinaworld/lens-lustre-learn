/**
 * ONE ARTICLE BEING WRITTEN — its fields, and when they are saved.
 *
 *   a draft          saves itself to the site a moment after typing stops (once it has a title)
 *   a live article   changes on the site only when the person presses Update
 *   a set time       a scheduled draft stays a draft; the site's own timer publishes it (SQL journal_publish_due)
 *   two people       a save never goes over somebody else's newer one: it stops and asks which to keep
 *   always           a copy stays on this device until the site has it, so a closed tab loses nothing
 *
 * Fixes three faults of the old page: updating a published article moved its date to today; "Save Draft" on a published
 * article took it off the site without saying so; nothing was kept until a button was pressed.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { ensureHtmlBody } from "@/lib/articleHtml";
import { safeRandomUUID } from "@/lib/safeUuid";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";

export interface ArticleFields {
  title: string;
  excerpt: string;
  body: string;
  tags: string[];
  coverUrl: string;
  gallery: string[];
  /** Empty = follows the title until the article is published. */
  slug: string;
  /** Title for Google and shared links; empty = the article's own title. */
  seoTitle: string;
  /** The part of the cover that stays in view when it is cut, as CSS object-position: "50% 30%". Empty = the middle. */
  coverFocus: string;
}
export type ArticleStatus = "draft" | "published" | "archived";
export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

const EMPTY: ArticleFields = { title: "", excerpt: "", body: "", tags: [], coverUrl: "", gallery: [], slug: "", seoTitle: "", coverFocus: "" };
const AUTOSAVE_MS = 2500;

export const slugFrom = (title: string) =>
  title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");

interface DeviceCopy { at: number; fields: ArticleFields }
const copyKey = (id: string | null) => `article-copy:${id ?? "new"}`;

function readCopy(id: string | null): DeviceCopy | null {
  try {
    const raw = localStorage.getItem(copyKey(id));
    const c = raw ? (JSON.parse(raw) as DeviceCopy) : null;
    return c && typeof c.at === "number" && typeof c.fields?.body === "string" ? { at: c.at, fields: { ...EMPTY, ...c.fields } } : null;
  } catch {
    return null;
  }
}
function writeCopy(id: string | null, fields: ArticleFields | null) {
  try {
    if (fields) localStorage.setItem(copyKey(id), JSON.stringify({ at: Date.now(), fields } satisfies DeviceCopy));
    else localStorage.removeItem(copyKey(id));
  } catch {
    /* storage full or blocked: the site copy still saves */
  }
}

/** One row of the table as the page's fields; `slug` is empty while the address still follows the title. */
export type ArticleRow = Database["public"]["Tables"]["journal_articles"]["Row"];
const fieldsOf = (r: ArticleRow, slug: string): ArticleFields => ({
  title: r.title, excerpt: r.excerpt ?? "", body: ensureHtmlBody(r.body), tags: r.tags ?? [], coverUrl: r.cover_image_url ?? "",
  gallery: r.photo_gallery ?? [], slug, seoTitle: r.seo_title ?? "", coverFocus: r.cover_focus ?? "",
});

const same = (a: ArticleFields, b: ArticleFields) => JSON.stringify(a) === JSON.stringify(b);

export function useArticleDraft(routeId: string | undefined, userId: string | undefined, allowed: boolean, onMade: (id: string) => void) {
  const startId = !routeId || routeId === "new" ? null : routeId;
  const idRef = useRef<string | null>(startId);
  const [fields, setFields] = useState<ArticleFields>(EMPTY);
  const [status, setStatus] = useState<ArticleStatus>("draft");
  const [phase, setPhase] = useState<"loading" | "ready" | "missing">("loading");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<DeviceCopy | null>(null);
  /** Somebody else (or another tab) saved a newer version; its time. */
  const [clash, setClash] = useState<string | null>(null);
  const [publishAt, setPublishAt] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  /** updated_at of the version this page started from. */
  const seen = useRef<string | null>(null);
  const publishAtRef = useRef<string | null>(null);
  const now = useRef(EMPTY);
  const onSite = useRef(EMPTY);
  const statusRef = useRef<ArticleStatus>("draft");
  const publishedRef = useRef<string | null>(null);
  /** Keeps two articles with the same title apart; stays the same for the life of the draft. */
  const suffix = useRef(Date.now().toString(36));
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const adopt = useCallback((f: ArticleFields) => { now.current = f; setFields(f); }, []);
  const adoptStatus = useCallback((s: ArticleStatus, at: string | null) => { statusRef.current = s; publishedRef.current = at; setStatus(s); }, []);
  const address = useCallback((f: ArticleFields = now.current) => f.slug || `${slugFrom(f.title) || "article"}-${suffix.current}`, []);

  const adoptTime = useCallback((at: string | null) => { publishAtRef.current = at; setPublishAt(at); }, []);
  const adoptRow = useCallback((data: ArticleRow): ArticleFields => {
    const auto = data.status === "draft" ? new RegExp(`^${slugFrom(data.title) || "article"}-([a-z0-9]{6,12})$`).exec(data.slug) : null;
    if (auto) suffix.current = auto[1];
    const f = fieldsOf(data, auto ? "" : data.slug);
    onSite.current = f;
    seen.current = data.updated_at;
    adopt(f);
    adoptStatus(data.status as ArticleStatus, data.published_at);
    adoptTime(data.publish_at);
    setPreviewToken(data.preview_token);
    setSavedAt(new Date(data.updated_at));
    return f;
  }, [adopt, adoptStatus, adoptTime]);

  useEffect(() => {
    if (!allowed || !userId) return;
    // A step Back (the crop box) tells the router the address our first save gave: that article is open here already.
    if (startId && startId === idRef.current && seen.current) return;
    let live = true;
    void (async () => {
      if (!startId) {
        const c = readCopy(null);
        if (c && !same(c.fields, EMPTY)) setCopy(c);
        setPhase("ready");
        return;
      }
      const { data } = await supabase.from("journal_articles").select("*").eq("id", startId).maybeSingle();
      if (!live) return;
      if (!data) { setPhase("missing"); return; }
      const f = adoptRow(data);
      const c = readCopy(startId);
      if (c && c.at > Date.parse(data.updated_at) && !same(c.fields, f)) setCopy(c); else writeCopy(startId, null);
      setPhase("ready");
    })();
    return () => { live = false; };
  }, [startId, userId, allowed, adoptRow]);

  /** Saves run one after another, so two quick saves of a new article can never make two articles. */
  const save = useCallback((to?: ArticleStatus): Promise<boolean> => {
    const fail = (m: string) => { setSaveState("error"); setError(m); return false; };
    const reason = (e: { code?: string; message: string }) => (e.code === "23505" ? "This web address is already used by another article. Change it under Details." : e.message);
    const run = async (): Promise<boolean> => {
      if (!userId) return false;
      const f = now.current;
      const target = to ?? statusRef.current;
      setSaveState("saving");
      setError(null);
      const slug = address(f);
      const row = {
        title: f.title.trim().slice(0, 200) || "Untitled article",
        excerpt: f.excerpt.trim().slice(0, 500) || null,
        body: f.body,
        cover_image_url: f.coverUrl || null,
        tags: f.tags,
        photo_gallery: f.gallery,
        seo_title: f.seoTitle.trim().slice(0, 120) || null,
        cover_focus: f.coverFocus || null,
        // A published address never changes: shared links must keep working.
        ...(statusRef.current === "published" ? {} : { slug }),
      };
      const isNew = idRef.current === null;
      if (isNew) {
        // Stored as a draft first, even when publishing: the database tells members on the draft → published change.
        const { data, error: e } = await supabase.from("journal_articles").insert({ ...row, slug, status: "draft", published_at: null, author_id: userId }).select("id, updated_at").single();
        if (e || !data) return fail(e ? reason(e) : "The site did not confirm the save.");
        idRef.current = data.id;
        seen.current = data.updated_at;
        writeCopy(null, null);
        onMade(data.id);
        // Reload opens this article. Not a router move: that would rebuild the page and lose the caret.
        window.history.replaceState(window.history.state, "", `/journal/edit/${data.id}`);
      }
      if (!isNew || target !== "draft") {
        // author_id is never sent here: an admin editing someone's article must not become its author (BUG-064).
        const date = target === "published" ? publishedRef.current ?? new Date().toISOString() : publishedRef.current;
        const { data, error: e } = await supabase.from("journal_articles")
          // Publishing ends the wait for a set time and closes the private link.
          .update({ ...row, status: target, published_at: date, updated_at: new Date().toISOString(), publish_at: target === "draft" ? publishAtRef.current : null, ...(target === "published" ? { preview_token: null } : {}) })
          .eq("id", idRef.current as string).eq("updated_at", seen.current as string).select("id, updated_at");
        if (e) return fail(reason(e));
        if (!data?.length) {
          const { data: there } = await supabase.from("journal_articles").select("updated_at").eq("id", idRef.current as string).maybeSingle();
          if (there && there.updated_at !== seen.current) { setClash(there.updated_at); setSaveState("dirty"); return false; }
          return fail("You are not allowed to change this article.");
        }
        seen.current = data[0].updated_at;
        adoptStatus(target, date);
        if (target !== "draft") { adoptTime(null); setPreviewToken(null); }
      }
      // Publishing fixes the address.
      const fixed = target === "published" && !f.slug ? { slug } : {};
      if (fixed.slug) adopt({ ...now.current, ...fixed });
      onSite.current = { ...f, ...fixed };
      const clean = same(now.current, onSite.current);
      if (clean) writeCopy(idRef.current, null);
      setSavedAt(new Date());
      setSaveState(clean ? "saved" : "dirty");
      return true;
    };
    const next = queue.current.then(run).catch((e: unknown) => fail(e instanceof Error ? e.message : "The site could not be reached."));
    queue.current = next;
    return next;
  }, [userId, address, adopt, adoptStatus, adoptTime, onMade]);

  /** Every change goes through here, on top of the newest fields, so an upload that ends late cannot undo typing. */
  const edit = useCallback((fn: (f: ArticleFields) => ArticleFields) => {
    const f = fn(now.current);
    if (same(f, now.current)) return;
    adopt(f);
    setSaveState("dirty");
  }, [adopt]);
  const change = useCallback((patch: Partial<ArticleFields>) => edit((f) => ({ ...f, ...patch })), [edit]);

  useEffect(() => {
    if (saveState !== "dirty") return;
    const keep = window.setTimeout(() => writeCopy(idRef.current, now.current), 600);
    const auto = statusRef.current === "draft" && fields.title.trim() && !clash ? window.setTimeout(() => void save(), AUTOSAVE_MS) : undefined;
    return () => { window.clearTimeout(keep); window.clearTimeout(auto); };
  }, [fields, saveState, save, clash]);

  const unsaved = saveState === "dirty" || saveState === "saving" || saveState === "error";
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { writeCopy(idRef.current, now.current); e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // Is somebody else saving the same article? Looked at when the page comes back into view and once a minute.
  const look = useCallback(async () => {
    if (document.hidden || !idRef.current || !seen.current) return;
    const before = seen.current;
    const { data } = await supabase.from("journal_articles").select("updated_at").eq("id", idRef.current).maybeSingle();
    await queue.current; // a save of ours may be on its way
    if (data && data.updated_at !== before && seen.current === before) setClash(data.updated_at);
  }, []);
  useVisibilityInterval(() => void look(), phase === "ready" ? 60_000 : null, { runOnVisible: true });
  useEffect(() => {
    if (phase !== "ready") return;
    const onFocus = () => void look();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [phase, look]);
  /** Drop what is on this page and open the newer version. */
  const takeTheirs = useCallback(async (): Promise<ArticleFields | null> => {
    const { data } = await supabase.from("journal_articles").select("*").eq("id", idRef.current as string).maybeSingle();
    if (!data) return null;
    writeCopy(idRef.current, now.current); // what was here stays on this device
    setClash(null);
    setSaveState("idle");
    return adoptRow(data);
  }, [adoptRow]);
  /** Save this page over it. The other version stays under "Earlier versions". */
  const keepMine = useCallback(() => { seen.current = clash; setClash(null); return save(); }, [clash, save]);

  /** Publish at a set time, or null to stop waiting. */
  const schedule = useCallback(async (at: Date | null) => {
    const old = publishAtRef.current;
    adoptTime(at ? at.toISOString() : null);
    const ok = await save("draft");
    if (!ok) adoptTime(old);
    return ok;
  }, [adoptTime, save]);

  /** A link that opens this draft for anyone who has it. `on: false` closes it. */
  const shareDraft = useCallback(async (on: boolean): Promise<string | null> => {
    if (!(await save())) return null;
    const token = on ? safeRandomUUID() : null;
    const { data, error: e } = await supabase.from("journal_articles").update({ preview_token: token }).eq("id", idRef.current as string).select("updated_at");
    if (e || !data?.length) { setError(e?.message ?? "The link could not be changed."); return null; }
    seen.current = data[0].updated_at;
    setPreviewToken(token);
    return token;
  }, [save]);
  const articleId = useCallback(() => idRef.current, []);

  const restoreCopy = useCallback(() => {
    if (!copy) return null;
    adopt(copy.fields);
    setSaveState("dirty");
    setCopy(null);
    return copy.fields;
  }, [copy, adopt]);
  const dropCopy = useCallback(() => { writeCopy(idRef.current, null); setCopy(null); }, []);
  const keepCopy = useCallback(() => writeCopy(idRef.current, now.current), []);
  const isUnsaved = useCallback(() => !same(now.current, onSite.current), []);

  return { fields, change, edit, address, status, phase, saveState, savedAt, error, unsaved, isUnsaved, save, copy, restoreCopy, dropCopy, keepCopy, clash, takeTheirs, keepMine, publishAt, schedule, previewToken, shareDraft, articleId };
}
