/**
 * Admin → Marketplace → History: the versions of the shop page (drawing s-history, item 64). Each says when, what it
 * changed against the version before it (SQL 20261229_8290 mp_page_diff), "Same as now" when it equals the page people
 * see, Look (the version in the shop's own frame) and Put this back (into the draft; Publish shows it).
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/core/use-toast";
import { pageVersion, type PageVersion } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import type { ShopPage } from "@/lib/marketplace/page";
import { versionWords } from "@/lib/marketplace/pageChanges";
import { useDraft } from "./draft";
import { Box, Btn, Hint, Tag } from "./fields";
import { LivePreview } from "./LivePreview";

const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const nothing = () => undefined;

export function PageVersions({ onError }: { onError: (text: string) => void }) {
  const d = useDraft();
  const [look, setLook] = useState<{ v: PageVersion; doc: ShopPage } | null>(null);
  const [wait, setWait] = useState<number | null>(null);
  const live = JSON.stringify(d.live);

  const open = async (v: PageVersion) => {
    setWait(v.id);
    try { setLook({ v, doc: await pageVersion(v.id) }); } catch (e) { onError(marketErrorText(e)); } finally { setWait(null); }
  };
  const back = async (v: PageVersion, doc?: ShopPage) => {
    try {
      d.load(doc ?? await pageVersion(v.id));
      setLook(null);
      toast({ title: "Put back", description: "Publish it to show it to people." });
    } catch (e) { onError(marketErrorText(e)); }
  };
  // before SQL 8290 a version does not say whether it equals the page now: the newest one does
  const isNow = (v: PageVersion, i: number) => v.same ?? i === 0;

  return (
    <Box title="Versions of the shop page">
      {!d.versions.length && <Hint>The page has not been published from here yet.</Hint>}
      <ul className="rows vers">{d.versions.map((v, i) => (
        <li key={v.id}>
          <div className="gr"><b>{stamp(v.at)}</b><small>{i === 0 ? "Shown now" : v.changed !== undefined ? versionWords(v.changed) : v.note ?? ""}</small></div>
          {isNow(v, i) ? <Tag tone="ok">Same as now</Tag> : (
            <>
              <Btn aria-label={`Look at the version of ${stamp(v.at)}`} disabled={wait !== null} onClick={() => void open(v)}>{wait === v.id && <Loader2 size={18} className="animate-spin" aria-hidden />}Look</Btn>
              <Btn aria-label={`Put back the version of ${stamp(v.at)}`} onClick={() => void back(v)}>Put this back</Btn>
            </>
          )}
        </li>
      ))}</ul>
      <Dialog open={look !== null} onOpenChange={(o) => { if (!o) setLook(null); }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>The shop page of {look ? stamp(look.v.at) : ""}</DialogTitle>
            <DialogDescription>{look ? (JSON.stringify(look.doc) === live ? "Same as now." : versionWords(look.v.changed ?? null)) : ""}</DialogDescription>
          </DialogHeader>
          {look && <div className="mpa vlook"><LivePreview look=".hero" onOpen={nothing} doc={look.doc} title="This version" /></div>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLook(null)}>Close</Button>
            {look && <Button onClick={() => void back(look.v, look.doc)}>Put this back</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Box>
  );
}
