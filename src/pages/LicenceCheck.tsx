/**
 * /licence/:code — the link printed on a licence paper (Owner, 29 Dec 2026, correction 36; SQL 20261229_8330). A client or a
 * printer opens it without signing in and sees whether the licence is real: which photo, whose, which licence and since
 * when. It never says who bought it. The code is the licence number and the photo number together.
 */
import "@/styles/marketplace-page.css";
import "@/styles/mp-L.css";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import PageSEO from "@/components/PageSEO";
import { marketErrorText } from "@/lib/marketplace/api";
import { previewUrl } from "@/lib/marketplace/photos";
import { checkPaper, licenceName, paperDay } from "@/lib/marketplace/receipt";
import { noSave, photoShopPath } from "@/lib/marketplace/shop";

export default function LicenceCheck() {
  const { code = "" } = useParams();
  const q = useQuery({ queryKey: ["mp-licence-paper", code], queryFn: () => checkPaper(code), staleTime: 60_000 });
  const l = q.data;
  const src = l ? previewUrl(l.preview_key) : null;
  return (
    <main className="min-h-screen">
      <PageSEO title="Check a licence" description="See whether a photo licence of 50mm Retina World is real." noindex />
      <div className="mps mpl-page mx-auto w-full max-w-2xl px-4 py-10">
        <h1 className="mb-5 text-3xl font-bold">Check a licence</h1>
        {q.isPending && <p role="status">One moment…</p>}
        {q.isError && <p role="alert" className="cerr">{marketErrorText(q.error)}</p>}
        {q.isSuccess && !l && (
          <div className="mpl-paper"><div>
            <p className="no" role="status"><XCircle size={20} aria-hidden />There is no licence with this number.</p>
            <p>Look at the paper again and type the whole address, with the part after the last line.</p>
          </div></div>
        )}
        {l && (
          <div className="mpl-paper">
            {src && <div className="pic" {...noSave}><OptimizedImage src={src} alt={l.title} /></div>}
            <div>
              {l.state === "valid"
                ? <p className="ok" role="status"><CheckCircle2 size={20} aria-hidden />This licence is real and valid.</p>
                : <p className="no" role="status"><XCircle size={20} aria-hidden />This licence is not valid any more. The money was given back.</p>}
              <h2>{licenceName(l)} licence</h2>
              <p>No. {l.licence_no}, since {paperDay(l.day)}.</p>
              <p>{l.on_sale && l.photo_id ? <Link to={photoShopPath(l.photo_id)} className="underline">{l.title}</Link> : l.title}{l.photo_id ? `, #${l.photo_id.slice(0, 8)}` : ""}.
                {l.seller_id && <> Photo by <MemberName userId={l.seller_id} name={l.seller_name} />.</>}</p>
              {l.state === "valid" && !!l.licence_words?.yes?.length && <ul>{l.licence_words.yes.map((t) => <li key={t}>{t}</li>)}</ul>}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
