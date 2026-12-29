/**
 * Admin → Marketplace → Cart emails (approved by the Owner, 29 Dec 2026; SQL 20261229_8250). One email every 15 days to a
 * member whose cart holds photos: price drop, new offer or "your cart is waiting". Left the email with photos that are on
 * sale now, right what Admin controls. The words of all three kinds are saved together with "Save".
 */
import "@/styles/mp-D.css";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText } from "@/lib/marketplace/api";
import { adminCartMail, fillMail, MAIL_KINDS, saveCartMail, testCartMail, type MailDoc, type MailKind, type MailSample, type MailWords } from "@/lib/marketplace/cartMail";
import { formatMinor } from "@/lib/marketplace/money";
import { Box, Btn, Hint, Labeled, Picture, SwitchInput } from "./fields";

function MailView({ kind, words, rows }: { kind: MailKind; words: MailWords; rows: MailSample[] }) {
  const n = Math.max(1, rows.length);
  return (
    <div className="mailw" role="group" aria-label="The email">
      <header>50mm Retina World<b>{fillMail(words.subject, n)}</b></header>
      <div className="in">
        <h4>{fillMail(words.line, n)}</h4>
        {rows.map((r, i) => {
          const was = kind === "drop" ? r.before : kind === "offer" ? r.price : null;
          return (
            <div className="mr" key={i}>
              <Picture value={r.preview} />
              <span><b>{r.title}</b><small>{r.by}</small></span>
              <strong>{was !== null && <s>{formatMinor(was, r.currency)}</s>}{formatMinor(kind === "offer" ? r.coupon : r.price, r.currency)}</strong>
            </div>
          );
        })}
        <span className="cta">Open my cart</span>
        <footer>You get this because photos wait in your cart. Stop these emails.</footer>
      </div>
    </div>
  );
}

const whole = (v: string, low: number, high: number) => (/^\d+$/.test(v.trim()) && Number(v) >= low && Number(v) <= high ? Number(v) : null);

export function CartMailsPage() {
  const [saved, setSaved] = useState<MailDoc | null>(null), [doc, setDoc] = useState<MailDoc | null>(null), [samples, setSamples] = useState<MailSample[]>([]);
  const [days, setDays] = useState(""), [photos, setPhotos] = useState("");
  const [kind, setKind] = useState<MailKind>("drop");
  const [busy, setBusy] = useState<"save" | "test" | null>(null), [err, setErr] = useState<string | null>(null);

  const take = (r: { doc: MailDoc; samples: MailSample[] }) => { setSaved(r.doc); setDoc(r.doc); setSamples(r.samples); setDays(String(r.doc.days)); setPhotos(String(r.doc.photos)); };
  useEffect(() => {
    let here = true;
    adminCartMail().then((r) => { if (here) take(r); }, (e) => { if (here) setErr(marketErrorText(e)); });
    return () => { here = false; };
  }, []);

  if (!doc || !saved) return err ? <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert> : <Loader2 className="mx-auto my-20 h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />;

  const w = doc.words[kind], d = whole(days, 1, 90), p = whole(photos, 1, 6);
  const word = (k: keyof MailWords, v: string) => setDoc({ ...doc, words: { ...doc.words, [kind]: { ...w, [k]: v } } });
  const now = (): MailDoc | null => {
    if (d === null) { setErr("Every how many days: a whole number from 1 to 90."); return null; }
    if (p === null) { setErr("Photos shown in one email: a whole number from 1 to 6."); return null; }
    setErr(null);
    return { ...doc, days: d, photos: p };
  };
  const run = async (what: "save" | "test") => {
    const x = now();
    if (!x) return;
    setBusy(what);
    try {
      if (what === "save") { take(await saveCartMail(x)); toast({ title: "Cart emails saved" }); }
      else { await testCartMail(kind, x); toast({ title: "The test email is on its way", description: "It goes to your own address." }); }
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(null); }
  };
  const changed = days !== String(saved.days) || photos !== String(saved.photos) || JSON.stringify([doc.on, doc.words]) !== JSON.stringify([saved.on, saved.words]);
  const every = d ?? saved.days;

  return (
    <div className="mails">
      <Hint>Sent by your own mail system, only while photos wait in the cart. Press a kind of news to see its email.</Hint>
      <div className="seg" role="group" aria-label="Kind of email">{MAIL_KINDS.map(([k, t]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{t}</button>)}</div>
      <div className="two">
        <MailView kind={kind} words={w} rows={samples.slice(0, p ?? saved.photos)} />
        <Box title="What you control">
          <form className="mf" noValidate onSubmit={(e) => { e.preventDefault(); void run("save"); }}>
            <label className="tick wide"><SwitchInput checked={doc.on} onChange={(e) => setDoc({ ...doc, on: e.target.checked })} /><span>Send cart emails</span></label>
            <Labeled label="Every how many days">{(id) => <input id={id} type="number" inputMode="numeric" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} />}</Labeled>
            <Labeled label="Photos shown in one email">{(id) => <input id={id} type="number" inputMode="numeric" min={1} max={6} value={photos} onChange={(e) => setPhotos(e.target.value)} />}</Labeled>
            <div className="wide"><Labeled label="Subject">{(id) => <input id={id} value={w.subject} maxLength={90} onChange={(e) => word("subject", e.target.value)} />}</Labeled></div>
            <div className="wide"><Labeled label="First line" hint={`{photos} becomes "2 photos", {Photos} "Two photos"${kind === "offer" ? ", {code} the coupon, {percent} its discount" : ""}.`}>{(id) => <input id={id} value={w.line} maxLength={140} onChange={(e) => word("line", e.target.value)} />}</Labeled></div>
            {err && <Alert variant="destructive" className="wide"><AlertDescription>{err}</AlertDescription></Alert>}
            <div className="wide flex flex-wrap gap-2">
              <button className="b go" disabled={!changed || busy !== null}>{busy === "save" && <Loader2 className="animate-spin" size={18} aria-hidden />}Save</button>
              <Btn disabled={busy !== null} onClick={() => void run("test")}>{busy === "test" && <Loader2 className="animate-spin" size={18} aria-hidden />}Send me a test</Btn>
            </div>
          </form>
          <p role="status">{doc.on ? `A member with photos in the cart gets one email every ${every} ${every === 1 ? "day" : "days"}, with all the news in it.` : "Cart emails are off. Nobody gets one."}</p>
        </Box>
      </div>
      <Hint>Your free mail plan has a daily limit, so on a busy day the rest go out the next day. A member who bought or emptied the cart gets no email.</Hint>
    </div>
  );
}
