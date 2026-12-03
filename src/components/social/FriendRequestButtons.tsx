/**
 * THE ONE answer to a friend request — Owner 3 Dec 2026: "Confirm and Reject button — as per central button style".
 *
 * Every place that answers a RECEIVED friend request draws exactly this: a primary "Confirm" and a secondary
 * "Reject", both the central <Button> (src/components/ui/button.tsx). The notification bell, Dashboard → People,
 * the Friends page, Discover cards, profile actions and the "who reacted" list all use it; the ratchet
 * src/components/social/__tests__/FriendRequestButtonsOneRule.test.ts keeps any other drawing (✓ / ✕ icons,
 * "Accept" pills) from coming back. The callers keep their own data calls — this piece only draws and wires.
 */
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nContext";

export interface FriendRequestButtonsProps {
  onConfirm: () => void | Promise<void>;
  onReject: () => void | Promise<void>;
  /** a request is being answered — both buttons wait */
  busy?: boolean;
  /** the requester's name, for screen readers ("Confirm Saptarshi Maitra") */
  name?: string | null;
  /** "compact" = inside a dense row (bell, reaction list); "default" = page rows and cards */
  size?: "compact" | "default";
  /** inside a link or a clickable row: the tap must not also open the row */
  stopPropagation?: boolean;
  /** share a row of equal buttons (profile actions): the pair fills its slot, each button half */
  fill?: boolean;
  className?: string;
}

export default function FriendRequestButtons({
  onConfirm, onReject, busy = false, name, size = "default", stopPropagation = false, fill = false, className = "",
}: FriendRequestButtonsProps) {
  const { t } = useI18n();
  const confirm = t("dash.accept", "Confirm");
  const reject = t("dash.decline", "Reject");
  const who = name?.trim() ? ` ${name.trim()}` : "";
  const sizeCls = `${size === "compact" ? "h-8 px-3 text-xs" : "h-9 px-4"}${fill ? " min-w-0 flex-1 basis-0" : ""}`;
  const run = (fn: () => void | Promise<void>) => (e: React.MouseEvent) => {
    if (stopPropagation) { e.preventDefault(); e.stopPropagation(); }
    void fn();
  };
  return (
    <div className={`flex items-center gap-2 ${fill ? "min-w-0" : "shrink-0"} ${className}`} data-testid="friend-request-buttons">
      <Button type="button" size="sm" className={sizeCls} disabled={busy} onClick={run(onConfirm)}
        aria-label={`${confirm}${who}`} data-testid="friend-request-confirm">
        {confirm}
      </Button>
      <Button type="button" size="sm" variant="secondary" className={sizeCls} disabled={busy} onClick={run(onReject)}
        aria-label={`${reject}${who}`} data-testid="friend-request-reject">
        {reject}
      </Button>
    </div>
  );
}
