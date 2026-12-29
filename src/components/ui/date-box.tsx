/**
 * THE date / time box of the whole project (Owner, 29 Dec 2026, correction 83): one icon, one calendar, everywhere.
 *
 *   type="date"            value "2027-01-05"         shows 5 Jan 2027
 *   type="datetime-local"  value "2027-01-05T10:30"   shows 5 Jan 2027, 10:30   (this device's own time)
 *   type="time"            value "10:30"              shows 10:30, with a clock
 *
 * The values and `onChange={(e) => e.target.value}` are the ones of the browser's own <input>, so a form keeps its code.
 * The icon has the colour of the text: light on dark, dark on light, red with a mistake (aria-invalid). Its look is in
 * styles/date-box.css; change it there and it changes everywhere. src/__tests__/oneDateBox.test.ts keeps every other date
 * box out. "" = nothing chosen.
 */
import "@/styles/date-box.css";
import { useState, type CSSProperties } from "react";
import { format } from "date-fns";
import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { DateIcon } from "@/components/ui/date-icon";
import { inputBoxCls } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type DateBoxType = "date" | "datetime-local" | "time";
export interface DateBoxProps {
  type: DateBoxType;
  value: string | null | undefined;
  onChange: (e: { target: { value: string } }) => void;
  /** First and last day that can be chosen, written like the value. */
  min?: string;
  max?: string;
  /** Minutes between two choices of the minute list, in seconds like the browser's own `step`. */
  step?: number;
  id?: string;
  className?: string;
  style?: CSSProperties;
  /** The frame of the shared text box (components/ui/input). Without it `className` draws the box. */
  boxed?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** A must-have: no "Clear" in the calendar. */
  required?: boolean;
  /** Small text after the date, such as an age. */
  extra?: string;
  /** The calendar was closed. */
  onBlur?: () => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

const two = (n: number) => String(n).padStart(2, "0");
/** A day of this device's calendar as "2027-01-05", and back. */
export const dayText = (d: Date | null | undefined) => (d ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : "");
export function textDay(s: string | null | undefined): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}
/** A moment as "2027-01-05T10:30" in this device's time, and back. */
export const momentText = (d: Date | null | undefined) => (d ? `${dayText(d)}T${two(d.getHours())}:${two(d.getMinutes())}` : "");
export const textMoment = (s: string | null | undefined): Date | null => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s ?? "") ? new Date(s as string) : null);

const clockOf = (s: string) => /(?:^|T)(\d{2}):(\d{2})/.exec(s)?.slice(1, 3) as [string, string] | undefined;

export function dateBoxText(type: DateBoxType, value: string | null | undefined): string {
  const clock = clockOf(value ?? "")?.join(":") ?? "";
  if (type === "time") return clock;
  const day = textDay(value);
  return day ? format(day, "d MMM yyyy") + (type === "datetime-local" && clock ? `, ${clock}` : "") : "";
}

function Clocks({ value, step, onPick }: { value: [string, string] | undefined; step: number; onPick: (hh: string, mm: string) => void }) {
  const minutes = new Set(Array.from({ length: Math.ceil(60 / step) }, (_, i) => two(i * step)));
  if (value) minutes.add(value[1]);
  const [hh, mm] = value ?? ["", ""];
  return (
    <div className="dateclock">
      <Clock aria-hidden />
      <select aria-label="Hour" value={hh} onChange={(e) => onPick(e.target.value, mm || "00")}>
        {!value && <option value="">--</option>}
        {Array.from({ length: 24 }, (_, i) => <option key={i} value={two(i)}>{two(i)}</option>)}
      </select>
      <b aria-hidden>:</b>
      <select aria-label="Minutes" value={mm} onChange={(e) => onPick(hh || "00", e.target.value)}>
        {!value && <option value="">--</option>}
        {[...minutes].sort().map((m) => <option key={m} value={m}>{m}</option>)}
      </select>
    </div>
  );
}

export function DateBox({ type, value, onChange, min, max, step, id, className, style, boxed, placeholder, disabled, required, extra, onBlur, ...aria }: DateBoxProps) {
  const [open, setOpen] = useState(false);
  const text = dateBoxText(type, value), day = textDay(value), clock = clockOf(value ?? "");
  const from = textDay(min), to = textDay(max), today = new Date();
  const put = (v: string) => onChange({ target: { value: v } });
  const show = (o: boolean) => { setOpen(o); if (!o) onBlur?.(); };
  const pickDay = (d: Date | undefined) => {
    if (!d) return;
    if (type === "date") { put(dayText(d)); show(false); return; }
    // a first choice gets a time too: nine in the morning, or the next full hour for today
    const first = dayText(d) === dayText(today) ? two(Math.min(23, today.getHours() + 1)) : "09";
    put(`${dayText(d)}T${clock ? clock.join(":") : `${first}:00`}`);
  };
  const Icon = type === "time" ? Clock : DateIcon;
  return (
    // modal: inside a dialog two focus traps fought in WebKit and the calendar closed at once (found 4 Nov 2026)
    <Popover modal open={open} onOpenChange={show}>
      <PopoverTrigger asChild>
        <button type="button" role="combobox" id={id} disabled={disabled} style={style} aria-required={required || undefined} {...aria}
          data-empty={text ? undefined : ""} className={cn("datebox", boxed && inputBoxCls, className)}>
          <span>{text || placeholder || (type === "time" ? "Choose a time" : "Choose a date")}{text && extra && <small>{extra}</small>}</span>
          <Icon aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0 z-[200]" align="start" aria-label={type === "time" ? "Choose a time" : "Choose a date"}>
        {type !== "time" && (
          <Calendar mode="single" required={false} selected={day} onSelect={(d) => pickDay(d ?? day)} autoFocus captionLayout="dropdown" footer=""
            defaultMonth={day ?? (to && to < today ? to : from && from > today ? from : today)}
            startMonth={from ?? new Date(1940, 0)} endMonth={to ?? new Date(today.getFullYear() + 10, 11)}
            disabled={[...(from ? [{ before: from }] : []), ...(to ? [{ after: to }] : [])]} />
        )}
        {type !== "date" && <Clocks value={clock} step={Math.max(1, Math.round((step ?? 60) / 60))} onPick={(hh, mm) => put(type === "time" ? `${hh}:${mm}` : `${dayText(day ?? today)}T${hh}:${mm}`)} />}
        {(type !== "date" || (!required && text)) && (
          <div className="datefoot">
            {!required && text ? <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => { put(""); show(false); }}>Clear</Button> : <span />}
            {type !== "date" && <Button type="button" size="sm" className="min-h-11 px-6" onClick={() => show(false)}>OK</Button>}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
