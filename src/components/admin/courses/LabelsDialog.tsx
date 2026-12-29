/** The labels that can stand on a course picture: name, colour, new, delete. "Done" stores the whole list in one step. */
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/core/use-toast";
import { courseErrorText, saveCourseLabels, type CourseLabel } from "@/lib/courses/api";

const COLOURS = ["#a855f7", "#0ea5e9", "#22c55e", "#f59e0b", "#ef4444", "#ec4899"];

export default function LabelsDialog({ labels, used, onSaved, onClose }: { labels: CourseLabel[]; used: (name: string) => number; onSaved: () => void; onClose: () => void }) {
  const [list, setList] = useState(labels.map((l) => ({ ...l, was: l.name })));
  const [busy, setBusy] = useState(false);
  const names = list.map((l) => l.name.trim().toLowerCase());
  const bad = names.includes("") ? "Every label needs a name." : new Set(names).size !== names.length ? "Two labels have the same name." : null;
  const set = (i: number, p: Partial<CourseLabel>) => setList((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const save = async () => {
    setBusy(true);
    try {
      await saveCourseLabels(list.map(({ id, name, colour }) => ({ id, name: name.trim(), colour })));
      toast({ title: "The labels are changed" });
      onSaved();
    } catch (e) { setBusy(false); toast({ title: "Not saved", description: courseErrorText(e), variant: "destructive" }); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Labels</DialogTitle><DialogDescription className="text-left">A new name or colour changes on all courses that have the label.</DialogDescription></DialogHeader>
        <div className="crs max-h-[50dvh] overflow-y-auto p-0.5">
          <ul className="grid gap-2">
            {list.map((l, i) => {
              const n = l.id ? used(l.was) : 0;
              return (
                <li key={l.id ?? `new-${i}`} className="grid grid-cols-[42px_minmax(0,1fr)_auto_36px] items-center gap-2">
                  <input type="color" value={l.colour} aria-label={`Colour of ${l.name || "the new label"}`} onChange={(e) => set(i, { colour: e.target.value })} className="h-[38px] w-[42px] cursor-pointer rounded-lg border border-border bg-transparent p-1" />
                  <input value={l.name} maxLength={40} autoFocus={!l.id && !l.name} aria-label={`Name of label ${i + 1}`} placeholder="Name of the label" onChange={(e) => set(i, { name: e.target.value })} />
                  <small className="whitespace-nowrap">{n === 1 ? "1 course" : `${n} courses`}</small>
                  <button type="button" className="ib" aria-label={`Delete ${l.name || "the new label"}`} title="Delete" onClick={() => setList((x) => x.filter((_, k) => k !== i))}><Trash2 size={18} aria-hidden /></button>
                </li>
              );
            })}
          </ul>
          {bad && <p role="alert" className="over mt-3 text-sm">{bad}</p>}
        </div>
        <DialogFooter className="gap-2 sm:justify-between sm:gap-0">
          <Button type="button" variant="outline" disabled={list.length >= 30} onClick={() => setList((l) => [...l, { id: null, name: "", colour: COLOURS[l.length % COLOURS.length], was: "" }])}><Plus /> Add a label</Button>
          <Button type="button" disabled={busy || !!bad} onClick={() => void save()}>{busy && <Loader2 className="animate-spin" />} Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
