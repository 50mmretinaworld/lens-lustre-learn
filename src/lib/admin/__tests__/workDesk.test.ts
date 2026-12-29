import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  adminAlertLink, ageText, ALERT_GROUPS, backupAgeDays, caseDecisions, caseReasons, caseTitle, decidedText, deskErrorText, groupCount, isLate, itemLabel, realWork, shopWork, tabCounts, tabOf, waitingWords, workSummary, type WorkItem,
} from "@/lib/admin/workDesk";
import { getNotifLink } from "@/lib/notificationLinks";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const item = (key: string, tab: string, n: number, h: number | null, warn = false): WorkItem => ({ key, tab, n, oldest: h === null ? null : ago(h), warn });
const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261227_8130_admin_work_desk.sql"), "utf8");
const panel = readFileSync(join(process.cwd(), "src/pages/AdminPanel.tsx"), "utf8");
const layout = readFileSync(join(process.cwd(), "src/components/admin/AdminLayout.tsx"), "utf8");

describe("numbers on the admin menus", () => {
  const work = [item("reports", "reports", 7, 26), item("sellers", "marketplace", 1, 2), item("shop_photos", "marketplace", 2, 3), item("alerts", "admin_notifications", 4, 1), item("backup", "database", 1, 24 * 290, true)];
  it("puts Marketplace work beside its own page, adds it up on the closed menu, and marks late work", () => {
    const c = tabCounts(work, NOW);
    expect([c.mp_people, c.mp_photos, c.marketplace]).toEqual([{ n: 1, late: false }, { n: 2, late: false }, undefined]);
    expect(groupCount(["marketplace", "mp_photos", "mp_people"], c)).toEqual({ n: 3, late: false });
    expect(c.reports).toEqual({ n: 7, late: true });
    expect(c.database).toEqual({ n: 1, late: true });
  });
  it("a closed group shows the sum, and never counts an alert next to the report it is about", () => {
    const c = tabCounts(work, NOW);
    expect(groupCount(["reports", "comments"], c)).toEqual({ n: 7, late: true });
    expect(groupCount(["health", "admin_notifications"], c)).toEqual({ n: 0, late: false });
    expect(realWork(work).reduce((s, i) => s + i.n, 0)).toBe(11);
  });
  it("Dashboard of the shop: its own lines of the same count, so the sum is the number on the closed menu (29 Dec 2026)", () => {
    const shop = [item("copied_photos", "marketplace", 6, 2), item("shop_reports", "marketplace", 2, 26), item("sellers", "marketplace", 1, 2)];
    expect(shopWork([...work.filter((i) => i.key === "reports"), ...shop]).map((i) => `${i.n} ${waitingWords(i)}`)).toEqual(["6 pictures that look the same", "2 reports from people", "1 photographer to check"]);
    expect(groupCount(["marketplace", "mp_people", "mp_copies", "mp_orders"], tabCounts(shop, NOW))).toEqual({ n: 9, late: true });
    expect(workSummary(shop).total).toBe(9);
    expect(tabOf(item("shop_asks", "marketplace", 1, 1))).toBe("mp_orders");
    const v8280 = readFileSync(join(process.cwd(), "supabase/migrations/20261229_8280_marketplace_dashboard.sql"), "utf8");
    for (const k of ["shop_reports", "shop_asks"]) { expect(v8280).toContain(`'${k}', 'marketplace'`); expect(itemLabel(item(k, "marketplace", 2, 1))).not.toBe(k); }
  });
  it("late: 24 hours for a report, 3 days for a seller, never for a referral", () => {
    expect(isLate(item("reports", "reports", 1, 23), NOW)).toBe(false);
    expect(isLate(item("reports", "reports", 1, 25), NOW)).toBe(true);
    expect(isLate(item("sellers", "marketplace", 1, 71), NOW)).toBe(false);
    expect(isLate(item("referrals", "referrals", 1, 9999), NOW)).toBe(false);
  });
  it("every kind of work the database counts has a name and a real admin menu", () => {
    const keys = [...sql.matchAll(/SELECT \d+(?: AS o)?, '([a-z_]+)'(?: AS k)?, '([a-z_]+)'/g)].map((m) => [m[1], m[2]]);
    expect(keys.length).toBe(16);
    for (const [key, tab] of keys) {
      if (key !== "alerts") expect(itemLabel(item(key, tab, 2, 1)), key).not.toBe(key);
      expect(panel, tab).toContain(`["${tab}", `);
    }
  });
  it("words for ages and the backup", () => {
    expect([ageText(ago(0), NOW), ageText(ago(0.5), NOW), ageText(ago(1), NOW), ageText(ago(26), NOW), ageText(ago(72), NOW)]).toEqual(["just now", "30 min", "1 hour", "26 hours", "3 days"]);
    expect(backupAgeDays(ago(24 * 290), NOW)).toBe(290);
    expect(backupAgeDays(null)).toBeNull();
  });
});

describe("report cases", () => {
  const member = { id: "m", name: "Sofia Dutta", handle: "sofia", avatar: null };
  it("says what was reported, by how many and why", () => {
    expect(caseTitle({ kind: "post", snap: { photo: "x" }, member })).toBe("Photo by Sofia Dutta");
    expect(caseTitle({ kind: "comment", snap: {}, member: null })).toBe("Comment by a deleted account");
    expect(caseReasons({ people: 3, reasons: [{ reason: "Spam", n: 2 }, { reason: "stolen_photos", n: 1 }] })).toBe("3 people: spam, stolen photos");
    const auto = { reason: "Flagged by the automatic check", n: 1 };
    expect(caseReasons({ people: 1, reasons: [auto] })).toBe("Flagged by the automatic check");
    expect(caseReasons({ people: 4, reasons: [{ reason: "Abusive", n: 3 }, auto] })).toBe("3 people and the automatic check: abusive");
    expect(decidedText({ decision: "remove", decision_reason: "copied", decided_by: "50mm" })).toBe("Removed: copied. By 50mm");
  });
  it("offers only decisions that are possible", () => {
    const base = { member, exists: true, snap: {} };
    expect(caseDecisions({ ...base, kind: "post" })).toEqual(["keep", "hide", "warn", "remove", "suspend"]);
    expect(caseDecisions({ ...base, kind: "comment" })).toEqual(["keep", "warn", "remove", "suspend"]);
    expect(caseDecisions({ ...base, kind: "member" })).toEqual(["keep", "warn", "suspend"]);
    expect(caseDecisions({ ...base, kind: "post", exists: false, member: null })).toEqual(["keep"]);
    expect(caseDecisions({ ...base, kind: "chat" })).toEqual([]);
  });
  it("shows a coded refusal in plain words", () => {
    expect(deskErrorText("DESK-006: give a reason")).toMatch(/write a reason/);
    expect(deskErrorText("network down")).toBe("network down");
  });
});

describe("where an alert leads", () => {
  it("a report alert opens that report, in the bell and from the phone", () => {
    expect(adminAlertLink("post_report", "abc")).toBe("/admin/reports?case=abc");
    expect(getNotifLink({ type: "admin_alert", reference_id: "abc" })).toBe("/admin/reports?case=abc");
    expect(getNotifLink({ type: "admin_alert", reference_id: "" })).toBe("/admin");
    expect(getNotifLink({ type: "admin_warning" })).toBe("/notifications");
  });
  it("every alert the database writes leads somewhere better than the front page", () => {
    const types = [...sql.matchAll(/admin_alert\('([a-z_]+)'/g)].map((m) => m[1]);
    expect(types.length).toBeGreaterThanOrEqual(5);
    for (const t of [...types, "comment_report", "chat_report", "shop_report", "member_report"]) expect(adminAlertLink(t), t).not.toBe("/admin");
  });
  it("the phone choices are the groups the database knows", () => {
    const known = /groups <@ ARRAY\[([^\]]+)\]/.exec(sql)![1].match(/[a-z]+/g)!.sort();
    expect(ALERT_GROUPS.map((g) => g.key).sort()).toEqual(known);
  });
});

describe("the admin frame", () => {
  it("does not scroll the page title away (it hid every admin title under the site bar)", () => {
    expect(layout).not.toContain("scrollIntoView");
  });
  it("is one layout for the front page and the sections (two left the phone menu on screen after the first press)", () => {
    expect(panel.match(/<AdminLayout /g)).toHaveLength(1);
    expect(layout).toContain('useState(currentRoute === "")');
  });
  it("'Mark all read' never closes an admin alert nobody opened", () => {
    const bell = readFileSync(join(process.cwd(), "src/components/NotificationBell.tsx"), "utf8");
    expect(bell).toContain('action: "mark_all_read", includeAdmin: false');
    expect(bell).toContain("<AdminAlertList");
  });
});
