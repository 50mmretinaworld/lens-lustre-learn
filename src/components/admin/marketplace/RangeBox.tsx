/**
 * One box for a range of days ("1 Dec to 29 Dec", calendar icon): a click opens the calendar, a first and a last day are
 * pressed. Days are "YYYY-MM-DD" in India time. null = all dates. Used by Admin → Orders (SQL 20261229_8270).
 */
import { useState } from "react";
import { Calendar as CalendarIcon } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface Days { from: string; to: string }

const toDate = (d: string) => { const [y, m, x] = d.split("-").map(Number); return new Date(y, m - 1, x); };
const toDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "1 Dec to 29 Dec"; the year is added when it is not this year; one day alone is "28 Dec". */
export function daysWords(r: Days | null, thisYear = new Date().getFullYear()): string {
  if (!r) return "All dates";
  const w = (d: string) => toDate(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(Number(d.slice(0, 4)) !== thisYear ? { year: "numeric" } : {}) });
  return r.from === r.to ? w(r.from) : `${w(r.from)} to ${w(r.to)}`;
}

export function RangeBox({ value, onChange, label, quick }: { value: Days | null; onChange: (r: Days | null) => void; label: string; quick: [string, Days | null][] }) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState<DateRange | undefined>(undefined);
  const shown: DateRange | undefined = picking ?? (value ? { from: toDate(value.from), to: toDate(value.to) } : undefined);
  // the first press is the first day, the second press the last day (pressed the other way round, they swap)
  const pick = (_r: DateRange | undefined, day: Date) => {
    if (!picking?.from) { setPicking({ from: day, to: undefined }); return; }
    const [a, b] = picking.from <= day ? [picking.from, day] : [day, picking.from];
    onChange({ from: toDay(a), to: toDay(b) });
    setPicking(undefined);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setPicking(undefined); }}>
      <PopoverTrigger asChild>
        <button type="button" className="mpf-dt" aria-label={`${label}: ${daysWords(value)}`}><span>{daysWords(value)}</span><CalendarIcon size={18} aria-hidden /></button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar mode="range" selected={shown} onSelect={pick} defaultMonth={shown?.from} numberOfMonths={1} />
        <div className="flex flex-wrap gap-2 border-t p-2">
          {quick.map(([t, r]) => (
            <button key={t} type="button" className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-accent" onClick={() => { onChange(r); setPicking(undefined); setOpen(false); }}>{t}</button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
