/** Small form pieces shared by the course editor and Admin → Courses. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";

/** A number that can be empty while it is typed. Reports null for an empty box; leaving the box brings it into its range. */
export function NumberBox({ value, onChange, onLeave, min = 0, max = 100_000_000, step, id, label }: {
  value: number | null; onChange: (n: number | null) => void; onLeave?: () => void; min?: number; max?: number; step?: number; id?: string; label?: string;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(value === null ? "" : String(value)); }, [value]);
  const read = (s: string) => { const n = Number(s.replace(",", ".")); return s.trim() === "" || !Number.isFinite(n) ? null : Math.min(max, Math.max(min, step && step < 1 ? n : Math.round(n))); };
  return (
    <input id={id} aria-label={label} inputMode={step && step < 1 ? "decimal" : "numeric"} value={text}
      onFocus={() => { typing.current = true; }} onChange={(e) => { const s = e.target.value.replace(/[^\d.,]/g, ""); setText(s); onChange(read(s)); }}
      onBlur={() => { typing.current = false; const n = read(text); setText(n === null ? "" : String(n)); onLeave?.(); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  );
}

export function SwitchRow({ label, hint, on, onChange }: { label: string; hint?: ReactNode; on: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return <div className="sw"><div><label htmlFor={id}>{label}</label>{hint && <small>{hint}</small>}</div><Switch id={id} checked={on} onCheckedChange={onChange} /></div>;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="f"><label htmlFor={id}>{label}</label>{children(id)}{hint && <small>{hint}</small>}</div>;
}
export function Pick<T extends string>({ label, hint, value, options, onChange }: { label: string; hint?: ReactNode; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return <Field label={label} hint={hint}>{(id) => <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Field>;
}

/** "Numbers people see": typed by the admin, not counted (Owner's decision). */
export function ShownNumbers({ students, rating, count, onChange, onLeave, hint }: { students: number; rating: number; count: number; onChange: (p: { students?: number; rating?: number; count?: number }) => void; onLeave?: () => void; hint?: ReactNode }) {
  return (
    <div className="f">
      <span className="lb">Numbers people see</span>
      <div className="three">
        <span><NumberBox label="Students shown" value={students} onChange={(n) => onChange({ students: n ?? 0 })} onLeave={onLeave} /><small>students</small></span>
        <span><NumberBox label="Rating shown" value={rating} max={5} step={0.1} onChange={(n) => onChange({ rating: n ?? 0 })} onLeave={onLeave} /><small>rating</small></span>
        <span><NumberBox label="Number of ratings shown" value={count} onChange={(n) => onChange({ count: n ?? 0 })} onLeave={onLeave} /><small>ratings</small></span>
      </div>
      {hint && <small>{hint}</small>}
    </div>
  );
}
