/**
 * Admin → Marketplace → Photos → Edit photo: words, category, topics, marks, our figures, past sales, another price.
 * Unit I (drawing "Admin: Photos and Edit photo"): number with copy, "Open in the shop", "Open <photographer>", pixels,
 * MB and the day it was added at the top; "No category" can be chosen again; Escape, the cross and a click outside ask
 * "Save your changes?" when something is not saved.
 */
import OptimizedImage from "@/components/OptimizedImage";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Heart, Loader2, Pencil, Plus, ShoppingBag } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import MemberName from "@/components/MemberName";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/hooks/core/use-toast";
import { addPastSale, askPrice, editPhoto, figureWords, photoFigures, setFigures, type FiguresState } from "@/lib/marketplace/adminPage";
import { getSettings, marketErrorText, type MarketSettings } from "@/lib/marketplace/api";
import { fromPrices, type Currency } from "@/lib/marketplace/money";
import { FIGURE_WORDS, figureText, SHOP_PAGE_KEY, type FigureWords, type ShopCategory } from "@/lib/marketplace/page";
import { addedOn, photoDecisionsFor, photoNo, photoSize, previewUrl, SALE_CHOICES, type AdminPhotoRow, type PhotoDecision } from "@/lib/marketplace/photos";
import { Link } from "react-router-dom";
import { figuresNote, photoShopPath } from "@/lib/marketplace/shop";
import { changedWords, photoForm, photoPatch, type PhotoForm } from "@/lib/marketplace/photoForm";
import "@/styles/mp-I.css";
import { useDraft } from "./draft";
import { Adder, Btn, Chips, Hint, Labeled, SwitchInput } from "./fields";
import { DateBox } from "@/components/ui/date-box";

const whole = (t: string): number | null | "bad" => (t.trim() === "" ? null : /^\d{1,7}$/.test(t.trim()) && Number(t) <= 1_000_000 ? Number(t) : "bad");
const shown = (v: number | null) => (v === null ? "none" : v.toLocaleString("en-IN"));
const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * One figure: its name with a pencil, the number, and how the shop shows it. The pencil changes the words on the spot, for every
 * photo of the shop, live at once (Owner, 29 Dec 2026). Not a form of its own: it sits inside the form of the numbers.
 */
function FigureBox({ kind, words, onWords, value, onValue }: { kind: "love" | "sold"; words: FigureWords; onWords: (w: FigureWords) => void; value: string; onValue: (v: string) => void }) {
  const [draft, setDraft] = useState<{ name: string; pre: string; post: string } | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const id = useId();
  const pen = useRef<HTMLButtonElement>(null);
  const name = words[`${kind}Name`], n = whole(value);
  const close = () => { setDraft(null); setErr(null); pen.current?.focus(); };
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true); setErr(null);
    try {
      onWords(await figureWords({ [`${kind}Name`]: draft.name.trim(), [`${kind}Pre`]: draft.pre.trim(), [`${kind}Post`]: draft.post.trim() }));
      toast({ title: "Words saved", description: "Every photo in the shop shows them now." });
      close();
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };
  const box = (k: "name" | "pre" | "post", label: string, first = false) => (
    <div className="f"><label htmlFor={id + k}>{label}</label>
      <input id={id + k} value={draft![k]} maxLength={60} autoFocus={first} onChange={(e) => setDraft({ ...draft!, [k]: e.target.value })}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } if (e.key === "Escape") { e.stopPropagation(); close(); } }} /></div>
  );
  return (
    <div className="f">
      <div className="lab"><label htmlFor={id}>{name}</label>
        <button ref={pen} type="button" className="pen" aria-expanded={draft !== null} aria-label={`Edit the words of ${name}`} title="Edit these words"
          onClick={() => (draft ? close() : setDraft({ name, pre: words[`${kind}Pre`], post: words[`${kind}Post`] }))}><Pencil size={18} aria-hidden /></button></div>
      {draft && (
        <div className="edw" role="group" aria-label={`Words of ${name}`}>
          {box("name", "Name here in Admin", true)}
          <div className="mid">{box("pre", "Before the number")}<b>{n === "bad" || n === null ? 0 : n.toLocaleString("en-IN")}</b>{box("post", "After the number")}</div>
          {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
          <div className="flex gap-2"><Btn tone="go" disabled={busy} onClick={() => void save()}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Save the words</Btn><Btn onClick={close}>Cancel</Btn></div>
        </div>
      )}
      <input id={id} inputMode="numeric" value={value} onChange={(e) => onValue(e.target.value)} placeholder="No number" />
      <small>{n === "bad" ? "A whole number, please." : n === null ? "No number: only the icon shows." : <>Shown as “{figureText(words, kind, n)}”.</>}</small>
    </div>
  );
}

/** The two numbers our team gives. They are kept apart from the real hearts and orders, and the shop says whose they are. */
function FiguresForm({ row, children }: { row: AdminPhotoRow; children?: React.ReactNode }) {
  const [saved, setSaved] = useState<FiguresState | null>(null);
  const [score, setScore] = useState(""), [sold, setSold] = useState(""), [real, setReal] = useState(false);
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const box = useId();
  const { live } = useDraft(); // the note that is published now
  const client = useQueryClient();
  const [words, setWords] = useState(FIGURE_WORDS);
  useEffect(() => { figureWords().then(setWords, () => undefined); }, []);
  const newWords = (w: FigureWords) => { setWords(w); void client.invalidateQueries({ queryKey: SHOP_PAGE_KEY }); };
  const load = useCallback(async () => {
    try {
      const f = await photoFigures(row.id);
      setSaved(f); setScore(f.score === null ? "" : String(f.score)); setSold(f.reported_sold === null ? "" : String(f.reported_sold)); setReal(false);
    } catch (e) { setErr(marketErrorText(e)); }
  }, [row.id]);
  useEffect(() => { void load(); }, [load]);
  const a = whole(score), b = whole(sold);
  const newSold = b !== "bad" && b !== null && b > 0 && b !== saved?.reported_sold;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (a === "bad" || b === "bad") { setErr("Whole numbers from 0, please. Leave a box empty for no number."); return; }
    if (newSold && !real) { setErr("Tick the box: the sales in this number were really made."); return; }
    setBusy(true); setErr(null);
    try { await setFigures(row.id, { score: a, reported_sold: b }, real); await load(); toast({ title: "Saved", description: "The shop shows it now." }); }
    catch (x) { setErr(marketErrorText(x)); } finally { setBusy(false); }
  };
  return (
    <section className="nums" aria-labelledby={`${box}-h`}>
      <h3 id={`${box}-h`}>Love and Sold</h3>
      <form className="stackf" noValidate onSubmit={(e) => void save(e)}>
        <div className="pair">
          <FigureBox kind="love" words={words} onWords={newWords} value={score} onValue={setScore} />
          <FigureBox kind="sold" words={words} onWords={newWords} value={sold} onValue={setSold} />
        </div>
        {newSold && (
          <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={real} onChange={(e) => setReal(e.target.checked)} />
            <span>These sales were really made, here or outside the site.</span></label>
        )}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        <button className="b go" disabled={busy || !saved}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Save the numbers</button>
        <small>The photo page also says: “{figuresNote(live)}” <Link to="/admin/mp_words" className="underline">Change this note</Link></small>
      </form>
      <div className="two3">
        <div><Heart size={22} aria-hidden /><b>{row.loves}</b><small>members really tapped the heart</small></div>
        <div><ShoppingBag size={22} aria-hidden /><b>{row.sold}</b><small>really sold: {row.orders_paid} paid{row.orders_refunded ? `, ${row.orders_refunded} refunded` : ""}{row.past_sales ? `, ${row.past_sales} past` : ""}</small></div>
      </div>
      <small>Only admins see these two real counts.</small>
      {children}
      {(saved?.log.length ?? 0) > 0 && (
        <details><summary>Changes to the numbers ({saved!.log.length})</summary>
          <ul className="rows">{saved!.log.map((l, i) => <li key={i}><div className="gr"><b>Love {shown(l.old.score)} → {shown(l.new.score)}, Sold {shown(l.old.reported_sold)} → {shown(l.new.reported_sold)}</b><small>{l.by ?? "Admin"}, {stamp(l.at)}</small></div></li>)}</ul>
        </details>
      )}
    </section>
  );
}

function PastSaleForm({ row, onDone }: { row: AdminPhotoRow; onDone: () => void }) {
  const [f, setF] = useState({ buyer: "", soldOn: "", currency: "inr" as Currency, amount: "", bill: "" });
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const minor = Math.round(Number(f.amount) * 100);
    if (!f.buyer.trim() || !f.soldOn || !f.bill.trim() || !(minor > 0)) { setErr("Fill in all the boxes."); return; }
    setBusy(true); setErr(null);
    try {
      await addPastSale({ photo: row.id, buyer: f.buyer, soldOn: f.soldOn, currency: f.currency, amountMinor: minor, bill: f.bill });
      toast({ title: "Past sale added", description: "It is in Orders." });
      setF({ buyer: "", soldOn: "", currency: "inr", amount: "", bill: "" });
      onDone();
    } catch (x) { setErr(marketErrorText(x)); } finally { setBusy(false); }
  };
  return (
    <details>
      <summary><Plus size={18} aria-hidden />Add a past sale</summary>
      <form className="stackf" noValidate onSubmit={(e) => void add(e)}>
        <small>For a photo that was really sold outside the site. It is kept in Orders.</small>
        <Labeled label="Buyer">{(id) => <input id={id} value={f.buyer} maxLength={60} onChange={set("buyer")} />}</Labeled>
        <div className="pair">
          <Labeled label="Date">{(id) => <DateBox id={id} type="date" value={f.soldOn} onChange={(e) => setF({ ...f, soldOn: e.target.value })} />}</Labeled>
          <Labeled label="Currency">{(id) => <select id={id} value={f.currency} onChange={set("currency")}><option value="inr">₹ Rupees</option><option value="usd">$ US dollars</option></select>}</Labeled>
        </div>
        <Labeled label="Amount">{(id) => <input id={id} type="number" min="1" step="0.01" value={f.amount} onChange={set("amount")} />}</Labeled>
        <Labeled label="Bill or payment number">{(id) => <input id={id} value={f.bill} maxLength={40} onChange={set("bill")} />}</Labeled>
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        <button className="b go" disabled={busy}>Add this sale</button>
      </form>
    </details>
  );
}

function PriceAsk({ row, onDone }: { row: AdminPhotoRow; onDone: () => void }) {
  const [s, setS] = useState<MarketSettings | null>(null);
  const [v, setV] = useState({ std: row.price_std ?? 0, ext: row.price_ext ?? 0, stdUsd: row.price_std_usd ?? 0, extUsd: row.price_ext_usd ?? 0, note: "" });
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { getSettings().then(setS, (e) => setErr(marketErrorText(e))); }, []);
  if (row.price_asked) return <Hint>You asked the photographer for another price. They have not answered yet.</Hint>;
  const pick = (k: "std" | "ext" | "stdUsd" | "extUsd", label: string, steps: number[], show: (n: number) => string) => (
    <Labeled label={label}>{(id) => <select id={id} value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })}><option value={0}>No price</option>{[...new Set([...steps, v[k]])].filter(Boolean).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{show(n)}</option>)}</select>}</Labeled>
  );
  const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`, usd = (n: number) => `$${(n / 100).toFixed(n % 100 ? 2 : 0)}`;
  const ask = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await askPrice(row.id, { std: v.std || null, ext: v.ext || null, stdUsd: v.stdUsd || null, extUsd: v.extUsd || null }, v.note); toast({ title: "Asked", description: "The photographer can say yes or no." }); onDone(); }
    catch (x) { setErr(marketErrorText(x)); } finally { setBusy(false); }
  };
  return (
    <details className="nums">
      <summary>Ask for another price</summary>
      <form className="stackf" noValidate onSubmit={(e) => void ask(e)}>
        <small>The photographer gets a message with your price and can say yes or no.</small>
        <div className="pair">{pick("std", "Standard ₹", s?.price_steps ?? [], inr)}{pick("ext", "Extended ₹", s?.price_steps ?? [], inr)}</div>
        <div className="pair">{pick("stdUsd", "Standard $", s?.price_steps_usd ?? [], usd)}{pick("extUsd", "Extended $", s?.price_steps_usd ?? [], usd)}</div>
        <Labeled label="Your message (optional)">{(id) => <input id={id} value={v.note} maxLength={300} onChange={(e) => setV({ ...v, note: e.target.value })} />}</Labeled>
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        <button className="b go" disabled={busy || !s}>Send</button>
      </form>
    </details>
  );
}

/** The photo's number with copy, its page in the shop, its photographer, and the file: pixels, MB, the day it was added. */
function PhotoHead({ row }: { row: AdminPhotoRow }) {
  const [done, setDone] = useState(false);
  const no = photoNo(row.id), size = photoSize(row);
  const copy = () => void navigator.clipboard.writeText(no).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => undefined);
  return (
    <div className="grid gap-1">
      <div className="mpi-head">
        <button type="button" className="tag mpi-no" aria-label={`Copy the photo number ${no}`} onClick={copy}><span className="no">{no}</span>, {done ? "copied" : "copy"}</button>
        {row.status === "live" && <Link to={photoShopPath(row.id)} target="_blank" className="mpi-ln">Open in the shop</Link>}
        {row.seller_id && <Link to={`/admin/mp_people?person=${encodeURIComponent(row.seller_id)}`} target="_blank" className="mpi-ln">Open <MemberName userId={row.seller_id} name={row.seller_name ?? "the photographer"} /></Link>}
      </div>
      <small>{size ? `${size}, ` : ""}added {addedOn(row.created_at, true)}</small>
    </div>
  );
}

/** On sale, Sold out or Hidden, with the reason the photographer reads (drawing "Sold photos: what changes", part 5; SQL 20261230_8380). */
function StateField({ row, f, set }: { row: AdminPhotoRow; f: PhotoForm; set: (p: Partial<PhotoForm>) => void }) {
  const sold = row.sale?.sold ?? 0;
  const theirs = row.status === "hidden" && row.sale?.by === "seller" && !f.reason.trim();
  return (
    <>
      <div className="f"><span className="lb">State</span><div className="seg mpi-state" role="group" aria-label="State">
        {SALE_CHOICES.map(([v, t]) => <button key={v} type="button" aria-pressed={f.state === v} onClick={() => set({ state: v })}>{t}</button>)}</div>
        {sold > 0 && <small>Sold {sold === 1 ? "once" : `${sold.toLocaleString("en-IN")} times`}. It cannot be deleted. Its {sold === 1 ? "buyer keeps" : "buyers keep"} it.</small>}
      </div>
      {f.state === "hidden" && (
        <Labeled label="Reason (the photographer sees it)" hint={theirs ? "The photographer hid it. Write a reason to keep it hidden: then only the team can put it back."
          : `The photographer cannot put it back on sale. Only the team can.${sold ? " With a reason, money that is not paid out yet waits." : ""}`}>
          {(x) => <textarea id={x} rows={2} value={f.reason} maxLength={500} onChange={(e) => set({ reason: e.target.value })} />}
        </Labeled>
      )}
    </>
  );
}

const WORD: Record<PhotoDecision, string> = { approve: "Approve", reject: "Turn down", remove: "Remove for good" };

export function PhotoDrawer({ row, cats, onClose, onChanged, onDecide }: { row: AdminPhotoRow; cats: ShopCategory[]; onClose: () => void; onChanged: () => void; onDecide: (d: PhotoDecision) => void }) {
  const [f, setF] = useState<PhotoForm>(() => photoForm(row));
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const src = previewUrl(row.preview_key);
  const id = useId();
  const patch = photoPatch(row, f), dirty = Object.keys(patch).length > 0;
  const save = async () => {
    if (!dirty) { onClose(); return; }
    setBusy(true); setErr(null);
    try { await editPhoto(row.id, patch); toast({ title: "Photo saved" }); onChanged(); onClose(); }
    catch (e) { setErr(marketErrorText(e)); setAsking(false); } finally { setBusy(false); }
  };
  // Escape, the cross and a click outside: ask first when something typed is not saved (item 14)
  const leave = () => { if (dirty) setAsking(true); else onClose(); };
  const toggle = (k: "choice" | "pin", label: string, hint: string) => (
    <div className="sw"><div><label htmlFor={`${id}${k}`}>{label}</label><small>{hint}</small></div><SwitchInput id={`${id}${k}`} checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /></div>
  );
  return (
    <Sheet open onOpenChange={(o) => { if (!o) leave(); }}>
      <SheetContent className="w-full overflow-y-auto bg-card sm:max-w-[440px]">
        <SheetHeader className="text-left"><SheetTitle>Edit photo</SheetTitle><SheetDescription className="sr-only">By <MemberName userId={row.seller_id} name={row.seller_name ?? "—"} /></SheetDescription></SheetHeader>
        <div className="mpa mt-4 grid gap-4">
          {src && <OptimizedImage src={src} alt="" className="lead" />}
          <PhotoHead row={row} />
          {row.sale?.by === "left" ? <Hint>The photographer closed their account. The photo is kept for its buyers only.</Hint>
            : (row.status === "live" || row.status === "hidden") && <StateField row={row} f={f} set={(p) => setF({ ...f, ...p })} />}
          <Labeled label="Title">{(x) => <input id={x} value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Labeled>
          <Labeled label="Category" hint="You can take the category off again.">{(x) => (
            <select id={x} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">No category</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          )}</Labeled>
          <Labeled label="Text about the photo">{(x) => <textarea id={x} rows={3} value={f.description} maxLength={2000} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Labeled>
          <div className="f"><span className="lb">Topics</span><Chips items={f.tags} onRemove={(i) => setF({ ...f, tags: f.tags.filter((_, j) => j !== i) })} />
            <Adder label="A new topic" onAdd={(t) => { const w = t.toLowerCase(); if (f.tags.includes(w)) return "It is there already."; if (f.tags.length >= 20) return "20 topics at most."; setF({ ...f, tags: [...f.tags, w] }); }} /></div>
          {toggle("choice", "Editor's choice", "A badge, and a place in that section.")}
          {toggle("pin", "First place", "Comes before newer photos.")}
          {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
          <Btn tone="go" disabled={busy} onClick={() => void save()}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Save the photo</Btn>
          <FiguresForm row={row}>{row.status !== "rejected" && <PastSaleForm row={row} onDone={onChanged} />}</FiguresForm>
          <dl><div><dt>Price</dt><dd>{fromPrices(row)}</dd></div></dl>
          <Hint>The photographer sets the price.</Hint>
          {row.status !== "rejected" && <PriceAsk row={row} onDone={onChanged} />}
          {photoDecisionsFor(row.status).filter((d) => d !== "remove" || !row.sale?.sold).map((d) => <Btn key={d} tone={d === "approve" ? "go" : "bad"} onClick={() => onDecide(d)}>{WORD[d]}</Btn>)}
          {asking && (
            <div className="mpi-ask" role="alertdialog" aria-labelledby={`${id}ask`} aria-describedby={`${id}what`}>
              <b id={`${id}ask`}>Save your changes?</b>
              <small id={`${id}what`}>{changedWords(patch)}</small>
              <div className="flex flex-wrap gap-2">
                <Btn tone="go" autoFocus disabled={busy} onClick={() => void save()}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Save</Btn>
                <Btn disabled={busy} onClick={onClose}>Do not save</Btn>
                <Btn disabled={busy} onClick={() => setAsking(false)}>Keep editing</Btn>
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
