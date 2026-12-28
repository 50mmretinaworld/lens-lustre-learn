/** The last look before an article goes live: now, or by itself at a set time. */
import { useState } from "react";
import { Bell, Loader2 } from "lucide-react";
import { CheckList } from "@/components/journal/studio/DetailsPanel";
import type { Check } from "@/components/journal/studio/checks";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** What <input type="datetime-local"> reads and writes: this device's own time. */
const toLocal = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const tomorrowNine = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; };

export default function PublishDialog({ checks, saving, publishAt, onNow, onLater, onStop, onClose }: {
  checks: Check[]; saving: boolean; publishAt: string | null; onNow: () => void; onLater: (at: Date) => void; onStop: () => void; onClose: () => void;
}) {
  const [later, setLater] = useState(publishAt !== null);
  const [time, setTime] = useState(() => toLocal(publishAt ? new Date(publishAt) : tomorrowNine()));
  const blocked = checks.some((c) => c.must && !c.ok);
  const at = new Date(time);
  const past = Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 60_000;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Publish this article?</DialogTitle>
          <DialogDescription className="flex items-start gap-2 text-left"><Bell className="mt-0.5 h-4 w-4 shrink-0" /> The first time an article is published, every member gets a notification.</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="When" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {([[false, "Now"], [true, "At a set time"]] as const).map(([v, label]) => (
            <button key={label} type="button" role="radio" aria-checked={later === v} onClick={() => setLater(v)} className={cn("h-9 rounded-md text-sm font-medium transition-colors", later === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>
          ))}
        </div>
        {later && (
          <div className="space-y-1.5">
            <Input type="datetime-local" step={300} value={time} min={toLocal(new Date())} onChange={(e) => setTime(e.target.value)} aria-label="Date and time" aria-invalid={past} className="dark:[color-scheme:dark]" />
            <p className={cn("text-xs", past ? "text-destructive" : "text-muted-foreground")}>{past ? "Choose a time that is still to come." : "Your own local time, to within five minutes. You can keep writing until then."}</p>
          </div>
        )}
        <div className="max-h-[38vh] overflow-y-auto rounded-xl border border-border p-4"><CheckList checks={checks} /></div>
        <DialogFooter className="gap-2 sm:gap-0">
          {publishAt ? <Button variant="outline" onClick={onStop} disabled={saving}>Stop the timer</Button> : <Button variant="outline" onClick={onClose}>Keep writing</Button>}
          {later
            ? <Button onClick={() => onLater(at)} disabled={blocked || saving || past}>{saving && <Loader2 className="animate-spin" />} {publishAt ? "Change the time" : "Set the time"}</Button>
            : <Button onClick={onNow} disabled={blocked || saving}>{saving && <Loader2 className="animate-spin" />} Publish now</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
