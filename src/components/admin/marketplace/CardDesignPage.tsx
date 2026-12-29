/**
 * Admin → Marketplace → Card Design (drawing card-design.html, Owner approved 29 Dec 2026): one card shape for every
 * photo card of the shop, on the same draft as the other pages (Undo, Publish), with the shop's new photos beside it.
 *
 * While this page is open it also gives Auto to photos that have none yet (uploaded before Card Design): measured once
 * here from the preview and kept with the photo, so no visitor's browser ever has to measure it.
 */
import "@/styles/mp-B.css";
import { useEffect, type CSSProperties } from "react";
import { useDraft } from "@/components/admin/marketplace/draft";
import { Box } from "@/components/admin/marketplace/fields";
import { measureUrl } from "@/lib/marketplace/cardLook";
import { CARD_SHAPES, type CardAuto } from "@/lib/marketplace/cardView";
import { adminCardMissing, fillAuto, previewUrl } from "@/lib/marketplace/photos";

const BATCH = 100, ROUNDS = 5;

/** Auto for the photos that have none: a few rounds per visit, quietly; what is left is done on the next visit. */
async function fillMissing(alive: () => boolean) {
  for (let round = 0; round < ROUNDS && alive(); round++) {
    const rows = await adminCardMissing(BATCH);
    const items: { id: string; auto: CardAuto }[] = [];
    for (const r of rows) {
      const url = previewUrl(r.preview_key);
      const m = url && alive() ? await measureUrl(url) : null;
      if (m) items.push({ id: r.id, auto: m.auto });
    }
    if (!items.length || !alive() || !(await fillAuto(items)) || rows.length < BATCH) return;
  }
}

export function CardDesignPage() {
  const d = useDraft();
  const shape = d.get("card.shape");
  useEffect(() => {
    let on = true;
    void fillMissing(() => on).catch(() => undefined);
    return () => { on = false; };
  }, []);
  return (
    <>
      <Box title="Card shape">
        <p className="hint">One shape for all cards, so no card is ever taller than the next. Change it here to see every card follow.</p>
        <div className="seg" role="group" aria-label="Card shape">
          {CARD_SHAPES.map((s) => (
            <button key={s.shape} type="button" className="mpb-shape" style={{ ["--r" as string]: s.shape } as CSSProperties} aria-pressed={shape === s.shape} onClick={() => d.set("card.shape", s.shape)}>{s.label}</button>
          ))}
        </div>
      </Box>
      <Box title="What happens to each photo">
        <ul className="mpb-list">
          <li>A photographer who does nothing gets the Auto view, which looks for the busiest part of the photo.</li>
          <li>Photos already uploaded get the Auto view too, so no old card stays uneven.</li>
          <li>Drag, zoom and straighten can never leave an empty strip in the card.</li>
          <li>The view can be changed at any time, also when the photo is on sale.</li>
        </ul>
      </Box>
    </>
  );
}
