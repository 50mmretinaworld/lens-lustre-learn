/**
 * Admin → Marketplace → Copies and reports, "Pictures that look the same" (Owner, 29 Dec 2026, items 18, 56, 71; SQL
 * 20261229_8310). One photo on sale + one member = ONE group with every place it was found, and one decision for the whole
 * group or for the pictures chosen. The decision (admin_mp_copies_decide) records itself and the note in the activity log
 * and ends the payout hold an open match puts on that photo. It changes no post and no photo: the admin opens the post and
 * removes it with the normal moderation tools. A story is deleted by the site after about two days; the scan keeps the
 * address of its picture, so it still opens here.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ImageOff, Loader2, RefreshCw } from "lucide-react";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText } from "@/lib/marketplace/api";
import { previewUrl } from "@/lib/marketplace/photos";
import { photoShopPath } from "@/lib/marketplace/shop";
import { adminCopies, decideCopies, FOUND_IN, foundPath, likeness, type CopyGroup, type CopyItem, type FlagStatus } from "@/lib/marketplace/theft";
import { Box, Btn, Hint, IconBtn, Picture, Tabs, Tag } from "./fields";

const stamp = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

/** The name with its badge and the @name behind it: two accounts may carry the same name. */
export function Person({ id, name, handle }: { id: string | null; name: string | null; handle: string | null }) {
  if (!id) return <>a deleted account</>;
  return <><MemberName userId={id} name={name ?? "a deleted account"} />{handle && <> <b>@{handle}</b></>}</>;
}

const FLAG_TABS = [["open", "To check"], ["confirmed", "Copies"], ["dismissed", "Not a copy"], ["all", "All"]] as const;
type FlagTab = (typeof FLAG_TABS)[number][0];
interface Deciding { group: CopyGroup; ids: string[]; copy: boolean; all: boolean }

const countWords = (n: number, all: boolean) => (!all ? `: ${n} chosen` : n === 1 ? "" : `: all ${n}`);

/** One note, one press: the decision for every picture named in the title. */
function DecideDialog({ d, onClose, onDone }: { d: Deciding; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const what = `${d.copy ? "It is a copy" : "Fine"}${countWords(d.ids.length, d.all)}`;
  const go = async () => {
    if (note.trim().length < 3) { setErr("Write a short note first: what you saw and did."); return; }
    setBusy(true); setErr(null);
    try {
      await decideCopies(d.ids, d.copy ? "confirmed" : "dismissed", note.trim());
      toast({ title: d.copy ? "Saved: it is a copy" : "Saved: not a copy" });
      onDone();
    } catch (e) { setErr(marketErrorText(e)); setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{what}?</DialogTitle>
          <DialogDescription>
            {d.group.title}. This records your decision and note in the activity log; it cannot be changed here afterwards.
            {d.copy && " It removes nothing: remove the copy itself with the normal tools."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mp-copy-note">Note: what you saw and did</Label>
          <Textarea id="mp-copy-note" value={note} onChange={(e) => { setNote(e.target.value); setErr(null); }} maxLength={500} rows={3} />
          {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={d.copy ? "destructive" : "default"} onClick={() => void go()} disabled={busy}>{busy && <Loader2 className="animate-spin" />} {what}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The found picture large, beside the photo on sale (a story, an entry, the gallery). */
function SeeDialog({ group, item, onClose }: { group: CopyGroup; item: CopyItem; onClose: () => void }) {
  const mine = previewUrl(group.preview_key);
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{FOUND_IN[item.kind]}, {stamp(item.created_at)}</DialogTitle>
          <DialogDescription>{likeness(item.distance)} ({item.distance} of 64). Left: found. Right: on sale.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {item.url && <OptimizedImage src={item.url} alt="The picture found" className="max-h-[65vh] w-full rounded-lg object-contain" />}
          {mine && <OptimizedImage src={mine} alt={`On sale: ${group.title}`} className="max-h-[65vh] w-full rounded-lg object-contain" />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Group({ g, onDecide }: { g: CopyGroup; onDecide: (d: Deciding) => void }) {
  const [some, setSome] = useState<string[] | null>(null);
  const [see, setSee] = useState<CopyItem | null>(null);
  const open = g.items.filter((i) => i.status === "open");
  const notes = [...new Set(g.items.flatMap((i) => (i.note ? [i.note] : [])))];
  const bought = g.licensed ? ". This member bought a licence for the photo" : "";
  const ids = some ?? open.map((i) => i.id), all = some === null, many = g.items.length;
  const flip = (id: string) => setSome((l) => (l?.includes(id) ? l.filter((x) => x !== id) : [...(l ?? []), id]));
  return (
    <li className="mpj-g">
      <div className="mpj-hd">
        <span className="cov">{g.preview_key ? <Picture value={g.preview_key} /> : <ImageOff size={20} aria-hidden />}</span>
        <span className="gr">
          <b><Link to={photoShopPath(g.photo_id)} className="hover:underline">{g.title}</Link></b>
          <small>On sale by <Person id={g.seller_id} name={g.seller_name} handle={g.seller_handle} /></small>
        </span>
      </div>
      <small>
        Found {many === 1 ? "once, from " : `${many} times, all from `}<Person id={g.uploader} name={g.uploader_name} handle={g.uploader_handle} />, another account
        {bought}
      </small>
      <div className="mpj-cd">
        {g.items.map((i, k) => {
          const where = foundPath(i), word = FOUND_IN[i.kind], label = `${word} ${k + 1}`;
          return (
            <div key={i.id}>
              <span className="mpj-pic" title={`${likeness(i.distance)} (${i.distance} of 64)`}>
                {i.url ? <OptimizedImage src={i.url} alt={`${label}, the picture found`} loading="lazy" /> : <small>{i.kind === "story" ? "This story has ended" : "Deleted"}</small>}
                {some && i.status === "open" && <input type="checkbox" checked={some.includes(i.id)} onChange={() => flip(i.id)} aria-label={`Choose ${label}`} />}
              </span>
              <small>{word}</small>
              {i.status !== "open" && <Tag tone={i.status === "confirmed" ? "bad" : "ok"}>{i.status === "confirmed" ? "It is a copy" : "Not a copy"}</Tag>}
              {where ? <Link to={where} className="mpj-open" aria-label={`Open ${label}`}>Open</Link>
                : i.url && <button type="button" className="mpj-open" aria-label={`Open ${label}`} onClick={() => setSee(i)}>Open</button>}
            </div>
          );
        })}
      </div>
      {notes.map((t) => <small key={t}>Note: {t}</small>)}
      {open.length > 0 && (
        <div className="mpj-row">
          <Btn tone="bad" disabled={!ids.length} onClick={() => onDecide({ group: g, ids, copy: true, all })}>It is a copy{countWords(ids.length, all)}</Btn>
          <Btn tone="go" disabled={!ids.length} onClick={() => onDecide({ group: g, ids, copy: false, all })}>Fine{countWords(ids.length, all)}</Btn>
          {open.length > 1 && <Btn onClick={() => setSome((l) => (l ? null : []))}>{some ? "Choose all" : "Choose some"}</Btn>}
        </div>
      )}
      {see && <SeeDialog group={g} item={see} onClose={() => setSee(null)} />}
    </li>
  );
}

export function CopiesBox() {
  const [tab, setTab] = useState<FlagTab>("open");
  const [groups, setGroups] = useState<CopyGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    setError(null);
    try {
      const l = await adminCopies(tab === "all" ? null : (tab as FlagStatus));
      if (mine === turn.current) setGroups(l);
    } catch (e) { if (mine === turn.current) { setError(marketErrorText(e)); setGroups([]); } }
  }, [tab]);
  useEffect(() => { setGroups(null); void load(); }, [load]);
  return (
    <Box title="Pictures that look the same" action={<IconBtn label="Refresh the look-alikes" onClick={() => void load()}><RefreshCw size={18} aria-hidden /></IconBtn>}>
      <Tabs<FlagTab> label="Look-alikes to show" value={tab} onPick={setTab} options={FLAG_TABS} />
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!groups && <Loader2 className="animate-spin" aria-label="Loading look-alikes" />}
      {groups?.length === 0 && !error && <Hint>Nothing here.</Hint>}
      {groups && groups.length > 0 && <ul className="mpj-gs">{groups.map((g) => <Group key={`${g.photo_id}|${g.uploader}|${g.items.map((i) => i.id).join()}`} g={g} onDecide={setDeciding} />)}</ul>}
      <Hint>Once an hour the site compares member photos, new and old, with the photos on sale. The seller's own uploads are never listed. Open the post, remove it with the normal tools if it is a copy, then decide here.</Hint>
      {deciding && <DecideDialog d={deciding} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); void load(); }} />}
    </Box>
  );
}
