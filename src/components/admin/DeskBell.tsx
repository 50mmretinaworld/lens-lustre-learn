/**
 * In Admin the bell counts the work that waits: the same number as on the phone, in the menu and on the front page
 * (Owner, 29 Dec 2026, item 76). Two pieces for NotificationBell, drawn only for an admin on an /admin page.
 */
import CountBadge from "@/components/admin/CountBadge";
import { useAdminWork } from "@/hooks/admin/useAdminWork";
import { workSummary } from "@/lib/admin/workDesk";

export function DeskCount() {
  const sum = workSummary(useAdminWork().items);
  return <CountBadge n={sum.total} late={sum.late > 0} className="absolute -right-1 -top-1" />;
}

/** The first line of the open bell: what the number means. */
export function DeskLine({ onOpen }: { onOpen: () => void }) {
  const sum = workSummary(useAdminWork().items);
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center justify-between gap-3 border-b border-border px-4 py-3 text-start text-sm font-semibold text-foreground hover:bg-muted">
      {sum.title}<CountBadge n={sum.total} late={sum.late > 0} />
    </button>
  );
}
