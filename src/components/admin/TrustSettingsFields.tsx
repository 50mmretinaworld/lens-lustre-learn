/**
 * Trust Settings typed by Admin — Readers / Rating (0–5) / Rating Count, shown to visitors as
 * "4.8 ★★★★☆ (2,678) 👥 63,450" (Owner's final decision: Admin-set, exactly like Courses).
 * The same three numbers as Course Trust Settings, in the page-kit style. No reviews switch: nobody reviews
 * or comments (Owner decision).
 */
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import type { TrustNumbers } from "@/lib/trustNumbers";

export default function TrustSettingsFields({
  title,
  readersLabel = "Readers",
  value,
  onChange,
  idPrefix,
}: {
  title: string;
  readersLabel?: string;
  value: TrustNumbers;
  onChange: (v: TrustNumbers) => void;
  idPrefix: string;
}) {
  const set = (patch: Partial<TrustNumbers>) => onChange({ ...value, ...patch });
  return (
    <Panel className="space-y-3 p-4">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-readers`}>{readersLabel}</Label>
          <Input id={`${idPrefix}-readers`} type="number" min={0} value={value.readers}
            onChange={(e) => set({ readers: parseInt(e.target.value, 10) || 0 })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-rating`}>Rating (0–5)</Label>
          <Input id={`${idPrefix}-rating`} type="number" min={0} max={5} step={0.1} value={value.rating}
            onChange={(e) => set({ rating: parseFloat(e.target.value) || 0 })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-count`}>Rating Count</Label>
          <Input id={`${idPrefix}-count`} type="number" min={0} value={value.ratingCount}
            onChange={(e) => set({ ratingCount: parseInt(e.target.value, 10) || 0 })} />
        </div>
      </div>
    </Panel>
  );
}
