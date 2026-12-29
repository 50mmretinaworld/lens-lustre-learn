/**
 * Admin → Marketplace: the draft of the shop page. Every change is kept in the database as a draft by itself; visitors see
 * it only after Publish. One draft for all pages of the module, so moving between them loses nothing.
 * The bar above the pages (PublishBar) lists the changes, throws the draft away, plans a publish and refuses to publish
 * a page with an empty required box (SQL 20261229_8290 checks the same again).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/hooks/core/use-toast";
import { adminPage, publishPage, planPage, savePage, tidy, type PageVersion } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import type { ShopPage } from "@/lib/marketplace/page";
import { changeList, pageProblems, undoOne, type Change } from "@/lib/marketplace/pageChanges";

type Path = string;
const at = (o: unknown, k: Path): unknown => k.split(".").reduce<unknown>((x, y) => (x as Record<string, unknown> | undefined)?.[y], o);
/** A copy of the page with one value changed; `path` like "hero.title" or "cats.3.name". */
export function put(doc: ShopPage, path: Path, value: unknown): ShopPage {
  const next = structuredClone(doc);
  const keys = path.split("."), last = keys.pop()!;
  (keys.reduce<unknown>((x, y) => (x as Record<string, unknown>)[y], next) as Record<string, unknown>)[last] = value;
  return next;
}

interface Draft {
  doc: ShopPage;
  live: ShopPage;
  changes: number;
  /** What differs from the published page, one row per setting ("See them"). */
  list: Change[];
  /** What Publish would refuse now, by name ("Buy button is empty"). */
  problems: string[];
  /** Is there a step of this visit to take back? */
  canUndo: boolean;
  versions: PageVersion[];
  /** The minute the draft is published by itself, or null. */
  planAt: string | null;
  saving: boolean;
  error: string | null;
  get: (path: Path) => unknown;
  set: (path: Path, value: unknown) => void;
  edit: (change: (doc: ShopPage) => void) => void;
  load: (doc: ShopPage) => void;
  undo: () => void;
  /** One row of "See them" back to what is published. */
  undoChange: (path: Path) => void;
  /** Back to what is published: the saved draft is thrown away (also one kept from an earlier visit). */
  throwAway: () => Promise<void>;
  /** Publish by itself at `at` (an ISO time); null cancels the plan. Answers whether it worked. */
  plan: (at: string | null) => Promise<boolean>;
  publish: () => Promise<void>;
  reload: () => Promise<void>;
}
const Ctx = createContext<Draft | null>(null);
export function useDraft(): Draft {
  const d = useContext(Ctx);
  if (!d) throw new Error("useDraft outside DraftProvider");
  return d;
}

const WAIT_MS = 700;
interface State { doc: ShopPage; live: ShopPage; versions: PageVersion[]; planAt: string | null }

export function DraftProvider({ children, loading }: { children: ReactNode; loading: (error: string | null) => ReactNode }) {
  const [state, setState] = useState<State | null>(null);
  const [undoable, setUndoable] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rev = useRef(0);
  const doc = useRef<ShopPage | null>(null);
  const live = useRef<ShopPage | null>(null);
  const steps = useRef<ShopPage[]>([]);
  const lastPath = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const dirty = useRef(false);

  const reload = useCallback(async () => {
    clearTimeout(timer.current);
    dirty.current = false;
    try {
      const r = await adminPage();
      rev.current = r.rev; doc.current = r.doc; live.current = r.live; steps.current = []; setUndoable(0);
      setState({ doc: r.doc, live: r.live, versions: r.versions, planAt: r.planAt });
      setError(null);
    } catch (e) { setError(marketErrorText(e)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  /** Saves wait for each other, so the draft's number is always the last one. */
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      if (!dirty.current || !doc.current || !live.current) return;
      dirty.current = false;
      setSaving(true);
      try {
        rev.current = await savePage(changeList(live.current, doc.current).length ? doc.current : null, rev.current);
        setError(null);
      } catch (e) {
        dirty.current = true;
        setError(marketErrorText(e));
        throw e;
      } finally { setSaving(false); }
    });
    const done = queue.current;
    queue.current = done.catch(() => undefined);
    return done;
  }, []);

  const apply = useCallback((next: ShopPage) => {
    doc.current = next;
    dirty.current = true;
    setState((s) => (s ? { ...s, doc: next } : s));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush().catch(() => undefined), WAIT_MS);
  }, [flush]);

  const step = useCallback((path: string) => {
    // letters typed one after another in the same box are one step
    if (path && path === lastPath.current && dirty.current) return;
    lastPath.current = path;
    if (doc.current) steps.current = [...steps.current.slice(-49), doc.current];
    setUndoable(steps.current.length);
  }, []);

  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => { if (dirty.current) { void flush().catch(() => undefined); e.preventDefault(); } };
    window.addEventListener("beforeunload", leave);
    return () => { window.removeEventListener("beforeunload", leave); if (dirty.current) void flush().catch(() => undefined); };
  }, [flush]);

  const value = useMemo<Draft | null>(() => {
    if (!state) return null;
    const list = changeList(state.live, state.doc);
    return {
      ...state, saving, error, reload, list,
      changes: list.length,
      problems: pageProblems(state.doc),
      canUndo: undoable > 0,
      get: (p) => at(state.doc, p),
      set: (p, v) => { step(p); apply(put(doc.current!, p, v)); },
      edit: (change) => { step(""); const next = structuredClone(doc.current!); change(next); apply(next); },
      load: (d) => { step(""); apply(d); },
      // nothing to take back = nothing happens (an older draft, perhaps another admin's, is never thrown away by this)
      undo: () => { const last = steps.current.pop(); lastPath.current = ""; setUndoable(steps.current.length); if (last) apply(last); },
      undoChange: (p) => { step(""); apply(undoOne(doc.current!, live.current!, p)); },
      throwAway: async () => {
        clearTimeout(timer.current);
        dirty.current = false;
        const job = queue.current.then(async () => { rev.current = await savePage(null, rev.current); });
        queue.current = job.catch(() => undefined);
        try {
          await job;
          await reload();
          toast({ title: "Changes thrown away", description: "The page is as people see it now." });
        } catch (e) { setError(marketErrorText(e)); }
      },
      plan: async (when) => {
        try {
          await flush();
          const planAt = await planPage(when);
          setState((s) => (s ? { ...s, planAt } : s));
          return true;
        } catch (e) { setError(marketErrorText(e)); return false; }
      },
      publish: async () => {
        try {
          const clean = tidy(doc.current!);
          if (JSON.stringify(clean) !== JSON.stringify(doc.current)) apply(clean);
          const bad = pageProblems(doc.current!);
          if (bad.length) { toast({ variant: "destructive", title: "Publish waits", description: `${bad.join(". ")}.` }); return; }
          await flush();
          if (!changeList(live.current!, doc.current!).length) { toast({ title: "Nothing to publish" }); return; }
          // in the same line as the saves: what is typed meanwhile is saved after it, with the new number
          const sent = doc.current!;
          const job = queue.current.then(async () => { rev.current = Number((await publishPage(rev.current)).rev); live.current = sent; });
          queue.current = job.catch(() => undefined);
          await job;
          if (doc.current === sent) await reload();
          else { const { versions } = await adminPage(); setState({ doc: doc.current!, live: sent, versions, planAt: null }); }
          toast({ title: "Published", description: "Everyone sees it now." });
        } catch (e) { setError(marketErrorText(e)); }
      },
    };
  }, [state, saving, error, undoable, reload, step, apply, flush]);

  return value ? <Ctx.Provider value={value}>{children}</Ctx.Provider> : <>{loading(error)}</>;
}
