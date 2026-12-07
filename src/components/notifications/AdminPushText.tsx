/**
 * 7850 · THE way an admin push is written in the bell (Owner 6 Dec 2026: "Colour + push into bell").
 *
 * One piece for every place that draws one: the bell panel and /notifications (centre rows), the
 * classic bell rows (centre switch off) and the "Bell" preview in Admin → Push. So the admin sees
 * exactly what members will see.
 *
 *   headline  bold, in the headline colour
 *   message   underneath, in the message colour
 *   {name}    the READER's own first name (same rule as the phone push: fillName)
 *
 * A push with any colour is drawn on a dark card (PUSH_CARD_BG) in BOTH themes, so bright green or
 * yellow stays readable on the white light-mode page. A push without colours is plain text in the
 * page's own colours, like every other notification.
 */
import { useAuth } from "@/hooks/core/useAuth";
import { useMemberNames } from "@/hooks/profile/useMemberNames";
import { fillName, firstNameOf } from "@/lib/notifications/broadcastTap";
import { PUSH_CARD_BG, hasPushColour, pushColour } from "@/lib/notifications/pushColour";

/** Normal text colours on the dark card when only one of the two is coloured. */
const CARD_TITLE = "#fafafa";
const CARD_BODY = "#d4d4d8";

export interface AdminPushTextProps {
  title: string | null | undefined;
  message: string | null | undefined;
  titleColor?: string | null;
  bodyColor?: string | null;
  /** Whose first name fills {name}. Leave out: the signed-in reader. */
  firstName?: string | null;
  /** Fewer lines (the classic bell's narrow column). */
  compact?: boolean;
}

/** The reader's own first name, for {name}. null until known (fillName then writes "there"). */
export function useReaderFirstName(): string | null {
  const { user } = useAuth();
  const names = useMemberNames(user?.id ? [user.id] : []);
  return firstNameOf(user?.id ? names.get(user.id)?.full_name : null);
}

export function AdminPushTextView({ title, message, titleColor, bodyColor, firstName, compact = false }: AdminPushTextProps) {
  const t = fillName((title ?? "").trim(), firstName);
  const m = fillName((message ?? "").trim(), firstName);
  const coloured = hasPushColour(titleColor, bodyColor);
  const tc = pushColour(titleColor);
  const bc = pushColour(bodyColor);
  const clampT = compact ? "line-clamp-1" : "line-clamp-2";
  const clampM = compact ? "line-clamp-2" : "line-clamp-4";

  if (!coloured) {
    return (
      <span className="block min-w-0" data-admin-push="plain">
        {t && <strong className={`block font-semibold ${clampT}`}>{t}</strong>}
        {m && <span className={`block whitespace-pre-line ${clampM}`}>{m}</span>}
      </span>
    );
  }
  return (
    <span
      className="block min-w-0 rounded-lg px-3 py-2"
      style={{ backgroundColor: PUSH_CARD_BG }}
      data-admin-push="coloured"
    >
      {t && <strong className={`block font-semibold ${clampT}`} style={{ color: tc ?? CARD_TITLE }}>{t}</strong>}
      {m && <span className={`block whitespace-pre-line ${clampM}`} style={{ color: bc ?? CARD_BODY }}>{m}</span>}
    </span>
  );
}

/** For the bell: fills {name} with the signed-in reader's first name. */
export default function AdminPushText(props: Omit<AdminPushTextProps, "firstName">) {
  const first = useReaderFirstName();
  return <AdminPushTextView {...props} firstName={first} />;
}
