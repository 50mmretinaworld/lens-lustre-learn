/**
 * ADMIN WORK DESK (Owner 27 Dec 2026) — the one place that knows what waits for an admin, what a report case is
 * and where an admin alert leads. The menu numbers, the admin front page, the bell, the Reports desk and the
 * phone push all read from here, so they can never say different things.
 *
 * The database does the counting and the deciding (SQL 8130: admin_work_counts, admin_report_*). This file only
 * asks, names and sorts.
 */
import { supabase } from "@/integrations/supabase/client";

// The generated types do not know the 8130 functions yet.
type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
export async function deskCall<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabase.rpc.bind(supabase) as unknown as Rpc)(fn, args);
  if (error) throw new Error(deskErrorText(error.message));
  return data as T;
}

/** The server's coded refusals in plain words; anything else is shown as it came. */
export function deskErrorText(message: string): string {
  const code = /\b(DESK|MRP)-\d{3}\b/.exec(message)?.[0];
  const text: Record<string, string> = {
    "DESK-001": "Only an admin may do this.",
    "DESK-002": "This report was not found.",
    "DESK-003": "This report was already decided.",
    "DESK-004": "This report is decided on its own page.",
    "DESK-006": "Please write a reason (3 letters or more).",
    "DESK-007": "This member's account is gone or not suspended.",
    "DESK-008": "An admin cannot be suspended here.",
    "DESK-010": "The post is gone or already visible.",
    "MRP-004": "You can report five members a day. Please try again tomorrow.",
  };
  return (code && text[code]) || message;
}

// ── what waits ───────────────────────────────────────────────────────────────────────────────────────────────
export interface WorkItem { key: string; tab: string; n: number; oldest: string | null; warn: boolean }

/** Hours after which waiting work counts as late (shown in red). Work that is not listed is never late. */
const LATE_AFTER_H: Record<string, number> = {
  reports: 24, tickets: 24, withdrawals: 24, deposits: 24, sellers: 72, shop_photos: 72, copied_photos: 72, shop_reports: 24, shop_asks: 24, deletions: 72, account_reviews: 72, held_messages: 24,
};
const ITEM_LABEL: Record<string, [one: string, many: string]> = {
  reports: ["Report", "Reports"], tickets: ["Support ticket", "Support tickets"], withdrawals: ["Withdrawal", "Withdrawals"], deposits: ["Deposit", "Deposits"],
  sellers: ["Seller to approve", "Sellers to approve"], shop_photos: ["Shop photo to check", "Shop photos to check"], copied_photos: ["Possible copied photo", "Possible copied photos"],
  shop_reports: ["Report about a shop photo", "Reports about shop photos"], shop_asks: ["Request from a photo buyer", "Requests from photo buyers"],
  entries: ["Entry to check", "Entries to check"], applications: ["Role application", "Role applications"], deletions: ["Account to delete", "Accounts to delete"],
  account_reviews: ["Account under review", "Accounts under review"], held_messages: ["Held message", "Held messages"], referrals: ["Referral", "Referrals"],
  jobs: ["Failed job", "Failed jobs"], backup: ["Database backup", "Database backup"],
};

export const isLate = (i: WorkItem, now = Date.now()): boolean =>
  i.warn || (!!i.oldest && i.key in LATE_AFTER_H && now - new Date(i.oldest).getTime() > LATE_AFTER_H[i.key] * 3_600_000);

export const itemLabel = (i: WorkItem): string => (ITEM_LABEL[i.key] ? ITEM_LABEL[i.key][i.n === 1 ? 0 : 1] : i.key);

/** Unread alerts are not work of their own: each belongs to a report, ticket … that is counted already. */
export const realWork = (items: WorkItem[]): WorkItem[] => items.filter((i) => i.key !== "alerts");

/** "7 things need you" and "3 are late" — the same words on the front page and in the phone menu. */
export function workSummary(items: WorkItem[]): { title: string; sub: string; total: number; late: number } {
  const work = realWork(items);
  const total = work.reduce((s, i) => s + i.n, 0);
  const late = work.filter((i) => isLate(i)).length;
  return {
    total, late,
    title: total === 0 ? "Nothing needs you" : total === 1 ? "1 thing needs you" : `${total} things need you`,
    sub: total === 0 ? "All reports, tickets and requests are done." : late === 0 ? "Nothing is late" : late === 1 ? "1 kind of work is late" : `${late} kinds of work are late`,
  };
}

/** Marketplace is a menu of its own since 28 Dec 2026: its work stands beside the page where it is done. */
const PAGE_OF: Record<string, string> = { sellers: "mp_people", shop_photos: "mp_photos", copied_photos: "mp_copies", shop_reports: "mp_copies", shop_asks: "mp_orders" };
export const tabOf = (i: WorkItem): string => PAGE_OF[i.key] ?? i.tab;

/** Admin → Marketplace → Dashboard, "Waiting for you": the shop's own lines of the same count (SQL 20261229_8280), in the drawn order. */
const SHOP_WORDS: [key: string, one: string, many: string][] = [
  ["shop_photos", "photo to check", "photos to check"], ["copied_photos", "picture that looks the same", "pictures that look the same"],
  ["shop_reports", "report from people", "reports from people"], ["sellers", "photographer to check", "photographers to check"],
  ["shop_asks", "buyer asks for help", "buyers ask for help"],
];
export const shopWork = (items: WorkItem[]): WorkItem[] => SHOP_WORDS.flatMap(([k]) => items.filter((i) => i.key === k && i.n > 0));
export const waitingWords = (i: WorkItem): string => { const w = SHOP_WORDS.find(([k]) => k === i.key); return w ? w[i.n === 1 ? 1 : 2] : itemLabel(i); };

export interface TabCount { n: number; late: boolean }
/** The number on each admin menu line. A menu with two kinds of work (Marketplace) shows the sum. */
export function tabCounts(items: WorkItem[], now = Date.now()): Record<string, TabCount> {
  const out: Record<string, TabCount> = {};
  for (const i of items) {
    const c = (out[tabOf(i)] ??= { n: 0, late: false });
    c.n += i.n;
    c.late ||= isLate(i, now);
  }
  return out;
}
/** The number on a closed menu group. Unread alerts are left out: they would count the same report twice. */
export function groupCount(tabs: readonly string[], counts: Record<string, TabCount>): TabCount {
  return tabs.reduce<TabCount>((s, t) => (t !== "admin_notifications" && counts[t] ? { n: s.n + counts[t].n, late: s.late || counts[t].late } : s), { n: 0, late: false });
}

/** "26 hours", "3 days", "just now" */
export function ageText(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return h === 1 ? "1 hour" : `${h} hours`;
  return `${Math.floor(h / 24)} days`;
}

// ── report cases ─────────────────────────────────────────────────────────────────────────────────────────────
export type CaseKind = "post" | "comment" | "chat" | "shop" | "member";
export type Decision = "keep" | "hide" | "warn" | "remove" | "suspend";
export interface ReportCase {
  id: string; kind: CaseKind; target: string; target_id: string;
  snap: { text?: string; photo?: string; large?: string; photos?: number; video?: boolean; post_id?: string; posted_at?: string; on?: string };
  people: number; first_at: string; last_at: string; status: "open" | "done";
  decision: Decision | "elsewhere" | null; decision_reason: string | null; decided_at: string | null; decided_by: string | null;
  member: { id: string; name: string; handle: string | null; avatar: string | null } | null;
  reasons: { reason: string; n: number }[]; exists: boolean; hidden: "auto" | "admin" | null;
}
export interface ReportCaseDetail extends ReportCase {
  reports: { by: string | null; by_id: string | null; reason: string; details: string | null; at: string }[];
  past: { warnings: number; removed: number; cases: number; suspended: boolean };
}
export interface CaseList { rows: ReportCase[]; total: number; open: Partial<Record<CaseKind, number>> }

export const KIND_LABEL: Record<CaseKind, string> = { post: "Posts", comment: "Comments", chat: "Chat", shop: "Shop", member: "Members" };
export const reasonText = (r: string): string => { const s = r.replace(/_/g, " ").trim(); return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "No reason"; };

export function caseTitle(c: Pick<ReportCase, "kind" | "snap" | "member">): string {
  const what = c.kind === "post" ? (c.snap.video ? "Video" : c.snap.photo ? "Photo" : "Post") : c.kind === "shop" ? "Shop photo" : c.kind === "comment" ? "Comment" : c.kind === "chat" ? "Chat" : "Member";
  if (c.kind === "member") return `Member: ${c.member?.name ?? "deleted account"}`;
  if (c.kind === "chat") return c.member ? `Chat with ${c.member.name}` : "Group chat";
  return `${what} by ${c.member?.name ?? "a deleted account"}`;
}
const AUTO_REASON = "Flagged by the automatic check"; // written by report_case_add (SQL 8130)
/** Who reported it, in words. The automatic check is one of the "people" the database counts, but it is no person. */
export function reportedBy(c: Pick<ReportCase, "people" | "reasons">): string {
  const auto = c.reasons.some((r) => r.reason === AUTO_REASON);
  const n = c.people - (auto ? 1 : 0);
  const members = n === 1 ? "1 person" : `${n} people`;
  return !auto ? members : n < 1 ? "The automatic check" : `${members} and the automatic check`;
}
export const caseReasons = (c: Pick<ReportCase, "people" | "reasons">): string =>
  c.reasons.length > 0 && c.reasons.every((r) => r.reason === AUTO_REASON) ? AUTO_REASON :
  `${reportedBy(c)}: ${c.reasons.filter((r) => r.reason !== AUTO_REASON).map((r) => reasonText(r.reason).toLowerCase()).join(", ")}`;

/** Which buttons a case gets. Chat and shop reports are decided on their own pages. */
export function caseDecisions(c: Pick<ReportCase, "kind" | "member" | "exists" | "snap">): Decision[] {
  if (c.kind === "chat" || c.kind === "shop") return [];
  const d: Decision[] = ["keep"];
  if (c.kind === "post" && c.exists) d.push("hide");
  if (c.member) d.push("warn");
  if (c.kind !== "member" && c.exists) d.push("remove");
  if (c.member) d.push("suspend");
  return d;
}
const DECIDED: Record<string, string> = { keep: "Kept", hide: "Hidden", warn: "Member warned", remove: "Removed", suspend: "Member suspended", elsewhere: "Closed" };
export const decidedText = (c: Pick<ReportCase, "decision" | "decision_reason" | "decided_by">): string =>
  `${DECIDED[c.decision ?? ""] ?? "Done"}: ${c.decision_reason ?? ""}${c.decided_by ? `. By ${c.decided_by}` : ""}`;

/** The page a chat or shop report is decided on. */
export const CASE_PAGE: Partial<Record<CaseKind, { to: string; label: string }>> = {
  chat: { to: "/admin/messages?tab=reports", label: "Open in Messages" },
  shop: { to: "/admin/mp_copies", label: "Open in Marketplace" },
};

// ── alerts ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Where an admin alert leads: the exact report, or the page where that work waits. */
export function adminAlertLink(type: string | null | undefined, ref?: string | null): string {
  switch (type) {
    case "post_report": case "comment_report": case "chat_report": case "shop_report": case "member_report":
      return ref ? `/admin/reports?case=${ref}` : "/admin/reports";
    case "report_fault": return "/admin/reports";
    case "shop_seller": return "/admin/mp_people";
    case "shop_photo": return "/admin/mp_photos";
    case "withdrawal_request": return "/admin/wallet";
    case "deposit_request": return "/admin/transactions";
    case "support_ticket": case "new_ticket": return "/admin/support_tickets";
    case "role_application": return "/admin/applications";
    case "deletion_request": return "/admin/account_reviews";
    case "backup_reminder": return "/admin/database";
    default: return "/admin";
  }
}

export interface AlertSettings { groups: string[]; quiet_on: boolean; quiet_from: string; quiet_to: string; auto_hide: boolean; auto_hide_people: number }
export const ALERT_GROUPS: { key: string; label: string }[] = [
  { key: "reports", label: "Reports: posts, comments, members" },
  { key: "chat", label: "Chat reports" },
  { key: "shop", label: "Marketplace: sellers, photos, reports" },
  { key: "money", label: "Withdrawals and deposits" },
  { key: "tickets", label: "Support tickets" },
  { key: "members", label: "Members who ask to be deleted" },
  { key: "applications", label: "Role applications" },
];

/** Days since the last backup; null = never. Older than this many days is a warning (same rule as admin_work_counts). */
export const BACKUP_WARN_DAYS = 30;
export const backupAgeDays = (iso: string | null, now = Date.now()): number | null => (iso ? Math.floor((now - new Date(iso).getTime()) / 86_400_000) : null);
