/**
 * "For admin" — the admin alerts at the top of the bell and of /notifications (Owner 27 Dec 2026). They were counted
 * in the bell but never listed, so an admin saw a number and no report. One piece for both places. A press opens the
 * exact report and marks that alert read; "Mark all read" leaves alerts alone that the admin has not opened.
 */
import { Link } from "react-router-dom";
import { Banknote, Flag, HelpCircle, Shield, Store, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/core/use-toast";
import { adminAlertLink } from "@/lib/admin/workDesk";
import { relativeAge } from "@/lib/notifications/describe";

export interface AdminAlertRow { id: string; type?: string | null; title?: string | null; message: string; reference_id?: string | null; created_at: string }

const iconFor = (type?: string | null) =>
  !type ? Shield : type.startsWith("shop_") && type !== "shop_report" ? Store : /_report$|^report_/.test(type) ? Flag : /withdrawal|deposit/.test(type) ? Banknote : /ticket/.test(type) ? HelpCircle : Shield;

export default function AdminAlertList({ alerts, onRead, onOpen }: { alerts: AdminAlertRow[]; onRead: (id: string) => void; onOpen?: () => void }) {
  if (alerts.length === 0) return null;
  const read = async (id: string) => {
    const { error } = await supabase.from("admin_notifications").update({ is_read: true }).eq("id", id);
    if (error) { toast({ title: "Could not mark it read", description: error.message, variant: "destructive" }); return; }
    onRead(id);
  };
  return (
    <section aria-label="For admin" data-testid="admin-alerts">
      <h2 className="px-4 pb-1 pt-3 text-xs font-semibold text-foreground">For admin</h2>
      {alerts.map((a) => {
        const Icon = iconFor(a.type);
        return (
          <div key={a.id} className="flex items-center gap-3 border-b border-border/50 px-4 py-3 transition-colors hover:bg-muted/20">
            <Link to={adminAlertLink(a.type, a.reference_id)} onClick={() => { void read(a.id); onOpen?.(); }} className="flex min-w-0 flex-1 items-center gap-3" data-testid="admin-alert">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">{a.title || "Admin alert"}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{a.message}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{relativeAge(a.created_at)}</span>
            </Link>
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" onClick={() => void read(a.id)} aria-label="Mark this alert read"><X /></Button>
          </div>
        );
      })}
    </section>
  );
}
