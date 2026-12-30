/**
 * On sale, Sold out or Hidden: the one choice of a photo in the shop (drawing "Sold photos: what changes", parts 2 and 3,
 * approved by the Owner, 30 Dec 2026). Three buttons on a computer; on a phone's narrow card a drop-down (mp-B.css shows
 * one of the two). `wide`: always the three buttons (the Edit box has the room).
 */
import { SALE_CHOICES, type SaleChoice } from "@/lib/marketplace/photos";
import { cn } from "@/lib/utils";

export function SaleSwitch({ value, onPick, label, disabled = false, wide = false }: {
  value: SaleChoice; onPick: (v: SaleChoice) => void; label: string; disabled?: boolean; wide?: boolean;
}) {
  const pick = (v: SaleChoice) => { if (v !== value) onPick(v); };
  return (
    <div>
      <div className={cn("mpb-sale", wide && "wide")} role="group" aria-label={label}>
        {SALE_CHOICES.map(([v, t]) => <button key={v} type="button" aria-pressed={v === value} disabled={disabled} onClick={() => pick(v)}>{t}</button>)}
      </div>
      {!wide && (
        <select className="mpb-salep" aria-label={label} value={value} disabled={disabled} onChange={(e) => pick(e.target.value as SaleChoice)}>
          {SALE_CHOICES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      )}
    </div>
  );
}
