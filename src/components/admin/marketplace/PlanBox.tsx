/**
 * The day and time boxes of "Publish later" (Admin → Marketplace, item 45). They take the props of the project's one
 * date box, components/ui/date-box `DateBox` (PR #1619, branch feat/one-calendar): `type`, `value` ("2026-12-31" or
 * "00:00"), `onChange={(e) => e.target.value}`, `step` in seconds. Until that branch is here they are a list of the next
 * 61 days (India) and of the times in steps of `step`; once it is here, `<PlanBox` becomes `<DateBox` and this file goes.
 * No browser date box (src/__tests__/oneDateBox.test.ts on that branch refuses one).
 */
import { CalendarDays, Clock } from "lucide-react";

const two = (n: number) => String(n).padStart(2, "0");
/** Today in India as "2026-12-29". */
export const indiaDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
const dayWords = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function planDays(from: string, n = 61): [string, string][] {
  const [y, m, d] = from.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const t = new Date(Date.UTC(y, m - 1, d + i));
    return [`${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`, dayWords.format(t)];
  });
}
export function planTimes(stepMinutes: number): string[] {
  return Array.from({ length: Math.ceil(1440 / stepMinutes) }, (_, i) => `${two(Math.floor((i * stepMinutes) / 60))}:${two((i * stepMinutes) % 60)}`);
}

export interface PlanBoxProps {
  type: "date" | "time";
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  /** First day that can be chosen ("2026-12-29"); today in India when left out. */
  min?: string;
  /** Seconds between two times (300 = every 5 minutes). */
  step?: number;
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

export function PlanBox({ type, value, onChange, min, step = 300, id, ...aria }: PlanBoxProps) {
  const options = type === "date" ? planDays(min ?? indiaDay()) : planTimes(Math.max(1, Math.round(step / 60))).map((t) => [t, t] as [string, string]);
  const Icon = type === "date" ? CalendarDays : Clock;
  return (
    <span className="planbox" data-bad={aria["aria-invalid"] ? "" : undefined}>
      <select id={id} value={value} onChange={(e) => onChange({ target: { value: e.target.value } })} {...aria}>
        {!options.some(([v]) => v === value) && <option value={value}>{value || (type === "date" ? "Choose a day" : "Choose a time")}</option>}
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      <Icon aria-hidden />
    </span>
  );
}
