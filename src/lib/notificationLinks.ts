import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { isWalletNotificationType } from "@/lib/native/iosReview";
import { postPath } from "@/lib/posts/postPath";
import { safeAppLink } from "@/lib/notifications/broadcastTap";
/**
 * Single source of truth for "where does this notification take me?".
 *
 * Used by BOTH the in-app notification bell and the push-notification tap
 * handler, so the two can never drift apart. A push payload only carries
 * `type` and `reference_id`, which is all this needs.
 */
export type NotifLinkInput = {
  type: string;
  reference_id?: string | null;
  /**
   * The referenced MEMBER's name-URL handle, for the two types whose
   * destination is a person.
   *
   * F-95 — OPTIONAL, AND ITS ABSENCE IS NOT AN ID URL. This function used to
   * return `/profile/${reference_id}` for new_follower and friend_accepted,
   * which puts a UUID in the address bar and keeps it there, because an in-app
   * navigate() is never seen by the edge redirect.
   *
   * The in-app bell and the notifications page resolve this from
   * profileMapCache and pass it. A PUSH payload carries only type and
   * reference_id, so it cannot — and there a tap falls through to the same
   * destination this function has always used when reference_id is missing
   * (/friends, /feed). Stated rather than hidden: tapping one of those two
   * push types lands one screen wider than before. That is the honest cost of
   * not shipping a UUID, and it is recoverable in one tap.
   */
  handle?: string | null;
  /** 7850 · an admin push's own address (push_broadcasts.link). Opened only when it is inside this site. */
  link?: string | null;
};

export function getNotifLink(notif: NotifLinkInput): string {
  // App Store 3.1.1: the iOS app has no wallet — a money notification (or a
  // push tap on one) never opens /wallet there.
  if (isNativeIOSApp() && isWalletNotificationType(notif.type)) return "/dashboard";
  switch (notif.type) {
    // The DB triggers store NEW.post_id in reference_id for these, so we can
    // open the exact post instead of dumping the user on the feed (bug report
    // 2026-07-31: "clicking the notification doesn't take me to the comment").
    case "post_reaction":
    case "post_comment":
    // Added 2026-08-11. The fan-out to people tagged in someone else's photo
    // carries the SAME reference_id — the post — because the thing you are
    // being told about is activity on that post. Without these two cases they
    // would fall through to the default and land the member on /dashboard,
    // which is the exact bug new_post_from_following had.
    case "tagged_post_reaction":
    case "tagged_post_comment":
      return notif.reference_id ? postPath(notif.reference_id) : "/feed";
    // A reply to a comment. Measured on production 2026-08-02: of 11 rows,
    // 9 reference_ids are live posts, 2 are posts that have since been deleted,
    // and NONE is a gallery image — so this is a post reply in practice and
    // "/discover" was sending people to a gallery that has nothing to do with
    // the reply they were told about.
    case "comment_reply":
      return notif.reference_id ? postPath(notif.reference_id) : "/feed";
    // Stories v2 (Owner 6 Nov): "X commented on your story" — reference_id is
    // the story; /stories/<id> opens it in the one StoryViewer (Owner 7 Nov:
    // a story has its own address; the viewer shows /<handle>/stories/<id>).
    case "story_comment":
      return notif.reference_id ? `/stories/${notif.reference_id}` : "/feed";
    // Reactions and comments on the home-page gallery. reference_id points at a
    // `portfolio_images` row, which has NO page of its own anywhere in the app,
    // so the gallery is the closest true destination. Deliberately unchanged.
    case "image_reaction":
    case "image_comment":
      return "/discover";
    // Someone you follow posted. reference_id is that post — verified on
    // production. This was the single highest-volume type with no case at all,
    // so it fell through to the default and landed every member on /dashboard.
    case "new_post_from_following":
      return notif.reference_id ? postPath(notif.reference_id) : "/feed";
    case "competition_vote":
    case "entry_approved":
    case "entry_rejected":
    case "competition_winner":
    case "new_competition":
      return notif.reference_id ? `/competitions/${notif.reference_id}` : "/competitions";
    // A pending request needs the Awaited list (where it can be accepted), not
    // the sender's profile. /friends opens on Awaited when requests are waiting.
    case "friend_request":
      return "/friends";
    // These are informational — the person is the destination.
    case "new_follower":
    case "friend_accepted":
      return notif.handle ? `/${notif.handle}` : "/friends";
    case "role_approved":
    case "role_rejected":
      return "/dashboard";
    case "ticket_reply":
      return "/help-support";
    case "deposit_approved":
    case "deposit_rejected":
      return isNativeIOSApp() ? "/dashboard" : "/wallet";
    // A badge is an honour an admin gives (Owner 26 Nov): its notice opens the
    // Premium Members page, not My Certificates (Owner bug list 27 Nov, item 4).
    case "shop_photo_ready": // news about a photographer's own photo (SQL 20261228_8200)
    case "shop_photo_live":
    case "shop_photo_rejected":
    case "shop_photo_failed":
    case "shop_price_ask": // the photographer answers yes or no there (SQL 20261228_8170); no selling in the iPhone app
      return isNativeIOSApp() ? "/dashboard" : "/marketplace/sell";
    case "shop_photo_sold": // the sale and its money are in the Wallet (SQL 20261229_8360)
    case "shop_photo_paid":
      return isNativeIOSApp() ? "/dashboard" : "/wallet";
    case "badge_awarded":
      return "/premium-members"; // PREMIUM_MEMBERS_PATH (not imported: this file stays light for the push handler)
    case "certificate_issued":
      return "/certificates";
    case "potd_featured":
    case "featured_artist":
      return "/";
    case "journal_published":
      return notif.reference_id ? `/journal/${notif.reference_id}` : "/journal";
    case "course_published":
      return notif.reference_id ? `/courses/${notif.reference_id}` : "/courses";
    case "course_homework_answered": // SQL 20261229_8370; reference_id = the course
      return notif.reference_id ? `/courses/${notif.reference_id}` : "/courses";
    case "course_homework_sent": // to the teacher: the course in Admin, on its Homework tab
      return notif.reference_id ? `/admin/courses?open=${notif.reference_id}&tab=homework` : "/admin/courses";
    case "post_tag":
      return notif.reference_id ? postPath(notif.reference_id) : "/feed";
    // A reply on a sponsored ad. reference_id is the ad_creatives row, which
    // has its own page — an ad is not a post, so /post/<id> would 404.
    case "ad_comment_reply":
      return notif.reference_id ? `/ad/${notif.reference_id}` : "/feed";
    // "🎉 Today is <name>'s Birthday" — the whole point is to go and wish them,
    // so the destination is that person. reference_id is the celebrant, written
    // by emit_birthday_notifications().
    case "birthday":
      return notif.handle ? `/${notif.handle}` : "/feed";
    // First-post reminder (site_settings `first_post_nudge`, emitted by
    // public.first_post_reminders_tick()): one tap opens the normal post flow.
    case "first_post_reminder":
      return "/feed?compose=1";
    // Private messages (SQL 1500): the push carries data.type = 'new_message' and reference_id = the chat id.
    // One tap opens that chat; without an id, the message list. Before this it fell to /dashboard.
    case "new_message":
      return notif.reference_id ? `/messages/${notif.reference_id}` : "/messages";
    // 7850 (Owner 6 Dec 2026): an admin push in the bell opens the address the admin gave it —
    // only an address inside this site (safeAppLink, the same rule as the phone tap). No address:
    // the notifications page, where the whole message can be read.
    case "admin_push":
      return safeAppLink(notif.link) ?? "/notifications";
    // 8130 (Owner 27 Dec 2026): an alert on an admin's phone. With an id it opens that report, else the admin front page.
    case "admin_alert":
      return notif.reference_id ? `/admin/reports?case=${notif.reference_id}` : "/admin";
    // 8130 · to a member: a hidden or shown post opens the post; a warning, a removal and a thank-you are read in the list.
    case "post_hidden":
    case "post_shown":
      return notif.reference_id ? postPath(notif.reference_id) : "/notifications";
    case "admin_warning":
    case "content_removed":
    case "report_checked":
      return "/notifications";
    default:
      return "/dashboard";
  }
}
