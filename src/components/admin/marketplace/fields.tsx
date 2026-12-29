/** Admin → Marketplace: the small pieces its pages are made of. A field knows its place in the draft ("hero.title"). */
import OptimizedImage from "@/components/OptimizedImage";
import { useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Menu, Plus, X } from "lucide-react";
import { useDraft } from "./draft";
import { pictureUrl, type ShopPage } from "@/lib/marketplace/page";
import { requiredOf } from "@/lib/marketplace/pageChanges";
import { cn } from "@/lib/utils";
import { DateBox } from "@/components/ui/date-box";

export function Box({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="p"><header><h3>{title}</h3>{action}</header>{children}</section>;
}
export function Btn({ tone, className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "go" | "bad" }) {
  return <button type="button" className={cn("b", tone, className)} {...p} />;
}
export function IconBtn({ label, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className="ib" aria-label={label} title={label} {...p} />;
}
export const Hint = ({ children }: { children: ReactNode }) => <p className="hint">{children}</p>;
export const Tag = ({ tone, children }: { tone?: "ok" | "bad" | "wn"; children: ReactNode }) => <span className={cn("tag", tone)}>{children}</span>;

/** A label, one control and its short help. `error` stands in red under the box (items 15 72 73); the control reads it. */
export function Labeled({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: ReactNode; children: (id: string, errorId?: string) => ReactNode }) {
  const id = useId();
  return <div className={cn("f", error ? "bad" : undefined)}><label htmlFor={id}>{label}</label>{children(id, error ? `${id}-er` : undefined)}{error ? <small className="er" id={`${id}-er`}>{error}</small> : hint && <small>{hint}</small>}</div>;
}

interface F { k: string; label: string; hint?: string }
/** A text of the draft. A box that must not be empty (lib/marketplace/pageChanges REQUIRED) says so as soon as it is empty. */
export function Text({ k, label, hint, max = 80, error, count }: F & { max?: number; error?: string; count?: number }) {
  const d = useDraft();
  const v = String(d.get(k) ?? ""), need = requiredOf(k);
  const over = count !== undefined && v.length > count;
  const bad = error ?? (need && !v.trim() ? need.message : undefined) ?? (over ? `${v.length} of ${count} letters. Google cuts the end.` : undefined);
  return (
    <Labeled label={label} hint={count !== undefined ? `${v.length} of ${count} letters.` : hint} error={bad}>{(id, er) => (
      <input id={id} value={v} maxLength={max} aria-required={need ? true : undefined} aria-invalid={bad ? true : undefined} aria-describedby={er} onChange={(e) => d.set(k, e.target.value)} />
    )}</Labeled>
  );
}
export function Area({ k, label, hint, rows = 2, max = 400 }: F & { rows?: number; max?: number }) {
  const d = useDraft();
  return <Labeled label={label} hint={hint}>{(id) => <textarea id={id} rows={rows} value={String(d.get(k) ?? "")} maxLength={max} onChange={(e) => d.set(k, e.target.value)} />}</Labeled>;
}
export function DateField({ k, label }: F) {
  const d = useDraft();
  return <Labeled label={label}>{(id) => <DateBox id={id} type="date" value={String(d.get(k) ?? "")} onChange={(e) => d.set(k, e.target.value)} />}</Labeled>;
}
export function Range({ k, label, hint, max = 70 }: F & { max?: number }) {
  const d = useDraft();
  return <Labeled label={label} hint={hint}>{(id) => <input id={id} type="range" min={0} max={max} value={Number(d.get(k) ?? 0)} onChange={(e) => d.set(k, Number(e.target.value))} />}</Labeled>;
}
export function Choose({ k, label, hint, options }: F & { options: readonly (readonly [string, string])[] }) {
  const d = useDraft();
  return (
    <Labeled label={label} hint={hint}>{(id) => (
      <select id={id} value={String(d.get(k) ?? "")} onChange={(e) => d.set(k, e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
    )}</Labeled>
  );
}
export function SwitchInput(p: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "role">) {
  return <input type="checkbox" role="switch" {...p} />;
}
export function Toggle({ k, label, hint }: F) {
  const d = useDraft(), id = useId();
  return (
    <div className="sw">
      <div><label htmlFor={id}>{label}</label>{hint && <small>{hint}</small>}</div>
      <SwitchInput id={id} checked={d.get(k) === true} onChange={(e) => d.set(k, e.target.checked)} />
    </div>
  );
}
export function Segment({ k, label, hint, options }: F & { options: readonly (readonly [string, string])[] }) {
  const d = useDraft();
  return (
    <div className="f">
      <span className="lb">{label}</span>
      <div className="seg" role="group" aria-label={label}>{options.map(([v, t]) => <button key={v} type="button" aria-pressed={d.get(k) === v} onClick={() => d.set(k, v)}>{t}</button>)}</div>
      {hint && <small>{hint}</small>}
    </div>
  );
}
export const same = (...w: string[]) => w.map((x) => [x, x] as const);

export function Tabs<T extends string>({ label, value, onPick, options }: { label: string; value: T; onPick: (v: T) => void; options: readonly (readonly [T, ReactNode])[] }) {
  return <div className="tabs" role="group" aria-label={label}>{options.map(([v, t]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}>{t}</button>)}</div>;
}

export function Picture({ value, className }: { value: string | null | undefined; className?: string }) {
  const src = pictureUrl(value);
  return src ? <OptimizedImage src={src} alt="" className={className} /> : null;
}

export function Chips({ items, onRemove }: { items: string[]; onRemove: (i: number) => void }) {
  if (!items.length) return null;
  return <div className="chips">{items.map((t, i) => <span key={t}>{t}<button type="button" aria-label={`Remove ${t}`} onClick={() => onRemove(i)}><X size={15} aria-hidden /></button></span>)}</div>;
}
/** One box and "Add". `onAdd` answers a text when the word cannot be added. `onTyped` hears what is typed but not added yet. */
export function Adder({ label, onAdd, onTyped, inputMode }: { label: string; onAdd: (v: string) => string | void; onTyped?: (v: string) => void; inputMode?: "decimal" | "text" }) {
  const [v, setV] = useState(""), [err, setErr] = useState<string | null>(null);
  return (
    <form className="add" noValidate onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); const w = v.trim(); if (!w) return; const bad = onAdd(w); setErr(typeof bad === "string" ? bad : null); if (!bad) { setV(""); onTyped?.(""); } }}>
      <input value={v} maxLength={60} inputMode={inputMode} aria-label={label} placeholder={label} onChange={(e) => { setV(e.target.value); setErr(null); onTyped?.(e.target.value.trim()); }} />
      <button className="b"><Plus size={18} aria-hidden />Add</button>
      {err && <small role="alert" className="basis-full">{err}</small>}
    </form>
  );
}

/** Moves one row of a list up or down. */
export function UpDown({ i, n, name, onMove }: { i: number; n: number; name: string; onMove: (to: number) => void }) {
  return (
    <span className="ud">
      <IconBtn label={`Move ${name} up`} disabled={i === 0} onClick={() => onMove(i - 1)}><ArrowUp size={18} aria-hidden /></IconBtn>
      <IconBtn label={`Move ${name} down`} disabled={i === n - 1} onClick={() => onMove(i + 1)}><ArrowDown size={18} aria-hidden /></IconBtn>
    </span>
  );
}
/** The handle of a row in a list: drag it (mouse or finger) to the new place, or press the arrow keys on it. */
export function DragHandle({ i, n, name, onMove }: { i: number; n: number; name: string; onMove: (to: number) => void }) {
  const to = useRef<number | null>(null);
  const rowsOf = (e: PointerEvent<HTMLButtonElement>) => Array.from(e.currentTarget.closest("ul")?.children ?? []);
  const mark = (e: PointerEvent<HTMLButtonElement>, t: number | null) => rowsOf(e).forEach((r, k) => { r.classList.toggle("over", k === t && k !== i); r.classList.toggle("drag", t !== null && k === i); });
  const end = (e: PointerEvent<HTMLButtonElement>, keep: boolean) => { const t = to.current; to.current = null; mark(e, null); if (keep && t !== null && t !== i) onMove(t); };
  return (
    <button type="button" className="ib hdl" aria-label={`Move ${name}: drag, or use the arrow keys`}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); to.current = i; mark(e, i); }}
      onPointerMove={(e) => { if (to.current === null) return; const at = rowsOf(e).findIndex((r) => e.clientY < r.getBoundingClientRect().bottom); to.current = at < 0 ? n - 1 : at; mark(e, to.current); }}
      onPointerUp={(e) => end(e, true)} onPointerCancel={(e) => end(e, false)}
      onKeyDown={(e) => { const t = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1; if (t < 0 || t >= n) return; e.preventDefault(); onMove(t); }}><Menu size={18} aria-hidden /></button>
  );
}
export function moved<T>(list: T[], from: number, to: number): T[] {
  const l = [...list];
  l.splice(to, 0, ...l.splice(from, 1));
  return l;
}
export const moveIn = (key: "sections" | "cats", from: number, to: number) => (doc: ShopPage) => { (doc[key] as unknown[]) = moved(doc[key] as unknown[], from, to); };
