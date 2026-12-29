/** The course editor's side list of earlier versions, and the last look before a course goes on the site. */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { CheckList } from "@/components/journal/studio/DetailsPanel";
import { toLocal, tomorrowNine } from "@/components/journal/studio/PublishDialog";
import { versionTime } from "@/components/journal/studio/VersionList";
import { Button } from "@/components/ui/button";
import { DateBox } from "@/components/ui/date-box";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { courseVersions } from "@/lib/courses/api";
import { allLessons, lessonsText, readDoc, type Check, type CourseDoc } from "@/lib/courses/course";
import { cn } from "@/lib/utils";

export interface CourseVersion { id: string; at: string; doc: CourseDoc }

export function CourseVersions({ courseId, openId, onOpen }: { courseId: string; openId: string | null; onOpen: (v: CourseVersion) => void }) {
  const [list, setList] = useState<CourseVersion[] | "error" | null>(null);
  useEffect(() => {
    let live = true;
    courseVersions(courseId).then((v) => { if (live) setList(v.map((x) => ({ id: x.id, at: x.at, doc: readDoc(x.doc) }))); }, () => { if (live) setList("error"); });
    return () => { live = false; };
  }, [courseId]);
  if (list === null) return <Loader2 className="mx-auto mt-10 h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />;
  if (list === "error") return <p className="p-4 text-sm text-destructive">The versions could not be loaded. Close this and try again.</p>;
  if (!list.length) return <p className="p-4 text-sm text-muted-foreground">No earlier version yet. One is kept each time the course is changed in a new sitting.</p>;
  return (
    <ul className="space-y-1 p-2">
      {list.map((v) => (
        <li key={v.id}>
          <button type="button" onClick={() => onOpen(v)} aria-pressed={openId === v.id} className={cn("block w-full rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted", openId === v.id && "bg-primary/10")}>
            <span className="block text-sm font-medium text-foreground">{versionTime(v.at)}</span>
            <span className="block truncate text-xs text-muted-foreground">{lessonsText(allLessons(v.doc).length)}, {v.doc.course.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** `first`: the course was never on the site, so members can be told about it once. */
export function CoursePublish({ checks, saving, live, first, publishAt, tellAll, onNow, onLater, onStop, onClose }: {
  checks: Check[]; saving: boolean; live: boolean; first: boolean; publishAt: string | null; tellAll: boolean;
  onNow: (tell: boolean) => void; onLater: (at: Date, tell: boolean) => void; onStop: () => void; onClose: () => void;
}) {
  const [later, setLater] = useState(publishAt !== null);
  const [time, setTime] = useState(() => toLocal(publishAt ? new Date(publishAt) : tomorrowNine()));
  const [tell, setTell] = useState(tellAll);
  const blocked = checks.some((c) => c.must && !c.ok);
  const at = new Date(time), past = Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 60_000;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{blocked ? "Almost ready" : live ? "Ready to update" : "Ready to publish"}</DialogTitle>
          <DialogDescription className="text-left">
            {live ? "The course stays in its place. Its publish date does not change." : blocked ? "The points marked “Needed” must be done first." : "Members can join as soon as it is on the site."}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[42dvh] overflow-y-auto rounded-xl border border-border p-4"><CheckList checks={checks} /></div>
        {!live && (
          <>
            <div role="radiogroup" aria-label="When" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              {([[false, "Now"], [true, "Later, by itself"]] as const).map(([v, label]) => (
                <button key={label} type="button" role="radio" aria-checked={later === v} onClick={() => setLater(v)} className={cn("h-9 rounded-md text-sm font-medium transition-colors", later === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>
              ))}
            </div>
            {later && (
              <div className="space-y-1.5">
                <DateBox boxed required type="datetime-local" step={300} value={time} min={toLocal(new Date())} onChange={(e) => setTime(e.target.value)} aria-label="Day and time" aria-invalid={past} />
                <p className={cn("text-xs", past ? "text-destructive" : "text-muted-foreground")}>{past ? "Choose a time that is still to come." : "Your own local time, to within five minutes. You can keep writing until then."}</p>
              </div>
            )}
            {first && <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} className="h-[17px] w-[17px] accent-primary" /> Tell all members once</label>}
          </>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          {publishAt && !live ? <Button variant="outline" onClick={onStop} disabled={saving}>Stop the timer</Button> : <Button variant="outline" onClick={onClose}>Back to writing</Button>}
          {!live && later
            ? <Button onClick={() => onLater(at, first && tell)} disabled={blocked || saving || past}>{saving && <Loader2 className="animate-spin" />} {publishAt ? "Change the time" : "Set the time"}</Button>
            : <Button onClick={() => onNow(first && tell)} disabled={blocked || saving}>{saving && <Loader2 className="animate-spin" />} {live ? "Update" : "Publish"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
