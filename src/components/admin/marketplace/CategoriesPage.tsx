/**
 * Admin → Marketplace → Categories (unit I, drawing "Admin: Search and Categories", items 46 and 63).
 * A name is checked at once under its box ("Give it a name.", "A name needs letters.") and only a good name goes into
 * the draft, so the draft is never saved with an empty name. Delete is offered only for a category without photos (the
 * true count of every state, SQL 20261229_8300) and asks again; the database refuses it too (MP-PAGE-020) and checks the
 * letters again (MP-PAGE-007).
 * One row = one line at every width (Owner, 30 Dec 2026): Delete is the bin alone, and a row without it keeps its place,
 * so Hide stands in one column.
 */
import { useEffect, useId, useState } from "react";
import { Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { useShopCats } from "@/components/marketplace/ShopHome";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { categoryIcon } from "@/lib/categories";
import { categoryCounts, categoryNameProblem as nameProblem } from "@/lib/marketplace/adminPage";
import { iconName } from "@/lib/marketplace/page";
import { useDraft } from "./draft";
import { Adder, Box, Btn, DragHandle, Hint, IconBtn, moveIn, Picture, Toggle } from "./fields";
import { PicturePicker } from "./PicturePicker";
import "@/styles/mp-I.css";

/** The name box: what is typed shows at once; only a good name is written into the draft. */
function CatName({ name, onName }: { name: string; onName: (v: string) => void }) {
  const [v, setV] = useState(name);
  const id = useId();
  // a change from outside (Undo, another page) shows here, unless a wrong name is being typed
  useEffect(() => { setV((old) => (nameProblem(old) ? old : name)); }, [name]);
  const bad = nameProblem(v);
  return (
    <>
      <input aria-label="Name" value={v} maxLength={40} aria-invalid={bad ? true : undefined} aria-describedby={bad ? id : undefined} className={bad ? "mpi-bad" : undefined}
        onChange={(e) => { setV(e.target.value); if (!nameProblem(e.target.value)) onName(e.target.value); }} />
      {bad && <small id={id} className="mpi-er" role="alert">{bad}</small>}
    </>
  );
}

const slug = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const photosWord = (n: number) => (n === 1 ? "1 photo" : `${n.toLocaleString("en-IN")} photos`);

export function CategoriesPage() {
  const d = useDraft();
  const onSale = new Map((useShopCats() ?? []).map((c) => [c.category, c.photos]));
  // every state but removed; null = the database cannot say (before 8300): then nothing can be deleted here
  const [all, setAll] = useState<Record<string, number> | null | undefined>(undefined);
  useEffect(() => { let on = true; void categoryCounts().then((r) => { if (on) setAll(r); }); return () => { on = false; }; }, []);
  const { confirm, dialogProps } = useConfirmAction();
  const [pick, setPick] = useState<number | null>(null);
  const cats = d.doc.cats;
  const add = (name: string) => {
    const bad = nameProblem(name);
    if (bad) return bad;
    const id = slug(name) || `c-${cats.length + 1}`;
    if (cats.some((c) => c.id === id || c.name.toLowerCase() === name.toLowerCase())) return "This category is there already.";
    if (cats.length >= 60) return "60 categories at most.";
    d.edit((x) => { x.cats.push({ id, name: name.slice(0, 40), icon: "camera", photo: "", on: true }); });
  };
  return (
    <>
      <Box title="Categories">
        <Toggle k="hideEmpty" label="Hide empty categories by itself" />
        <ul className="rows mpi-cats">
          {cats.map((c, i) => {
            const live = onSale.get(c.id) ?? 0, total = all ? all[c.id] ?? 0 : live, Icon = categoryIcon(iconName(c.icon));
            const empty = all ? total === 0 : false;
            const words = total ? `${photosWord(total)}${!live && d.doc.hideEmpty ? ", none on sale: hidden" : ""}` : d.doc.hideEmpty ? "No photos, hidden" : "No photos";
            return (
              <li key={c.id} className={c.on ? undefined : "off"}>
                <DragHandle i={i} n={cats.length} name={c.name} onMove={(to) => d.edit(moveIn("cats", i, to))} />
                <button type="button" className="cov" aria-label={`Change the cover of ${c.name}`} onClick={() => setPick(i)}>{c.photo ? <Picture value={c.photo} /> : <Icon size={20} aria-hidden />}</button>
                <div className="gr"><CatName name={c.name} onName={(v) => d.set(`cats.${i}.name`, v)} /><small>{words}</small></div>
                <Btn aria-label={`${c.on ? "Hide" : "Show"} ${c.name}`} onClick={() => d.set(`cats.${i}.on`, !c.on)}>{c.on ? "Hide" : "Show"}</Btn>
                {empty ? (
                  <IconBtn label={`Delete ${c.name}`} onClick={() => confirm({
                    title: `Delete ${c.name}?`, description: "It has no photos. It leaves the shop when you press Publish.", confirmLabel: "Delete",
                    onConfirm: () => d.edit((x) => { x.cats = x.cats.filter((y) => y.id !== c.id); }),
                  })}><Trash2 size={18} aria-hidden /></IconBtn>
                ) : <span className="mpi-nobin" aria-hidden />}
              </li>
            );
          })}
        </ul>
        <Hint>Only a category without photos can be deleted.</Hint>
        <Adder label="Name of a new category" onAdd={add} />
      </Box>
      <Hint>Names and order here change the Marketplace only. The Feed keeps its own.</Hint>
      {pick !== null && <PicturePicker value={cats[pick]?.photo ?? ""} onPick={(v) => d.set(`cats.${pick}.photo`, v)} onClose={() => setPick(null)} />}
      <ConfirmDialog {...dialogProps} />
    </>
  );
}
