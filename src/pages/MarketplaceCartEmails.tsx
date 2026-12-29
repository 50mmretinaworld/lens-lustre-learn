/**
 * /marketplace/cart-emails?key=… : "Stop these emails" of the cart reminder (SQL 20261229_8250). Works without signing in.
 * Opening the page changes nothing (mail programs open links by themselves); the button does.
 */
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { Button } from "@/components/ui/button";
import { marketErrorText } from "@/lib/marketplace/api";
import { cartMailChoice } from "@/lib/marketplace/cartMail";

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORDS = {
  on: "We write to you when photos wait in your cart.",
  stopped: "Stopped. You get no more emails about your cart.",
  unknown: "This link is not complete. Open it again from the email.",
};

export default function MarketplaceCartEmails() {
  const key = useSearchParams()[0].get("key") ?? "";
  const [state, setState] = useState<keyof typeof WORDS | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!KEY.test(key)) { setState("unknown"); return; }
    let here = true;
    cartMailChoice(key).then((s) => { if (here) setState(s ?? "unknown"); }, (e) => { if (here) setErr(marketErrorText(e)); });
    return () => { here = false; };
  }, [key]);
  const choose = async (stop: boolean) => {
    setBusy(true); setErr(null);
    try { setState((await cartMailChoice(key, stop)) ?? "unknown"); } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };
  return (
    <main className="mx-auto grid min-h-[60vh] max-w-md content-center justify-items-center gap-5 px-4 py-16 text-center">
      <PageSEO title="Cart emails" description="Stop or start the emails about photos in your cart." noindex />
      <h1 className="text-2xl font-bold">Cart emails</h1>
      <p role="status" className="text-muted-foreground">{state ? WORDS[state] : err ? "" : "One moment…"}</p>
      {err && <p role="alert" className="text-destructive">{err}</p>}
      {(state === "on" || state === "stopped") && (
        <Button className="min-h-11" variant={state === "on" ? "default" : "outline"} disabled={busy} onClick={() => void choose(state === "on")}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{state === "on" ? "Stop these emails" : "Send them again"}
        </Button>
      )}
      <Link to="/marketplace/purchases" className="inline-flex min-h-11 items-center underline">Open my cart</Link>
    </main>
  );
}
