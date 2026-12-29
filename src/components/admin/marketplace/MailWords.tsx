/**
 * Admin → Marketplace → Words and pages: the buyer e-mail and the photographer messages (drawing s-words, item 49).
 * Subject and words of each, a preview with real data, "Send me a test" and Save. Saved at once, not with Publish
 * (SQL 20261229_8290 and 8360, mp_page.mails). Empty words = our own words. The placeholders are filled, and every value escaped,
 * by the database (mp_mail_fill, mp_news_words); fillWords below shows the same here.
 */
import { useEffect, useState } from "react";
import { Bell, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { adminMails, fillWords, MAIL_KINDS, MAIL_MARKS, NEWS_WORDS, saveMails, testMail, type MailKind, type MailState, type MailWords as Words } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { fullDay } from "@/lib/marketplace/ledger";
import { Box, Btn, Labeled, Picture } from "./fields";

type Boxes = Record<MailKind, Words>;
const SAMPLE_REASON = "The photo is not sharp";
const SAMPLE_AMOUNT = "₹239"; // the same sample as "Send me a test" (admin_mp_mail_test, SQL 8360)
const MARK_WORDS: Record<string, string> = { name: "{name} the buyer's first name", photo: "{photo} the photo", licence: "{licence} its licence number", reason: "{reason} our team's reason",
  amount: "{amount} the photographer's part", day: "{day} the day it is held until" };

function boxesOf(s: MailState): Boxes {
  return Object.fromEntries(MAIL_KINDS.map(([k]) => {
    const own = s.mails[k];
    return [k, { subject: own?.subject || (k === "buyer" ? s.subject : ""), body: own?.body ?? "" }];
  })) as Boxes;
}

/** The e-mail as the buyer gets it: with the admin's words the photo on top and "Download the photo"; without, our own. */
function MailLook({ kind, w, s }: { kind: MailKind; w: Words; s: MailState }) {
  const v = { name: s.sample.name, photo: s.sample.photo, licence: s.sample.licence, reason: SAMPLE_REASON };
  const buyerMarks = { name: v.name, photo: v.photo, licence: v.licence }; // the buyer e-mail fills only these three (mp_mail_fill)
  if (kind !== "buyer") {
    const own = NEWS_WORDS[kind];
    const marks = { photo: v.photo, ...(kind === "sold" || kind === "paid" ? { amount: SAMPLE_AMOUNT, day: kind === "sold" ? fullDay(new Date(Date.now() + 60 * 864e5).toISOString()) : "" } : { reason: v.reason }) };
    return (
      <div className="newsp" role="group" aria-label="The message">
        <Bell size={20} aria-hidden />
        <div><b>{fillWords(w.subject.trim() || own.subject, marks)}</b><p>{fillWords(w.body.trim() || own.body, marks)}</p></div>
      </div>
    );
  }
  const body = w.body.trim();
  return (
    <div className="mailp" role="group" aria-label="The e-mail">
      {body ? (
        <>
          <Picture value={s.sample.preview} className="ph" />
          <b>Your photo is ready</b>
          <p>{fillWords(body, buyerMarks)}</p>
          <span className="cta">Download the photo</span>
        </>
      ) : (
        <>
          <b>Hi {v.name},</b>
          <p>{s.thanks}</p>
          <p><strong>{v.photo}</strong><br />Standard licence, number {v.licence}</p>
          <span className="cta dk">Open my purchases</span>
        </>
      )}
    </div>
  );
}

export function MailWords() {
  const [s, setS] = useState<MailState | null>(null);
  const [boxes, setBoxes] = useState<Boxes | null>(null);
  const [kind, setKind] = useState<MailKind>("buyer");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const take = (r: MailState) => { setS(r); setBoxes(boxesOf(r)); };
  useEffect(() => {
    let here = true;
    adminMails().then((r) => { if (here) take(r); }, (e) => { if (here) setErr(marketErrorText(e)); });
    return () => { here = false; };
  }, []);

  const buyer = kind === "buyer";
  if (!s || !boxes) {
    return (
      <Box title="E-mail to the buyer">
        {err ? <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert> : <Loader2 className="animate-spin" aria-label="Loading" />}
      </Box>
    );
  }
  const w = boxes[kind];
  const word = (k: keyof Words, v: string) => setBoxes({ ...boxes, [kind]: { ...w, [k]: v.replace(/\r\n?/g, "\n") } });
  const changed = JSON.stringify(boxes) !== JSON.stringify(boxesOf(s));
  const run = async (what: "save" | "test") => {
    setBusy(what); setErr(null);
    try {
      if (what === "save") { take(await saveMails(boxes)); toast({ title: "E-mail words saved", description: "The next e-mails and messages use them." }); }
      else { await testMail(kind, w); toast({ title: buyer ? "The test e-mail is on its way" : "The test message is in your bell", description: buyer ? "It goes to your own address." : undefined }); }
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(null); }
  };
  const own = buyer ? null : NEWS_WORDS[kind];

  return (
    <>
      <Box title={buyer ? "E-mail to the buyer" : "Message to the photographer"}>
        <form className="mailf" noValidate onSubmit={(e) => { e.preventDefault(); void run("save"); }}>
          <Labeled label={buyer ? "Subject" : "Title"}>{(id) => <input id={id} value={w.subject} maxLength={120} placeholder={own?.subject} onChange={(e) => word("subject", e.target.value)} />}</Labeled>
          <Labeled label="Words" hint={`${MAIL_MARKS[kind].map((m) => MARK_WORDS[m]).join(", ")}. Empty: our own words.`}>
            {(id) => <textarea id={id} rows={3} value={w.body} maxLength={1000} placeholder={own ? own.body : "Empty: our own words."} onChange={(e) => word("body", e.target.value)} />}
          </Labeled>
          {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
          <div className="wr">
            <Btn disabled={busy !== null} onClick={() => void run("test")}>{busy === "test" && <Loader2 className="animate-spin" size={18} aria-hidden />}Send me a test</Btn>
            <button className="b go" disabled={!changed || busy !== null}>{busy === "save" && <Loader2 className="animate-spin" size={18} aria-hidden />}Save</button>
          </div>
        </form>
        <small>The e-mails to photographers are here too.</small>
        <select className="mailk" aria-label="Which e-mail" value={kind} onChange={(e) => setKind(e.target.value as MailKind)}>
          {MAIL_KINDS.map(([k, t]) => <option key={k} value={k}>{k === "buyer" ? t : `To the photographer: ${t}`}</option>)}
        </select>
      </Box>
      <Box title={buyer ? "How the e-mail looks" : "How the message looks"}><MailLook kind={kind} w={w} s={s} /></Box>
    </>
  );
}
