/** The small picture of a report: the photo as it was reported, or a sign for words, chat, shop and members. */
import { MessageCircle, Store, User } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import { cn } from "@/lib/utils";
import type { ReportCase } from "@/lib/admin/workDesk";

export default function CaseThumb({ c, className }: { c: Pick<ReportCase, "kind" | "snap" | "member">; className?: string }) {
  const src = c.kind === "comment" ? null : c.kind === "member" ? c.member?.avatar || c.snap.photo : c.snap.photo;
  const box = cn("flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-sm font-semibold text-primary", className);
  if (src) return <span className={box}><OptimizedImage src={src} alt="" className="h-full w-full object-cover" /></span>;
  return (
    <span className={box} aria-hidden="true">
      {c.kind === "chat" ? <MessageCircle className="h-5 w-5" /> : c.kind === "shop" ? <Store className="h-5 w-5" /> : c.kind === "member" ? <User className="h-5 w-5" /> : "Aa"}
    </span>
  );
}
