// Phase 3B — Date + time picker for scheduling a post: the shared date box (ui/date-box) with the window of Phase 1,
// now+5min … now+90d (visual + hard). Emits a Date via onChange.

import { DateBox, dayText, momentText, textMoment } from "@/components/ui/date-box";

export interface ScheduleDateTimePickerProps {
  value: Date | null;
  onChange: (next: Date | null) => void;
  disabled?: boolean;
}

const MIN_MINUTES_AHEAD = 5;
const MAX_DAYS_AHEAD = 90;

export function ScheduleDateTimePicker({ value, onChange, disabled }: ScheduleDateTimePickerProps) {
  const maxDate = new Date();
  maxDate.setDate(maxDate.getDate() + MAX_DAYS_AHEAD);
  const minAllowed = new Date(Date.now() + MIN_MINUTES_AHEAD * 60 * 1000);
  const isTooSoon = !!value && value.getTime() < minAllowed.getTime();
  const isTooFar = !!value && value.getTime() > maxDate.getTime();
  const tzLabel = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/30 p-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>Schedule this post</span>
        <span className="ml-auto tabular-nums">{tzLabel}</span>
      </div>
      <DateBox
        type="datetime-local"
        boxed
        aria-label="Schedule this post"
        placeholder="Pick a date"
        value={momentText(value)}
        min={dayText(new Date())}
        max={dayText(maxDate)}
        disabled={disabled}
        aria-invalid={isTooSoon || isTooFar}
        onChange={(e) => onChange(textMoment(e.target.value))}
        className="max-w-[260px] text-sm"
      />
      {value && (isTooSoon || isTooFar) && (
        <div className="text-[11px] text-destructive">
          {isTooSoon
            ? `Must be at least ${MIN_MINUTES_AHEAD} minutes from now.`
            : `Must be within ${MAX_DAYS_AHEAD} days from now.`}
        </div>
      )}
    </div>
  );
}
