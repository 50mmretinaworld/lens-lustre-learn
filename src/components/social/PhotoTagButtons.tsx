/**
 * THE ONE answer to a photo tag ("X tagged you in a photo") — Owner 5 Dec 2026: the ✓ / ✕ icons become words,
 * the same way friend requests became Confirm / Reject (<FriendRequestButtons>, 3 Dec).
 *
 * A primary "Approve" and a secondary "Remove", both the central <Button> (src/components/ui/button.tsx).
 * The notification bell and the Notifications page draw exactly this; the ratchet
 * src/components/social/__tests__/PhotoTagButtonsOneRule.test.ts keeps ✓ / ✕ icon buttons from coming back.
 * The callers keep their own data calls (post_tags status 'approved' / 'declined') — this piece only draws and wires.
 */
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/I18nContext";

export interface PhotoTagButtonsProps {
  onApprove: () => void | Promise<void>;
  onRemove: () => void | Promise<void>;
  /** the tag is being answered — both buttons wait */
  busy?: boolean;
  /** who tagged me, for screen readers ("Approve tag from Saptarshi Maitra") */
  name?: string | null;
  /** "compact" = inside a dense row (bell, notification row); "default" = page rows */
  size?: "compact" | "default";
  className?: string;
}

export default function PhotoTagButtons({
  onApprove, onRemove, busy = false, name, size = "compact", className = "",
}: PhotoTagButtonsProps) {
  const t = useT();
  const approve = t("tag.approve", "Approve");
  const remove = t("tag.remove", "Remove");
  const from = name?.trim() ? ` · ${name.trim()}` : "";
  const sizeCls = size === "compact" ? "h-8 px-3 text-xs" : "h-9 px-4";
  const run = (fn: () => void | Promise<void>) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void fn();
  };
  return (
    <div className={`flex items-center gap-2 shrink-0 ${className}`} data-testid="photo-tag-buttons">
      <Button type="button" size="sm" className={sizeCls} disabled={busy} onClick={run(onApprove)}
        aria-label={`${t("notifications.approve_tag", "Approve tag")}${from}`} data-testid="photo-tag-approve">
        {approve}
      </Button>
      <Button type="button" size="sm" variant="secondary" className={sizeCls} disabled={busy} onClick={run(onRemove)}
        aria-label={`${t("notifications.remove_tag", "Remove tag")}${from}`} data-testid="photo-tag-remove">
        {remove}
      </Button>
    </div>
  );
}
