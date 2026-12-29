/** The left side of the course editor: the course page, the modules and their lessons. Drag them, or use the small menu. */
import { useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, Copy, GraduationCap, GripVertical, MoreVertical, Plus, Trash2 } from "lucide-react";
import { KIND_ICON } from "@/components/course/CoursePage";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/core/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { allLessons, copyLesson, KIND_WORDS, lessonsText, newLesson, newModule, placeLesson, stepLesson, timeText, totalMinutes, type CourseDoc, type CourseModule, type Lesson, type LessonKind } from "@/lib/courses/course";
import { cn } from "@/lib/utils";

export const KINDS: LessonKind[] = ["video", "text", "quiz", "work"];
type Held = { kind: "lesson" | "module"; id: string } | null;

export default function Outline({ doc, at, onOpen, edit }: { doc: CourseDoc; at: string; onOpen: (at: string) => void; edit: (fn: (d: CourseDoc) => CourseDoc) => void }) {
  const [held, setHeld] = useState<Held>(null);
  const [over, setOver] = useState<string | null>(null);
  const mods = doc.modules, lessons = allLessons(doc);
  const setMods = (fn: (m: CourseModule[]) => CourseModule[]) => edit((d) => ({ ...d, modules: fn(d.modules) }));

  const add = (mid: string, kind: LessonKind) => {
    const l = newLesson(kind);
    setMods((ms) => ms.map((m) => (m.id === mid ? { ...m, lessons: [...m.lessons, l] } : m)));
    onOpen(l.id);
  };
  const removeLesson = (l: Lesson) => {
    const m = mods.find((x) => x.lessons.includes(l)), i = m?.lessons.indexOf(l) ?? 0;
    setMods((ms) => ms.map((x) => ({ ...x, lessons: x.lessons.filter((y) => y.id !== l.id) })));
    if (at === l.id) onOpen("page");
    toast({
      title: `“${l.title.trim() || "Lesson without a name"}” is deleted`,
      action: <ToastAction altText="Undo" onClick={() => setMods((ms) => { const to = ms.find((x) => x.id === m?.id) ?? ms[0]; return to ? ms.map((x) => (x === to ? { ...x, lessons: [...x.lessons.slice(0, i), l, ...x.lessons.slice(i)] } : x)) : [{ ...newModule("Module 1"), lessons: [l] }]; })}>Undo</ToastAction>,
    });
  };
  const removeModule = (m: CourseModule) => {
    const i = mods.indexOf(m);
    setMods((ms) => ms.filter((x) => x.id !== m.id));
    if (m.lessons.some((l) => l.id === at)) onOpen("page");
    toast({
      title: `“${m.title.trim() || "Module"}” ${m.lessons.length ? `and its ${lessonsText(m.lessons.length)} are` : "is"} deleted`,
      action: <ToastAction altText="Undo" onClick={() => setMods((ms) => [...ms.slice(0, i), m, ...ms.slice(i)])}>Undo</ToastAction>,
    });
  };
  const moveModule = (id: string, to: number) => setMods((ms) => { const m = ms.find((x) => x.id === id), rest = ms.filter((x) => x.id !== id); return m ? [...rest.slice(0, to), m, ...rest.slice(to)] : ms; });

  const start = (h: Held) => (e: DragEvent) => { e.stopPropagation(); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", h?.id ?? ""); setHeld(h); };
  const stop = () => { setHeld(null); setOver(null); };
  /** A lesson dropped on a lesson goes before it; on a module, to its end. A module dropped on a module goes before it. */
  const target = (key: string, wants: "lesson" | "module" | "both", drop: (h: NonNullable<Held>) => void) => ({
    onDragOver: (e: DragEvent) => { if (!held || (wants !== "both" && held.kind !== wants)) return; e.preventDefault(); e.stopPropagation(); if (over !== key) setOver(key); },
    onDrop: (e: DragEvent) => { if (!held || (wants !== "both" && held.kind !== wants)) return; e.preventDefault(); e.stopPropagation(); if (held.id !== key) drop(held); stop(); },
  });

  return (
    <nav className="out" aria-label="Parts of the course">
      <button type="button" className="pg" aria-pressed={at === "page"} onClick={() => onOpen("page")}><GraduationCap size={18} aria-hidden /> Course page</button>
      {mods.map((m, mi) => (
        <section key={m.id} className={cn(held?.id === m.id && "drag", over === m.id && held && held.id !== m.id && held.kind === "module" && "to")}
          {...target(m.id, "both", (h) => (h.kind === "module" ? moveModule(h.id, mods.filter((x) => x.id !== h.id).findIndex((x) => x.id === m.id)) : setMods((ms) => placeLesson(ms, h.id, m.id, 1e6))))}>
          <header>
            <span draggable onDragStart={start({ kind: "module", id: m.id })} onDragEnd={stop} className="hidden cursor-grab text-muted-foreground lg:block" title="Drag the module" aria-hidden><GripVertical size={16} /></span>
            <input value={m.title} maxLength={200} aria-label={`Name of module ${mi + 1}`} placeholder={`Module ${mi + 1}`} onChange={(e) => setMods((ms) => ms.map((x) => (x.id === m.id ? { ...x, title: e.target.value } : x)))} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild><button type="button" className="ib" aria-label={`More for ${m.title || `module ${mi + 1}`}`}><MoreVertical size={16} aria-hidden /></button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={mi === 0} onSelect={() => moveModule(m.id, mi - 1)}><ArrowUp className="mr-2 h-4 w-4" /> Move module up</DropdownMenuItem>
                <DropdownMenuItem disabled={mi === mods.length - 1} onSelect={() => moveModule(m.id, mi + 1)}><ArrowDown className="mr-2 h-4 w-4" /> Move module down</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => removeModule(m)}><Trash2 className="mr-2 h-4 w-4" /> Delete module</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
          <ul>
            {m.lessons.map((l) => {
              const Icon = KIND_ICON[l.kind], name = l.title.trim() || "Lesson without a name";
              return (
                <li key={l.id} draggable onDragStart={start({ kind: "lesson", id: l.id })} onDragEnd={stop} className={cn(at === l.id && "on", held?.id === l.id && "drag", over === l.id && held?.id !== l.id && "to")}
                  {...target(l.id, "lesson", (h) => setMods((ms) => placeLesson(ms, h.id, m.id, m.lessons.filter((x) => x.id !== h.id).findIndex((x) => x.id === l.id))))}>
                  <button type="button" aria-current={at === l.id ? "true" : undefined} onClick={() => onOpen(l.id)}>
                    <Icon size={16} aria-hidden /><span><b>{name}</b><small>{KIND_WORDS[l.kind]}{l.minutes ? `, ${timeText(l.minutes)}` : ""}{l.free_sample ? ", free sample" : ""}</small></span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><button type="button" className="ib" aria-label={`More for ${name}`}><MoreVertical size={16} aria-hidden /></button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem disabled={!stepLesson(mods, l.id, -1)} onSelect={() => setMods((ms) => stepLesson(ms, l.id, -1) ?? ms)}><ArrowUp className="mr-2 h-4 w-4" /> Move up</DropdownMenuItem>
                      <DropdownMenuItem disabled={!stepLesson(mods, l.id, 1)} onSelect={() => setMods((ms) => stepLesson(ms, l.id, 1) ?? ms)}><ArrowDown className="mr-2 h-4 w-4" /> Move down</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => { const c = copyLesson(mods, l.id); if (c) { setMods(() => c.modules); onOpen(c.id); } }}><Copy className="mr-2 h-4 w-4" /> Make a copy</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => removeLesson(l)}><Trash2 className="mr-2 h-4 w-4" /> Delete lesson</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              );
            })}
          </ul>
          <div className="addl">
            <small>Add a lesson</small>
            {KINDS.map((k) => { const Icon = KIND_ICON[k]; return <button key={k} type="button" aria-label={`Add a ${KIND_WORDS[k].toLowerCase()} lesson`} onClick={() => add(m.id, k)}><Icon size={15} aria-hidden /> {KIND_WORDS[k]}</button>; })}
          </div>
        </section>
      ))}
      <Button type="button" variant="outline" onClick={() => setMods((ms) => [...ms, newModule(`Module ${ms.length + 1}`)])}><Plus /> Add a module</Button>
      <p className="soft">{lessonsText(lessons.length)}{totalMinutes(lessons) > 0 && `, ${timeText(totalMinutes(lessons))}`}</p>
    </nav>
  );
}
