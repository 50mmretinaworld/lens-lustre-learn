/**
 * ADMIN → COURSES (drawing approved by the Owner, 29 Dec 2026): the numbers, tabs, search, the order by dragging, changes
 * for many courses at once, and one course at the side (courses/CourseDesk). Every change shows at once, is one call to
 * the database (admin_courses_change) and can be taken back with Undo. The rules of the list: lib/courses/adminList.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Copy, ExternalLink, GraduationCap, LayoutGrid, Link2, Loader2, MoreVertical, Pencil, Plus, Rows3, Search, Send, Star, Tag as TagIcon, Undo2, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import CourseDesk, { StateTag, type DeskTab } from "@/components/admin/courses/CourseDesk";
import LabelsDialog from "@/components/admin/courses/LabelsDialog";
import { DragHandle } from "@/components/admin/marketplace/fields";
import { useAskedParams } from "@/components/admin/marketplace/useAskedParams";
import CourseLabels, { LABELS_KEY, useCourseLabels } from "@/components/course/CourseLabels";
import ArticleImg from "@/components/journal/ArticleImg";
import { tomorrowNine } from "@/components/journal/studio/PublishDialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { ToastAction } from "@/components/ui/toast";
import { toast } from "@/hooks/core/use-toast";
import { adminCourses, changeCourses, copyCourse, courseErrorText, shareCourseDraft, type AdminCourse, type AdminCourses as Courses, type CourseChange } from "@/lib/courses/api";
import {
  canDrag, daysAgo, finishPercent, FIRST_VIEW, inTab, nameOf, patched, reorder, starRows, stateOf, statusRow, STATE_WORDS, undoOf, visible, type CourseState, type ListOrder, type ListTab,
} from "@/lib/courses/adminList";
import { lessonsText } from "@/lib/courses/course";
import { formatUSDFixed } from "@/lib/currencyFormat";
import { publicUrl } from "@/lib/publicUrl";
import { queryKeys } from "@/lib/queryKeys";
import { copyAddress } from "@/lib/share/shareActions";
import { cn } from "@/lib/utils";
import "@/styles/courses-admin.css";

const KEY = ["admin-courses"];
const members = (n: number) => `${n.toLocaleString()} enrolled ${n === 1 ? "member" : "members"}`;
const narrow = "(max-width: 1023px)";
const useNarrow = () => useSyncExternalStore((f) => { const m = window.matchMedia(narrow); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => window.matchMedia(narrow).matches, () => false);

function Pic({ c }: { c: AdminCourse }) {
  return c.cover ? <ArticleImg src={c.cover} alt="" loading="lazy" className="pic" style={{ objectPosition: c.cover_focus || undefined }} /> : <span className="pic"><GraduationCap size={26} aria-hidden /></span>;
}
function Price({ c }: { c: AdminCourse }) {
  if (c.price_now <= 0) return <b>Free</b>;
  return <b>{c.price_now < (c.price ?? 0) && <><s>{formatUSDFixed(c.price ?? 0)}</s> </>}{formatUSDFixed(c.price_now)}</b>;
}

export default function AdminCourses() {
  const navigate = useNavigate(), client = useQueryClient(), small = useNarrow();
  const { data, isError, refetch } = useQuery({ queryKey: KEY, queryFn: adminCourses, refetchOnMount: "always" });
  const { data: labels = [] } = useCourseLabels();
  const all = useMemo(() => data?.courses ?? [], [data]);
  const [view, setView] = useState(FIRST_VIEW);
  const [cards, setCards] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [desk, setDesk] = useState<DeskTab>("quick");
  const [labelBox, setLabelBox] = useState(false);
  const [asking, setAsking] = useState<{ list: AdminCourse[]; to: "archived" | "draft" } | null>(null);

  // the bell's "New homework" opens this course on its Homework tab
  const [asked, setAsked] = useAskedParams();
  const wish = asked.get("open"), wishTab = asked.get("tab");
  useEffect(() => {
    if (!wish) return;
    setOpenId(wish);
    setDesk(wishTab === "homework" ? "work" : "quick");
    setAsked({}, { replace: true });
  }, [wish, wishTab, setAsked]);

  const fresh = useCallback(() => { void client.invalidateQueries({ queryKey: KEY }); void client.invalidateQueries({ queryKey: queryKeys.courses() }); }, [client]);
  /** Shows the change at once, sends it, and offers the way back. A refused change is taken off the screen again. */
  const change = useCallback(async (rows: CourseChange[], text: string, undo = true) => {
    if (!rows.length) return;
    await client.cancelQueries({ queryKey: KEY });
    const old = client.getQueryData<Courses>(KEY);
    if (!old) return;
    const back = undoOf(old.courses, rows);
    client.setQueryData<Courses>(KEY, { ...old, courses: patched(old.courses, rows) });
    try {
      await changeCourses(rows);
      toast({ title: text, action: undo ? <ToastAction altText="Undo" onClick={() => void change(back, "It is as before", false)}>Undo</ToastAction> : undefined });
    } catch (e) {
      client.setQueryData<Courses>(KEY, old);
      toast({ title: "Not changed", description: courseErrorText(e), variant: "destructive" });
    }
    fresh();
  }, [client, fresh]);

  const setStatus = useCallback((list: AdminCourse[], to: CourseState) => {
    // taking a course away from the site asks first when members are in it
    if ((to === "archived" || to === "draft") && (to === "archived" || list.some((c) => c.status === "published")) && list.some((c) => c.joined)) { setAsking({ list, to }); return; }
    setPicked([]);
    void change(list.map((c) => statusRow(c, to, to === "planned" ? tomorrowNine().toISOString() : undefined)), list.length > 1 ? `${list.length} courses: ${STATE_WORDS[to]}` : to === "published" ? "The course is on the site" : to === "planned" ? "It goes live tomorrow at 9:00" : list[0].status === "archived" ? "It is back as a draft" : to === "draft" ? "The course is off the site" : "Archived");
  }, [change]);
  const doAsked = () => {
    if (!asking) return;
    const { list, to } = asking;
    setAsking(null);
    setPicked([]);
    if (to === "archived" && list.some((c) => c.id === openId)) setOpenId(null);
    void change(list.map((c) => statusRow(c, to)), list.length > 1 ? `${list.length} courses: ${STATE_WORDS[to]}` : to === "archived" ? "Archived" : "The course is off the site");
  };
  const makeCopy = async (c: AdminCourse) => {
    try {
      const id = await copyCourse(c.id);
      fresh();
      toast({ title: "A copy is made as a draft", description: nameOf(c), action: <ToastAction altText="Open the copy" onClick={() => navigate(`/courses/edit/${id}`)}>Open</ToastAction> });
    } catch (e) { toast({ title: "No copy was made", description: courseErrorText(e), variant: "destructive" }); }
  };
  const copyLink = async (c: AdminCourse) => {
    try {
      const live = c.status === "published", path = live ? `/courses/${c.slug}` : `/courses/draft/${c.preview_token ?? (await shareCourseDraft(c.id, true))}`;
      await copyAddress(publicUrl(path));
      toast({ title: live ? "Link copied" : "Private link copied", description: live ? undefined : "Anyone who has it can read this draft until you publish it." });
      if (!live) fresh();
    } catch (e) { toast({ title: "No link was made", description: courseErrorText(e), variant: "destructive" }); }
  };
  const openDesk = (id: string, tab?: DeskTab) => { setOpenId(id); if (tab) setDesk(tab); };

  if (isError && !data) return <div className="crs list"><p>The courses could not be loaded.</p><Button type="button" variant="outline" className="justify-self-start" onClick={() => void refetch()}>Try again</Button></div>;
  if (!data) return <Loader2 className="mx-auto my-24 h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />;

  const shown = visible(all, view), chosen = all.filter((c) => picked.includes(c.id)), open = all.find((c) => c.id === openId) ?? null, drag = canDrag(view);
  const live = all.filter((c) => c.status === "published"), sum = (l: AdminCourse[], f: (c: AdminCourse) => number) => l.reduce((n, c) => n + f(c), 0);
  const joined = sum(live, (c) => c.joined), waiting = sum(all, (c) => c.waiting), oldest = all.filter((c) => c.oldest).sort((a, b) => Date.parse(a.oldest as string) - Date.parse(b.oldest as string))[0];
  const month = new Date().toLocaleDateString("en-GB", { month: "long", timeZone: "Asia/Kolkata" });
  const values = (f: (c: AdminCourse) => string) => [...new Set(all.map(f).filter(Boolean))].sort();
  const pick = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  const menu = (c: AdminCourse) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" className="ib" aria-label={`More for ${nameOf(c)}`} title="More"><MoreVertical size={18} aria-hidden /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => navigate(`/courses/edit/${c.id}`)}><Pencil className="mr-2 h-4 w-4" /> Edit course</DropdownMenuItem>
        {c.status === "published" && <DropdownMenuItem onSelect={() => window.open(`/courses/${c.slug}`, "_blank", "noopener")}><ExternalLink className="mr-2 h-4 w-4" /> Open on the site</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => void change(starRows(all, c), c.star ? "It has its normal place again" : `“${nameOf(c)}” comes first now`)}><Star className="mr-2 h-4 w-4" /> {c.star ? "Not first any more" : "Show first on the page"}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void makeCopy(c)}><Copy className="mr-2 h-4 w-4" /> Make a copy</DropdownMenuItem>
        {c.status !== "archived" && <DropdownMenuItem onSelect={() => void copyLink(c)}><Link2 className="mr-2 h-4 w-4" /> {c.status === "published" ? "Copy link" : "Copy private link"}</DropdownMenuItem>}
        {c.status === "published" ? <DropdownMenuItem onSelect={() => setStatus([c], "draft")}><Undo2 className="mr-2 h-4 w-4" /> Take off the site</DropdownMenuItem>
          : <DropdownMenuItem onSelect={() => setStatus([c], "published")}><Send className="mr-2 h-4 w-4" /> Publish</DropdownMenuItem>}
        {c.status === "archived" ? <DropdownMenuItem onSelect={() => setStatus([c], "draft")}><ArchiveRestore className="mr-2 h-4 w-4" /> Bring back</DropdownMenuItem>
          : <DropdownMenuItem onSelect={() => setStatus([c], "archived")}><Archive className="mr-2 h-4 w-4" /> Archive</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const star = (c: AdminCourse) => { const t = c.star ? "First on the page, press to undo" : "Show first on the page"; return <button type="button" className="ib star" aria-pressed={c.star} aria-label={`${t}: ${nameOf(c)}`} title={t} onClick={() => void change(starRows(all, c), c.star ? "It has its normal place again" : `“${nameOf(c)}” comes first now`)}><Star size={18} aria-hidden /></button>; };
  const pencil = (c: AdminCourse) => <Link to={`/courses/edit/${c.id}`} className="ib" aria-label={`Edit ${nameOf(c)}`} title="Edit"><Pencil size={18} aria-hidden /></Link>;
  const tick = (c: AdminCourse) => <input type="checkbox" checked={picked.includes(c.id)} onChange={() => pick(c.id)} aria-label={`Choose ${nameOf(c)}`} />;
  const meta = (c: AdminCourse) => <small>{[c.category, c.level, lessonsText(c.lessons)].filter(Boolean).join(", ")}</small>;
  const work = (c: AdminCourse) => c.waiting > 0 && <span className="tag warn">{c.waiting} homework to answer</span>;

  const body = open && (
    <CourseDesk key={open.id} c={open} tab={desk} onTab={setDesk} onClose={small ? undefined : () => setOpenId(null)} onChange={(r, t) => void change(r, t)} onStatus={(to) => setStatus([open], to)} onLabels={() => setLabelBox(true)} onAnswered={fresh} />
  );
  return (
    <div className="crs list" data-testid="admin-courses">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Courses</h1>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button"><Plus /> New course</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuItem onSelect={() => navigate("/courses/new")}><Plus className="mr-2 h-4 w-4 shrink-0" /> Empty course</DropdownMenuItem>
            {visible(all, FIRST_VIEW).slice(0, 5).map((c) => <DropdownMenuItem key={c.id} onSelect={() => void makeCopy(c)}><Copy className="mr-2 h-4 w-4 shrink-0" /> <span className="truncate">Copy of {nameOf(c)}</span></DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <ul className="nums">
        <li><button type="button" onClick={() => setView({ ...FIRST_VIEW, tab: "published" })}><b>{live.length}</b><span>published</span></button></li>
        <li><div><b>{joined.toLocaleString()}</b><span>members enrolled</span><small>{data.new_this_month.toLocaleString()} new in {month}</small></div></li>
        <li><div><b>{joined ? Math.round((100 * sum(live, (c) => c.finished)) / joined) : 0}%</b><span>finish a course</span></div></li>
        <li><button type="button" disabled={!oldest} onClick={() => oldest && openDesk(oldest.id, "work")}><b>{waiting.toLocaleString()}</b><span>homework to answer</span><small>{oldest?.oldest ? `oldest: ${daysAgo(oldest.oldest)}` : "all answered"}</small></button></li>
      </ul>

      <div className="tabs" role="group" aria-label="Which courses">
        {(["all", "published", "planned", "draft", "archived"] as ListTab[]).map((t) => <button key={t} type="button" aria-pressed={view.tab === t} onClick={() => { setView((v) => ({ ...v, tab: t })); setPicked([]); }}>{t === "all" ? "All" : STATE_WORDS[t]} <small>{all.filter((c) => inTab(c, t)).length}</small></button>)}
      </div>

      <div className="tools">
        <label className="find"><Search size={18} aria-hidden /><input value={view.q} onChange={(e) => setView((v) => ({ ...v, q: e.target.value }))} placeholder="Course, category or level" aria-label="Find a course" /></label>
        <select aria-label="Category" value={view.category} onChange={(e) => setView((v) => ({ ...v, category: e.target.value }))}><option value="">All categories</option>{values((c) => c.category).map((x) => <option key={x}>{x}</option>)}</select>
        <select aria-label="Level" value={view.level} onChange={(e) => setView((v) => ({ ...v, level: e.target.value }))}><option value="">All levels</option>{values((c) => c.level).map((x) => <option key={x}>{x}</option>)}</select>
        <select aria-label="Order" className="order" value={view.order} onChange={(e) => setView((v) => ({ ...v, order: e.target.value as ListOrder }))}><option value="mine">My order</option><option value="joined">Most enrolled</option><option value="name">Name</option></select>
        <div className="seg" role="group" aria-label="Rows or pictures">
          <button type="button" aria-pressed={!cards} aria-label="Rows" title="Rows" onClick={() => setCards(false)}><Rows3 size={18} aria-hidden /></button>
          <button type="button" aria-pressed={cards} aria-label="Pictures" title="Pictures" onClick={() => setCards(true)}><LayoutGrid size={18} aria-hidden /></button>
        </div>
      </div>

      {chosen.length > 0 && (
        <div className="bulk" role="group" aria-label="Change the chosen courses">
          <b>{chosen.length} chosen</b>
          <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => setStatus(chosen, "published")}><Send /> Publish</Button>
          <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => setStatus(chosen, "draft")}><Undo2 /> Draft</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="ghost" className="h-9"><TagIcon /> Label</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {labels.map((l) => {
                const on = chosen.every((c) => c.labels.includes(l.name));
                return <DropdownMenuItem key={l.name} onSelect={() => void change(chosen.filter((c) => c.labels.includes(l.name) === on).map((c) => ({ id: c.id, labels: on ? c.labels.filter((x) => x !== l.name) : [...c.labels, l.name] })), on ? `“${l.name}” is off` : `“${l.name}” is on the chosen courses`)}><span className="mr-2 h-3 w-3 rounded-full" style={{ background: l.colour }} /> {on ? `Take off “${l.name}”` : l.name}</DropdownMenuItem>;
              })}
              <DropdownMenuItem onSelect={() => setLabelBox(true)}><TagIcon className="mr-2 h-4 w-4" /> Change the labels</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => setStatus(chosen, "archived")}><Archive /> Archive</Button>
          <button type="button" className="ib" aria-label="Choose none" title="Choose none" onClick={() => setPicked([])}><X size={18} aria-hidden /></button>
        </div>
      )}

      <div className={cn("split", open && !small && "open")}>
        <div>
          {shown.length === 0 && (all.length
            ? <p className="soft">No course fits. <button type="button" className="txt" onClick={() => setView(FIRST_VIEW)}>Show all courses</button></p>
            : <p className="soft">There is no course yet. <Link to="/courses/new" className="txt">Write the first one</Link></p>)}
          {shown.length > 0 && !cards && (
            <ul className="rows">
              {shown.map((c, i) => (
                <li key={c.id} className={cn("row", !drag && "nograb", openId === c.id && "on")}>
                  {drag && <DragHandle i={i} n={shown.length} name={nameOf(c)} onMove={(to) => void change(reorder(all, shown, i, to), "The order is changed")} />}
                  {tick(c)}
                  <button type="button" className="main" onClick={() => openDesk(c.id)}><Pic c={c} /><span><b>{nameOf(c)}</b>{meta(c)}<span className="tags"><StateTag c={c} /><CourseLabels names={c.labels} />{work(c)}</span></span></button>
                  <span className="cell"><Price c={c} /><small>price</small></span>
                  <span className="cell"><b>{c.joined.toLocaleString()}</b><small>enrolled</small></span>
                  <span className="cell prog"><b>{finishPercent(c)}%</b><small>finish it</small><i className="bar"><i style={{ width: `${finishPercent(c)}%` }} /></i></span>
                  {star(c)}<span className="act">{pencil(c)}{menu(c)}</span>
                </li>
              ))}
            </ul>
          )}
          {shown.length > 0 && cards && (
            <ul className="cards">
              {shown.map((c) => (
                <li key={c.id} className={cn("card", openId === c.id && "on")}>
                  <div className="cv"><Pic c={c} />{tick(c)}<CourseLabels names={c.labels} /></div>
                  <button type="button" className="main" onClick={() => openDesk(c.id)}><span><b>{nameOf(c)}</b>{meta(c)}{work(c)}</span></button>
                  <div className="foot"><span><StateTag c={c} /><Price c={c} /></span><span><small>{c.joined.toLocaleString()} enrolled</small>{star(c)}{pencil(c)}{menu(c)}</span></div>
                </li>
              ))}
            </ul>
          )}
          {drag && !cards && shown.length > 1 && <p className="soft hidden sm:block">Drag a row to change the order on the Courses page. A starred course always comes first.</p>}
        </div>
        {!small && body && <aside className="drawer" aria-label={nameOf(open as AdminCourse)}>{body}</aside>}
      </div>

      {small && (
        <Sheet open={!!open} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
          <SheetContent side="bottom" className="crs max-h-[88dvh] overflow-y-auto rounded-t-2xl p-0"><SheetTitle className="sr-only">{open ? nameOf(open) : "Course"}</SheetTitle>{body}</SheetContent>
        </Sheet>
      )}

      {labelBox && <LabelsDialog labels={labels} used={(n) => all.filter((c) => c.labels.includes(n)).length} onClose={() => setLabelBox(false)} onSaved={() => { setLabelBox(false); void client.invalidateQueries({ queryKey: LABELS_KEY }); fresh(); }} />}

      <AlertDialog open={!!asking} onOpenChange={(o) => { if (!o) setAsking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asking?.to === "archived" ? "Archive" : "Take off the site:"} {asking && (asking.list.length > 1 ? `${asking.list.length} courses` : `“${nameOf(asking.list[0])}”`)}?</AlertDialogTitle>
            <AlertDialogDescription>Nobody new can join. {asking && members(sum(asking.list, (c) => c.joined))} can still open it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={doAsked}>{asking?.to === "archived" ? "Archive" : "Take off"}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
