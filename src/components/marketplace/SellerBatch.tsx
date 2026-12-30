/**
 * My photos, many at once (item 42, drawing s-sell): "2 chosen · Change price · Change tags · Remove".
 * Each photo goes through mp_photo_update / mp_photo_remove like a single edit, so every rule stays: the price list,
 * Extended above Standard, a price-only change stays on sale, new tags send a photo on sale to our team again.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PriceRows, checkPrices, type Steps } from "@/components/marketplace/SellerFields";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { cn } from "@/lib/utils";
import type { PricePairs } from "@/lib/marketplace/money";
import { marketErrorText } from "@/lib/marketplace/api";
import { parseTags, updatePhoto, type MyPhoto } from "@/lib/marketplace/photos";
import { canEdit, changeTags, detailsOf, eachPhoto, isSold } from "@/lib/marketplace/sellPage";

/** The words of item 81, the same in the edit box and here. */
export const PRICE_AT_ONCE = "A new price works at once.";
export const BACK_TO_TEAM = "A new title, text, tags or releases send the photo to our team again.";

type Done = (r: { done: number; failed: { item: MyPhoto; why: string }[] }) => void;

const leftOut = (photos: MyPhoto[]) => photos.filter((p) => !canEdit(p.status)).length;
const noteLeftOut = (n: number) => (n ? `${n} of the chosen ${n === 1 ? "photo cannot" : "photos cannot"} be changed now and ${n === 1 ? "is" : "are"} left as ${n === 1 ? "it is" : "they are"}.` : null);

export function BatchPriceDialog({ photos, steps, onClose, onDone }: { photos: MyPhoto[]; steps: Steps; onClose: () => void; onDone: Done }) {
  const first = photos.find((p) => canEdit(p.status));
  const [d, setD] = useState<PricePairs>({ price_std: first?.price_std ?? null, price_ext: first?.price_ext ?? null, price_std_usd: first?.price_std_usd ?? null, price_ext_usd: first?.price_ext_usd ?? null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const bad = checkPrices(d);
    if (bad) { setError(bad); return; }
    setBusy(true);
    onDone(await eachPhoto(photos.filter((p) => canEdit(p.status)), (p) => updatePhoto(p.id, { ...detailsOf(p), ...d })));
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className={cn(MP_THEME, "max-h-[90vh] overflow-y-auto sm:max-w-lg")}>
        <DialogHeader><DialogTitle>Change price of {photos.length} {photos.length === 1 ? "photo" : "photos"}</DialogTitle></DialogHeader>
        <PriceRows d={d} set={(p) => setD((x) => ({ ...x, ...p }))} steps={steps} idPrefix="mp-many" />
        <p className="text-sm text-muted-foreground">{PRICE_AT_ONCE}</p>
        {noteLeftOut(leftOut(photos)) && <p className="text-sm text-muted-foreground">{noteLeftOut(leftOut(photos))}</p>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy || !first}>{busy && <Loader2 className="animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BatchTagsDialog({ photos, onClose, onDone }: { photos: MyPhoto[]; onClose: () => void; onDone: Done }) {
  const [add, setAdd] = useState("");
  const [take, setTake] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const a = parseTags(add), t = parseTags(take);
    if (!a.length && !t.length) { setError("Write the tags to add or to take away."); return; }
    setBusy(true);
    onDone(await eachPhoto(photos.filter((p) => canEdit(p.status)), (p) => {
      const tags = changeTags(p.tags, a, t);
      return tags.join(",") === p.tags.join(",") ? Promise.resolve() : updatePhoto(p.id, { ...detailsOf(p), tags });
    }));
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className={cn(MP_THEME, "max-h-[90vh] overflow-y-auto sm:max-w-lg")}>
        <DialogHeader><DialogTitle>Change tags of {photos.length} {photos.length === 1 ? "photo" : "photos"}</DialogTitle></DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mp-many-add">Add these tags (separated by commas)</Label>
          <Input id="mp-many-add" value={add} onChange={(e) => setAdd(e.target.value)} placeholder="For example: nature, india" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mp-many-take">Take away these tags</Label>
          <Input id="mp-many-take" value={take} onChange={(e) => setTake(e.target.value)} />
        </div>
        <p className="text-sm text-muted-foreground">{BACK_TO_TEAM}</p>
        {noteLeftOut(leftOut(photos)) && <p className="text-sm text-muted-foreground">{noteLeftOut(leftOut(photos))}</p>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Remove asks first (the same words as for one photo). A sold photo is never deleted, so it stays. */
export function BatchRemoveDialog({ photos: all, onClose, onRemove }: { photos: MyPhoto[]; onClose: () => void; onRemove: () => void }) {
  const photos = all.filter((p) => !isSold(p)), kept = all.length - photos.length;
  const stay = kept ? `${kept === 1 ? "1 photo was" : `${kept} photos were`} sold and cannot be deleted. Set ${kept === 1 ? "it" : "them"} to Sold out or Hidden.` : "";
  if (!photos.length) {
    return (
      <AlertDialog open onOpenChange={(o) => { if (!o) onClose(); }}>
        <AlertDialogContent className={MP_THEME}>
          <AlertDialogHeader><AlertDialogTitle>A sold photo stays</AlertDialogTitle><AlertDialogDescription>{stay}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Close</AlertDialogCancel></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  return (
    <AlertDialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <AlertDialogContent className={MP_THEME}>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {photos.length === 1 ? "this photo" : `these ${photos.length} photos`}?</AlertDialogTitle>
          <AlertDialogDescription>Nobody has bought {photos.length === 1 ? "it. It is" : "them. They are"} deleted for good.{stay && ` ${stay}`}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep {photos.length === 1 ? "it" : "them"}</AlertDialogCancel>
          <AlertDialogAction onClick={onRemove}>Remove</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** "Saved 3 photos." / "Saved 2 photos. Not saved: Desert wind (why)." */
export function batchWords(r: { done: number; failed: { item: MyPhoto; why: string }[] }, verb = "Saved"): { title: string; description?: string } {
  const title = `${verb} ${r.done} ${r.done === 1 ? "photo" : "photos"}`;
  if (!r.failed.length) return { title };
  return { title, description: `Not done: ${r.failed.map((f) => `${f.item.title} (${marketErrorText(f.why)})`).join("; ")}` };
}
