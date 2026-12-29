/**
 * Admin → Marketplace → Photographers: the search bar over every tab, its suggestions, the filter chips and the saved
 * searches (photographer-search.html, Owner 29 Dec 2026). The rules live in lib/marketplace/sellerSearch.ts.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { History, ListFilter, Search, SlidersHorizontal, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import { toast } from "@/hooks/core/use-toast";
import type { AdminSellerRow } from "@/lib/marketplace/api";
import {
  DEFAULT_SAVED, FIELD, fieldText, FILTERS, FILTER_NAME, MIN_NAME, TAB_NAME, isActive, keep, pieces, recall, remembered, saveName, suggest, words,
  type Ctx, type FilterKey, type Hit, type MinKey, type Option, type Saved, type SearchState, type View,
} from "@/lib/marketplace/sellerSearch";

/** A field's text with the found letters marked (yellow; a dotted line under a close spelling). */
export function Lit({ text, hits }: { text: string; hits?: Hit[] }) {
  return <>{pieces(text, hits).map((p, i) => (p.mark ? <mark key={i} className={p.mark === 2 ? "near" : undefined}>{p.t}</mark> : <span key={i}>{p.t}</span>))}</>;
}

/** The round face of a photographer: their photo, or two letters on a colour of their own (as drawn). */
export function RoundFace({ row, small }: { row: AdminSellerRow; small?: boolean }) {
  const initials = (row.full_name ?? "?").trim().split(/\s+/).slice(0, 2).map((w) => w.slice(0, 1).toUpperCase()).join("");
  const hue = [...row.user_id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const paint = row.avatar_url ? undefined : { background: `linear-gradient(140deg, hsl(${hue} 60% 42%), hsl(${hue + 40} 65% 30%))` };
  return (
    <i className={`av overflow-hidden${small ? " sm" : ""}${row.avatar_url ? "" : " hue"}`} style={paint} aria-hidden>
      {row.avatar_url ? <OptimizedImage src={row.avatar_url} alt="" className="h-full w-full object-cover" /> : initials}
    </i>
  );
}

const optionKey = (o: Option) => (o.kind === "person" ? `p${o.x.r.user_id}` : o.kind === "recent" ? `r${o.text}` : o.kind === "only" ? `o${o.field}` : `f${o.key}`);

export function PeopleFind({ rows, st, set, ctx, v, onPerson }: {
  rows: AdminSellerRow[]; st: SearchState; set: (f: (s: SearchState) => SearchState) => void; ctx: Ctx; v: View; onPerson: (r: AdminSellerRow) => void;
}) {
  const q = useRef<HTMLInputElement>(null), bar = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [at, setAt] = useState(-1);
  const [recent, setRecent] = useState<string[]>(() => recall("recent", []));
  const [saved, setSaved] = useState<Saved[]>(() => recall("saved", DEFAULT_SAVED));
  const [sheet, setSheet] = useState(false), [more, setMore] = useState(false), [saving, setSaving] = useState(false);
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.innerWidth < 680);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const on = () => { clearTimeout(t); t = setTimeout(() => setNarrow(window.innerWidth < 680), 150); };
    window.addEventListener("resize", on);
    return () => { clearTimeout(t); window.removeEventListener("resize", on); };
  }, []);
  // "/" anywhere on the page puts the cursor in the search
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(el?.tagName ?? "") || el?.isContentEditable || document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      q.current?.focus();
      q.current?.select();
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const on = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", on);
    return () => document.removeEventListener("pointerdown", on);
  }, [open]);

  const s = suggest(rows, st, ctx, recent);
  const flat: Option[] = [...(s.left?.options ?? []), ...s.right.flatMap((g) => g.options)];
  const shown = open && (!!s.left || s.right.length > 0);
  useEffect(() => { setAt(-1); }, [st.q, st.only, st.f.length, open]);

  const remember = (text = st.q) => { const r = remembered(recent, text); if (r !== recent) { setRecent(r); keep("recent", r); } };
  const clear = () => { set((x) => ({ ...x, q: "", f: [], min: {}, only: null })); setOpen(false); };
  const drop = (k: string) => set((x) => (k === "only" ? { ...x, only: null }
    : k.startsWith("f:") ? { ...x, f: x.f.filter((f) => f !== k.slice(2)) }
    : { ...x, min: Object.fromEntries(Object.entries(x.min).filter(([m]) => m !== k.slice(2))) }));
  const flip = (k: FilterKey) => set((x) => ({ ...x, f: x.f.includes(k) ? x.f.filter((f) => f !== k) : [...x.f, k] }));
  const choose = (o: Option) => {
    if (o.kind === "person") { remember(); setOpen(false); onPerson(o.x.r); }
    else if (o.kind === "recent") { set((x) => ({ ...x, q: o.text })); setOpen(false); }
    else if (o.kind === "only") { set((x) => ({ ...x, only: o.field })); q.current?.focus(); }
    else { const typed = words(st.q).length > 0; set((x) => ({ ...x, f: [...x.f, o.key], q: typed ? "" : x.q })); q.current?.focus(); }
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp") {
      e.preventDefault();
      if (!shown) { setOpen(true); return; }
      if (!flat.length) return;
      const n = flat.length, next = at < 0 ? (k === "ArrowDown" ? 0 : n - 1) : (at + (k === "ArrowDown" ? 1 : -1) + n) % n;
      setAt(next);
      document.getElementById(`pso-${next}`)?.scrollIntoView?.({ block: "nearest" });
    } else if (k === "Enter") {
      e.preventDefault();
      if (shown && at >= 0 && flat[at]) choose(flat[at]); else { remember(); setOpen(false); }
    } else if (k === "Escape") {
      if (shown) { e.preventDefault(); setOpen(false); } else clear();
    } else if (k === "Backspace" && !st.q) {
      const m = Object.keys(st.min).pop();
      if (m) drop(`m:${m}`); else if (st.f.length) drop(`f:${st.f[st.f.length - 1]}`); else if (st.only) drop("only");
    }
  };

  const on = isActive(st), n = st.f.length + Object.keys(st.min).length;
  const tokens: [string, string][] = [
    ...(st.only ? [["only", `${FIELD[st.only]} only`] as [string, string]] : []),
    ...st.f.map((k) => [`f:${k}`, FILTER_NAME[k]] as [string, string]),
    ...(Object.entries(st.min) as [MinKey, number][]).map(([k, val]) => [`m:${k}`, MIN_NAME[k](val)] as [string, string]),
  ];
  const placeholder = st.only ? `Type the ${FIELD[st.only].toLowerCase()}` : narrow ? "Name, handle or PAN" : "Name, handle, legal name, PAN ending or agreement";
  const chips = (
    <>
      {FILTERS.map(([k, l]) => {
        const c = v.chips[k], p = st.f.includes(k);
        return <button key={k} type="button" className="chip" aria-pressed={p} disabled={!c && !p} onClick={() => flip(k)}>{l}<em>{c}</em></button>;
      })}
      <button type="button" className="chip" onClick={() => { setSheet(false); setMore(true); }}>More numbers</button>
    </>
  );

  let idx = -1;
  const opt = (o: Option, body: ReactNode) => {
    idx += 1;
    const i = idx;
    return (
      <div key={optionKey(o)} id={`pso-${i}`} role="option" aria-selected={i === at} className={i === at ? "opt at" : "opt"} onClick={() => choose(o)}>{body}</div>
    );
  };
  const body = (o: Option): ReactNode => {
    if (o.kind === "person") {
      const { r, hits } = o.x, k = o.sub;
      return (
        <>
          <RoundFace row={r} small />
          <span>
            <b><MemberName userId={r.user_id} name={r.full_name ?? "Deleted account"}><Lit text={r.full_name ?? "Deleted account"} hits={hits.name} /></MemberName></b>
            <small>{k !== "handle" && `${FIELD[k]} `}<Lit text={fieldText(r, k)} hits={hits[k]} /></small>
          </span>
          <em>{TAB_NAME[r.status]}</em>
        </>
      );
    }
    if (o.kind === "recent") return <><History size={20} aria-hidden /><span>{o.text}</span><em>{o.n}</em></>;
    if (o.kind === "only") return <><Search size={20} aria-hidden /><span>{FIELD[o.field]}</span><em>{o.n}</em></>;
    return <><ListFilter size={20} aria-hidden /><span>{FILTER_NAME[o.key]}</span><em>{o.n}</em></>;
  };

  return (
    <>
      <div className="dock">
        <div className="bar" ref={bar}>
          <Search size={26} strokeWidth={2.4} className="ps-lead" aria-hidden />
          <div className="in">
            {tokens.map(([k, l]) => (
              <span key={k} className="tok">{l}<button type="button" aria-label={`Remove ${l}`} onClick={() => { drop(k); q.current?.focus(); }}><X size={16} strokeWidth={3} aria-hidden /></button></span>
            ))}
            <input ref={q} type="text" role="combobox" aria-label="Search photographers on every tab" aria-expanded={shown} aria-controls="ps-pop"
              aria-autocomplete="list" aria-activedescendant={shown && at >= 0 ? `pso-${at}` : undefined} autoComplete="off" spellCheck={false}
              enterKeyHint="search" maxLength={80} placeholder={placeholder} value={st.q}
              onChange={(e) => { const t = e.target.value; set((x) => ({ ...x, q: t })); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
          </div>
          <span className="num" role="status">{on && <><b>{v.ok.length}</b> found</>}</span>
          {(on || st.only) && <button type="button" className="ico" aria-label="Clear the search" onClick={() => { clear(); q.current?.focus(); }}><X size={22} strokeWidth={2.4} aria-hidden /></button>}
          {!on && !st.only && <kbd title="Press / to search">/</kbd>}
          <button type="button" className="ico filt" aria-label="Filters" onClick={() => { setOpen(false); setSheet(true); }}>
            <SlidersHorizontal size={24} aria-hidden />{n > 0 && <i>{n}</i>}
          </button>
          {shown && (
            <div className="pop" id="ps-pop" role="listbox" aria-label="Suggestions" onMouseDown={(e) => e.preventDefault()}>
              {s.left && <section><h3>{s.left.title}</h3>{s.left.options.map((o) => opt(o, body(o)))}</section>}
              {s.right.length > 0 && <section>{s.right.map((g) => <div key={g.title} className="grp"><h3>{g.title}</h3>{g.options.map((o) => opt(o, body(o)))}</div>)}</section>}
              <div className="keys">
                <span><kbd>↑</kbd><kbd>↓</kbd>Move</span><span><kbd>Enter</kbd>Choose</span><span><kbd>Esc</kbd>Close</span><span><kbd>⌫</kbd>Remove the last filter</span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="line ps-quick" role="group" aria-label="Filters">{chips}</div>
      <div className="line saved">
        <span>Saved</span>
        {saved.map((x, i) => (
          <span key={`${x.n}-${i}`} className="sv">
            <button type="button" onClick={() => set((y) => ({ ...y, ...JSON.parse(JSON.stringify(x.s)) as Saved["s"] }))}>{x.n}</button>
            <button type="button" aria-label={`Delete ${x.n}`} onClick={() => { const l = saved.filter((_, j) => j !== i); setSaved(l); keep("saved", l); }}><X size={16} strokeWidth={3} aria-hidden /></button>
          </span>
        ))}
        {on && <button type="button" className="link" onClick={() => setSaving(true)}>Save this search</button>}
      </div>

      <Dialog open={sheet} onOpenChange={setSheet}>
        <DialogContent className="mpa mpe-dlg sheet">
          <DialogHeader><DialogTitle>Filters</DialogTitle><DialogDescription className="sr-only">Choose what the list shows</DialogDescription></DialogHeader>
          <div className="sheetchips">{chips}</div>
          <div className="end">
            <button type="button" className="b" onClick={() => set((x) => ({ ...x, f: [], min: {} }))}>Clear filters</button>
            <button type="button" className="b go" onClick={() => setSheet(false)}>Show {v.here.length}</button>
          </div>
        </DialogContent>
      </Dialog>
      {more && <Numbers min={st.min} onClose={() => setMore(false)} onShow={(min) => { set((x) => ({ ...x, min })); setMore(false); }} />}
      {saving && (
        <SaveSearch first={saveName(st)} onClose={() => setSaving(false)} onSave={(name) => {
          const { q: qq, f, min, only, tab } = st;
          const l = [...saved, { n: name, s: JSON.parse(JSON.stringify({ q: qq, f, min, only, tab })) as Saved["s"] }];
          setSaved(l); keep("saved", l); setSaving(false); toast({ title: "Search saved" });
        }} />
      )}
    </>
  );
}


function Numbers({ min, onClose, onShow }: { min: SearchState["min"]; onClose: () => void; onShow: (m: SearchState["min"]) => void }) {
  const [val, setVal] = useState<Record<MinKey, string>>({ live: String(min.live ?? ""), sold: String(min.sold ?? ""), com: String(min.com ?? "") });
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const m: SearchState["min"] = {};
    for (const k of ["live", "sold", "com"] as MinKey[]) {
      const t = val[k].trim();
      if (t !== "" && Number.isFinite(Number(t)) && (Number(t) > 0 || k === "com")) m[k] = Number(t);
    }
    onShow(m);
  };
  const box = (k: MinKey, label: string, max?: number) => (
    <label htmlFor={`ps-m-${k}`}>{label}
      <input id={`ps-m-${k}`} type="number" min={0} max={max} inputMode={k === "com" ? "decimal" : "numeric"} value={val[k]} onChange={(e) => setVal((x) => ({ ...x, [k]: e.target.value }))} />
    </label>
  );
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="mpa mpe-dlg">
        <DialogHeader><DialogTitle>Numbers</DialogTitle><DialogDescription className="sr-only">Show only photographers with these numbers</DialogDescription></DialogHeader>
        <form className="frm" onSubmit={go}>
          {box("live", "Photos on sale, at least")}
          {box("sold", "Photos sold, at least")}
          {box("com", "Commission, at most %", 50)}
          <div className="end"><button type="button" className="b" onClick={onClose}>Cancel</button><button type="submit" className="b go">Show them</button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SaveSearch({ first, onClose, onSave }: { first: string; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(first);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="mpa mpe-dlg">
        <DialogHeader><DialogTitle>Save this search</DialogTitle><DialogDescription className="sr-only">Give the search a name</DialogDescription></DialogHeader>
        <form className="frm" onSubmit={(e) => { e.preventDefault(); const t = name.trim(); if (t) onSave(t); }}>
          <label htmlFor="ps-save-name">Name<input id="ps-save-name" type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="end"><button type="button" className="b" onClick={onClose}>Cancel</button><button type="submit" className="b go">Save</button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
