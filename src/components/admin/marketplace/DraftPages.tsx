/** Admin → Marketplace: the pages that change the shop page (Shop page, Search, Categories, Licences, Words, Google and AI, Who can see it). */
import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react";
import { Plus, ShoppingCart, Trash2 } from "lucide-react";
import { useShopCats } from "@/components/marketplace/ShopHome";
import { categoryIcon } from "@/lib/categories";
import { searchedWords } from "@/lib/marketplace/adminPage";
import { COUNTED, iconName, lookVars, SECTION_NAMES, STANDARD, TAX_LINES, type ButtonKind } from "@/lib/marketplace/page";
import { useDraft } from "./draft";
import { noticeProblems } from "@/lib/marketplace/pageChanges";
import {
  Adder, Area, Box, Btn, Chips, Choose, DateField, Hint, IconBtn, moveIn, Picture, Range, same, Segment, SwitchInput, Tabs, Tag, Text, Toggle, UpDown,
} from "./fields";
import AgreementBox from "./AgreementBox";
import { MailWords } from "./MailWords";
import { PictureField, PicturePicker } from "./PicturePicker";

const AdminVideoFeature = lazy(() => import("@/components/admin/video/AdminVideoFeature"));

// ── Shop page ──
export const PAGE_TABS = [["top", "Top"], ["look", "Colours"], ["sections", "Sections"], ["cards", "Photos"], ["sell", "Sell"], ["notice", "Notice"]] as const;
export type PageTab = (typeof PAGE_TABS)[number][0];
const COLOURS = [["#d9380f", "Vermilion"], ["#c8102e", "Crimson"], ["#1f5eff", "Cobalt"], ["#0b7a4b", "Green"], ["#6b3fd4", "Violet"], ["#141416", "Black"], ["#ffb029", "Gold"]] as const;
const BUTTONS: [ButtonKind, string, string][] = [["buy", "Buy licence", "Same as all buttons"], ["cart", "+ cart", "Same as all buttons"], ["apply", "Apply", "Quiet grey"], ["coupon", "Coupon codes", "Same as all buttons"]];

/** A colour for each kind of button. Without one it follows "all other buttons" (Apply: grey). */
function ButtonColours() {
  const d = useDraft();
  const { look } = d.doc, vars = lookVars(look) as CSSProperties;
  return (
    <Box title="Colour of each button" action={<Btn onClick={() => d.edit((x) => { x.look.buttons = { ...STANDARD.look.buttons }; })}>Back to normal colours</Btn>}>
      <div className="btnsee" style={vars} aria-hidden>
        <span className="see buy">Buy licence · ₹99</span><span className="see cart">+ <ShoppingCart size={20} /></span><span className="see apply">Apply</span><span className="see coupon">SPRING20</span>
      </div>
      <ul className="rows">{BUTTONS.map(([k, name, none]) => {
        const own = look.buttons[k];
        return (
          <li key={k}>
            <div className="gr"><b>{name}</b><small>{own || none}</small></div>
            {own && <Btn aria-label={`${name}: ${none.toLowerCase()}`} onClick={() => d.set(`look.buttons.${k}`, "")}>{none}</Btn>}
            <input type="color" aria-label={`Colour of ${name}`} value={own || (k === "apply" ? "#ececef" : look.accent)} onChange={(e) => d.set(`look.buttons.${k}`, e.target.value)} />
          </li>
        );
      })}</ul>
      <Hint>These four are on the page of a photo. A colour the page would hide turns to black or white by itself.</Hint>
    </Box>
  );
}
const SIZES = same("Small", "Medium", "Large");

export function ShopPagePage({ tab, onTab }: { tab: PageTab; onTab: (t: PageTab) => void }) {
  const d = useDraft();
  const sell = d.doc.sections.findIndex((s) => s.id === "sell");
  const notice = noticeProblems(d.doc.notice);
  return (
    <>
      <Tabs label="Parts of the page" value={tab} onPick={onTab} options={PAGE_TABS} />
      {tab === "top" && (
        <>
          <Box title="Photo">
            <PictureField k="hero.photo" empty="No photo chosen: the first Editor's choice photo shows." />
            <Choose k="hero.change" label="Change the photo" hint="Taken from Editor's choice." options={[["same", "Always the same photo"], ["day", "A new one every day"], ["visit", "A new one on every visit"]]} />
            <Range k="hero.dark" label="Darkness" hint="Darker makes the words easier to read." />
            <Toggle k="hero.credit" label="Show the photographer's name" />
          </Box>
          <Box title="Words">
            <Text k="hero.title" label="Title" max={50} />
            <Area k="hero.line" label="Line below the title" max={200} />
            <Segment k="hero.place" label="Place" options={[["left", "Left"], ["centre", "Centre"]]} />
            <Segment k="hero.size" label="Height" options={SIZES} />
          </Box>
        </>
      )}
      {tab === "look" && (
        <>
        <Box title="Page">
          <Segment k="look.theme" label="Background" options={same("Light", "Dark")} />
          <div className="f">
            <span className="lb">All other buttons</span>
            <div className="cols" role="group" aria-label="All other buttons">
              {COLOURS.map(([c, n]) => <button key={c} type="button" aria-pressed={d.doc.look.accent === c} aria-label={n} title={n} style={{ background: c }} onClick={() => d.set("look.accent", c)} />)}
              <input type="color" aria-label="Your own colour" title="Your own colour" value={d.doc.look.accent} onChange={(e) => d.set("look.accent", e.target.value)} />
            </div>
            <small>The words on a button turn black or white by themselves.</small>
          </div>
          <Segment k="look.corners" label="Corners" options={same("Square", "Soft", "Round")} />
          <Segment k="look.font" label="Heading letters" options={same("Archivo", "Poppins", "Playfair Display")} />
        </Box>
        <ButtonColours />
        </>
      )}
      {tab === "sections" && (
        <Box title="Order of the page">
          <ul className="rows">
            {d.doc.sections.map((s, i) => (
              <li key={s.id} className={s.on ? undefined : "off"}>
                <UpDown i={i} n={d.doc.sections.length} name={SECTION_NAMES[s.id]} onMove={(to) => d.edit(moveIn("sections", i, to))} />
                <div className="gr"><input aria-label={`Heading of ${SECTION_NAMES[s.id]}`} value={s.title} maxLength={60} onChange={(e) => d.set(`sections.${i}.title`, e.target.value)} /><small>{SECTION_NAMES[s.id]}</small></div>
                {COUNTED.includes(s.id) && (
                  <select aria-label={`How many in ${SECTION_NAMES[s.id]}`} value={s.count} onChange={(e) => d.set(`sections.${i}.count`, Number(e.target.value))}>
                    {[...new Set([...(s.id === "choice" ? [1, 2, 3, 4, 5] : [3, 4, 5, 6, 8, 12, 16, 24]), s.count])].sort((a, b) => a - b).map((n) => <option key={n}>{n}</option>)}
                  </select>
                )}
                <SwitchInput aria-label={`Show ${SECTION_NAMES[s.id]}`} checked={s.on} onChange={(e) => d.set(`sections.${i}.on`, e.target.checked)} />
              </li>
            ))}
          </ul>
        </Box>
      )}
      {tab === "cards" && (
        <Box title="What a photo shows">
          <Toggle k="card.name" label="Title and photographer" />
          <Toggle k="card.price" label="Price" />
          <Toggle k="card.hearts" label="Love" hint="The heart, with your number and words when you gave one (Photos, Edit)." />
          <Toggle k="card.sold" label="Sold" hint="On the photo's own page, with your number and words (Photos, Edit). Without your number, only the icon of a photo that was really sold." />
          <Segment k="card.size" label="Photo size" options={SIZES} />
          <Segment k="card.mark" label="Watermark" hint="Seen on the large photo. Light is the mark every preview has." options={same("Light", "Normal", "Strong")} />
        </Box>
      )}
      {tab === "sell" && (
        <>
          <Box title="Picture">
            <PictureField k="sell.photo" empty="No picture chosen: a shop photo shows." />
            <Range k="sell.dark" label="Darkness" />
            <Segment k="sell.side" label="Place of the box" options={[["left", "Left"], ["right", "Right"]]} />
          </Box>
          <Box title="Words">
            <Text k={`sections.${sell}.title`} label="Title" max={50} />
            <Area k="words.sellLine" label="Text" rows={3} />
            <Text k="words.sellBtn" label="Button" max={24} />
            <Toggle k={`sections.${sell}.on`} label="Show this part" />
          </Box>
        </>
      )}
      {tab === "notice" && (
        <Box title="Notice bar">
          <Toggle k="notice.on" label="Show the bar" />
          <Area k="notice.text" label="Words" max={160} />
          <Text k="notice.link" label="Button" hint="Leave empty for no button." max={24} />
          <Text k="notice.to_page" label="The button opens" hint="A page of this site, such as /marketplace/collections" max={200} error={notice.to_page} />
          <div className="pair">
            <DateField k="notice.from" label="First day" />
            {/* the date box is the project's one (PR #1619 puts it into DateField); the mistake stands under it */}
            <div className={notice.to ? "dbad" : undefined}><DateField k="notice.to" label="Last day" />{notice.to && <small className="er" role="alert">{notice.to}</small>}</div>
          </div>
        </Box>
      )}
    </>
  );
}

// ── Search ──
export function SearchPage() {
  const d = useDraft();
  const s = d.doc.search;
  const [missed, setMissed] = useState<{ word: string; times: number }[] | null>(null);
  useEffect(() => { searchedWords().then((r) => setMissed(r.filter((x) => Number(x.hits) === 0).slice(0, 20)), () => setMissed([])); }, []);
  const add = (key: "topics" | "blocked") => (w: string) => {
    if (s[key].some((x) => x.toLowerCase() === w.toLowerCase())) return "It is there already.";
    if (s[key].length >= 40) return "40 words at most.";
    d.set(`search.${key}`, [...s[key], w]);
  };
  const drop = (key: "topics" | "blocked") => (i: number) => d.set(`search.${key}`, s[key].filter((_, j) => j !== i));
  return (
    <>
      <Box title="Search box">
        <Text k="search.hint" label="Words inside the box" max={40} />
        <Toggle k="search.cats" label="Category list on the left" />
        <Toggle k="search.picture" label="Search with a picture" />
        <Toggle k="search.suggest" label="Suggestions while typing" />
      </Box>
      <Box title="Quick topics">
        <Chips items={s.topics} onRemove={drop("topics")} />
        {!s.topics.length && <Hint>No topics chosen: the most used topics of photos on sale show.</Hint>}
        <Adder label="A new topic" onAdd={add("topics")} />
        <Toggle k="search.auto" label="Choose topics by themselves" hint="Uses the words people search most." />
      </Box>
      <Box title="Searched, but nothing found">
        {missed?.length === 0 && <Hint>Nothing in the last 30 days.</Hint>}
        <ul className="rows">
          {missed?.map((m) => (
            <li key={m.word}><div className="gr"><b>{m.word}</b><small>{m.times === 1 ? "Once" : `${m.times} times`}</small></div>
              <Btn onClick={() => d.set("search.same", [...s.same, [m.word, ""]])}>Same as…</Btn></li>
          ))}
        </ul>
      </Box>
      <Box title="Words that mean the same">
        <ul className="rows">
          {s.same.map(([a, b], i) => (
            <li key={i}><div className="gr two2">
              <input aria-label="When someone types" value={a} maxLength={200} onChange={(e) => d.set(`search.same.${i}.0`, e.target.value)} /><span>finds</span>
              <input aria-label="Finds" value={b} maxLength={60} onChange={(e) => d.set(`search.same.${i}.1`, e.target.value)} /></div>
              <IconBtn label="Remove" onClick={() => d.set("search.same", s.same.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></IconBtn></li>
          ))}
        </ul>
        <Btn onClick={() => d.set("search.same", [...s.same, ["", ""]])}><Plus size={18} aria-hidden />Add words</Btn>
      </Box>
      <Box title="Blocked words"><Chips items={s.blocked} onRemove={drop("blocked")} /><Adder label="A word to block" onAdd={add("blocked")} /></Box>
    </>
  );
}

// ── Categories ──
const slug = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
export function CategoriesPage() {
  const d = useDraft();
  const counts = new Map((useShopCats() ?? []).map((c) => [c.category, c.photos]));
  const [pick, setPick] = useState<number | null>(null);
  const cats = d.doc.cats;
  const add = (name: string) => {
    const id = slug(name) || `c-${cats.length + 1}`;
    if (cats.some((c) => c.id === id || c.name.toLowerCase() === name.toLowerCase())) return "This category is there already.";
    if (cats.length >= 60) return "60 categories at most.";
    d.edit((x) => { x.cats.push({ id, name: name.slice(0, 40), icon: "camera", photo: "", on: true }); });
  };
  return (
    <>
      <Box title="Categories">
        <Toggle k="hideEmpty" label="Hide empty categories by itself" />
        <ul className="rows">
          {cats.map((c, i) => {
            const n = counts.get(c.id) ?? 0, Icon = categoryIcon(iconName(c.icon));
            return (
              <li key={c.id} className={c.on ? undefined : "off"}>
                <UpDown i={i} n={cats.length} name={c.name} onMove={(to) => d.edit(moveIn("cats", i, to))} />
                <button type="button" className="cov" aria-label={`Change the cover of ${c.name}`} onClick={() => setPick(i)}>{c.photo ? <Picture value={c.photo} /> : <Icon size={20} aria-hidden />}</button>
                <div className="gr"><input aria-label="Name" value={c.name} maxLength={40} onChange={(e) => d.set(`cats.${i}.name`, e.target.value)} />
                  <small>{n ? (n === 1 ? "1 photo" : `${n} photos`) : d.doc.hideEmpty ? "Empty, hidden" : "Empty"}</small></div>
                <SwitchInput aria-label={`Show ${c.name}`} checked={c.on} onChange={(e) => d.set(`cats.${i}.on`, e.target.checked)} />
              </li>
            );
          })}
        </ul>
        <Adder label="Name of a new category" onAdd={add} />
      </Box>
      <Hint>Names and order here change the Marketplace only. The Feed keeps its own.</Hint>
      {pick !== null && <PicturePicker value={cats[pick]?.photo ?? ""} onPick={(v) => d.set(`cats.${pick}.photo`, v)} onClose={() => setPick(null)} />}
    </>
  );
}

// ── Licences ──
export function LicencesPage() {
  const d = useDraft();
  return (
    <>
      {(["std", "ext"] as const).map((k) => {
        const l = d.doc.lic[k];
        return (
          <Box key={k} title={k === "std" ? "Standard licence" : "Extended licence"}>
            <Text k={`lic.${k}.name`} label="Name" max={24} />
            <Text k={`lic.${k}.line`} label="Short text" max={100} />
            <div className="f">
              <span className="lb">What the buyer may do</span>
              <ul className="rows">
                {l.yes.map((x, i) => (
                  <li key={i}><div className="gr"><input aria-label={`Rule ${i + 1}`} value={x} maxLength={140} onChange={(e) => d.set(`lic.${k}.yes.${i}`, e.target.value)} /></div>
                    <IconBtn label={`Remove rule ${i + 1}`} disabled={l.yes.length === 1} onClick={() => d.set(`lic.${k}.yes`, l.yes.filter((_, j) => j !== i))}><Trash2 size={18} aria-hidden /></IconBtn></li>
                ))}
              </ul>
            </div>
            <Btn disabled={l.yes.length >= 12} onClick={() => d.set(`lic.${k}.yes`, [...l.yes, ""])}><Plus size={18} aria-hidden />Add a rule</Btn>
            <Area k={`lic.${k}.full`} label="Full licence" rows={12} max={8000}
              hint="Opens with “Read the full licence” on the photo page. Every order keeps the words of its day. Left empty, the standard text shows." />
          </Box>
        );
      })}
      <AgreementBox />
    </>
  );
}

// ── Words and pages ──
export function WordsPage() {
  const d = useDraft();
  const faq = d.doc.words.faq;
  return (
    <>
      <Box title="Buttons and messages">
        <Text k="words.buy" label="Buy button" max={24} />
        <Segment k="words.tax" label="Line under Buy" options={TAX_LINES} hint={d.doc.words.tax ? `The photo page and the receipt say: “${d.doc.words.tax}”` : "No line on the photo page or the receipt."} />
        <Text k="words.none" label="Search found nothing" max={40} />
        <Text k="words.noneLine" label="Line below it" />
        <Text k="words.closed" label="When the shop is closed" />
        <Text k="words.thanks" label="After paying" />
        <Area k="words.figuresNote" label="Note under Love and Sold" hint="Shown on the photo page under the score and sold figures. If you leave it empty, the usual note shows." max={200} />
      </Box>
      <MailWords />
      <Box title="Questions">
        {faq.map((_, i) => (
          <div className="qa" key={i}><div><Text k={`words.faq.${i}.0`} label="Question" max={90} /><Area k={`words.faq.${i}.1`} label="Answer" max={600} /></div>
            <IconBtn label={`Remove question ${i + 1}`} onClick={() => d.set("words.faq", faq.filter((_x, j) => j !== i))}><Trash2 size={18} aria-hidden /></IconBtn></div>
        ))}
        <Btn disabled={faq.length >= 20} onClick={() => d.set("words.faq", [...faq, ["", ""]])}><Plus size={18} aria-hidden />Add a question</Btn>
      </Box>
    </>
  );
}

// ── Google and AI ──
const cutAt = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);
export function GooglePage() {
  const { doc: { seo } } = useDraft();
  return (
    <>
      <Box title="On Google">
        <Text k="seo.title" label="Title" count={60} max={120} />
        <Area k="seo.text" label="Text" hint="Up to 155 letters shows in full." rows={3} max={300} />
        <div className="ggl"><small>50mmretina.com › marketplace</small><b>{cutAt(seo.title, 60)}</b><p>{cutAt(seo.text, 155)}</p></div>
      </Box>
      <Box title="Share picture"><PictureField k="seo.share" empty="No picture chosen: the site's own share picture is used." /></Box>
      <Box title="Who may read the page">
        <Toggle k="seo.index" label="Google and other search sites" />
        <Toggle k="seo.ai" label="AI answers, such as ChatGPT and Gemini" />
      </Box>
    </>
  );
}

// ── Who can see it ──
// Two controls, two blocks, each saying when it works (item 74): the switch of the whole shop at once, the parts after Publish.
const WHO = [["off", "Nobody"], ["selected", "Selected members"], ["all", "Everyone"]] as const;
const PARTS = [["who.buy", "Buy"], ["who.sell", "Sell"], ["who.hearts", "Love a photo"], ["who.picture", "Search with a picture"]] as const;
export function WhoPage() {
  const d = useDraft();
  return (
    <>
      <section className="p ins">
        <header><h3>The whole shop</h3><Tag tone="ok">Works at once</Tag></header>
        <div className="[&>div]:max-w-none"><Suspense fallback={null}><AdminVideoFeature feature="marketplace" /></Suspense></div>
      </section>
      <section className="p ins">
        <header><h3>Parts of the shop</h3><Tag tone="wn">After Publish</Tag></header>
        <ul className="rows">{PARTS.map(([k, name]) => (
          <li key={k}><div className="gr"><span>{name}</span></div>
            <select aria-label={`Who can use ${name}`} value={String(d.get(k))} onChange={(e) => d.set(k, e.target.value)}>{WHO.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></li>
        ))}</ul>
        <Toggle k="who.guest" label="People without an account can see the shop" hint="They sign in to buy." />
        <Hint>Selected members are the ones in the list of the whole shop above.</Hint>
      </section>
      <Box title="Android and iPhone apps"><p>The apps show the photos and prices. Buying stays on the website, because of the app store rules.</p></Box>
    </>
  );
}
