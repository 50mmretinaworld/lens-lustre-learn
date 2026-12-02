import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EMPTY_DRAFT, broadcastToDraft, draftFields, parseAutomations, parseBroadcasts, parsePlaces, parseReminder,
} from "@/hooks/admin/usePushCentre";
import { audienceReady } from "@/components/admin/push/PushComposer";

/** 20261202_7500 (Owner 2 Dec 2026 "go 1 3 4"): reminder, new audiences, automatic messages. */
const SQL = readFileSync(join(process.cwd(), "supabase/migrations/20261202_7500_push_reminder_audiences_auto.sql"), "utf8");

describe("1 · reminder", () => {
  it("a draft sends its reminder only with a title; hours outside 6/12/24/48 are dropped when read", () => {
    expect(draftFields({ ...EMPTY_DRAFT, reminder: { after_hours: 24, title: "  Hi  ", body: "b" } }).reminder)
      .toEqual({ after_hours: 24, title: "Hi", body: "b" });
    expect(draftFields({ ...EMPTY_DRAFT, reminder: { after_hours: 24, title: " ", body: "b" } }).reminder).toBeNull();
    expect(parseReminder({ after_hours: 5, title: "x" })).toBeNull();
    expect(parseReminder({ after_hours: "12", title: "x" })).toEqual({ after_hours: 12, title: "x", body: "" });
  });
  it("copying a reminder as a new message: no reminder of its own, audience back to everyone", () => {
    const { items } = parseBroadcasts([{ id: 9, kind: "message", status: "sent", title: "R", body: "", images: [], actions: [],
      audience: { kind: "not_opened", broadcast: 8 }, reminder_of: 8, reminder: null }]);
    expect(broadcastToDraft(items[0], true)).toMatchObject({ audience: { kind: "all" }, reminder: null });
  });
  it("the server books it only after a real send, only for members who did not tap AND have not opened the app since", () => {
    expect(SQL).toMatch(/WHEN \(OLD\.status = 'sending' AND NEW\.status = 'sent' AND NEW\.reminder IS NOT NULL AND NEW\.reminder_of IS NULL\)/);
    expect(SQL).toMatch(/d\.status = 'sent' AND d\.opened_at IS NULL\s+AND \(p\.last_active_at IS NULL OR p\.last_active_at < pb\.started_at\)/);
  });
});

describe("3 · audiences", () => {
  it("a competition / country must be picked before counting or sending", () => {
    expect(audienceReady({ kind: "not_entered", competition: "" })).toBe(false);
    expect(audienceReady({ kind: "not_entered", competition: "0b7f3c2e-1111-4222-8333-944455556666" })).toBe(true);
    expect(audienceReady({ kind: "place", country: " " })).toBe(false);
    expect(audienceReady({ kind: "place", country: "India" })).toBe(true);
    expect(audienceReady({ kind: "new", days: 7 })).toBe(true);
    expect(audienceReady({ kind: "not_opened", broadcast: 1 })).toBe(false);
  });
  it("places: rows without a country are dropped", () => {
    expect(parsePlaces([{ country: "India", city: "Kolkata", members: "4" }, { country: "", city: "x", members: 1 }, { country: "India", city: null, members: 2 }]))
      .toEqual([{ country: "India", city: "Kolkata", members: 4 }, { country: "India", city: null, members: 2 }]);
  });
});

describe("4 · automatic messages", () => {
  it("reads every column admin_push_automations returns", () => {
    const at = SQL.indexOf("CREATE FUNCTION public.admin_push_automations(");
    const cols = /RETURNS TABLE \(([\s\S]*?)\)\s*LANGUAGE/.exec(SQL.slice(at))![1].split(",").map((c) => c.trim().split(/\s+/)[0]);
    const row = Object.fromEntries(cols.map((c) => [c, c === "key" ? "closing" : c === "enabled" ? true : `v-${c}`]));
    Object.assign(row, { waiting: 2, sends_30d: 3, reached_30d: 40, opened_30d: 10 });
    const [a] = parseAutomations([row]);
    expect(Object.keys(a).sort()).toEqual([...cols].sort());
    expect(a).toMatchObject({ key: "closing", enabled: true, waiting: 2, reached_30d: 40, opened_30d: 10 });
    expect(parseAutomations([{ key: "other" }])).toEqual([]);
  });
  it("all three start Off; the daily job books tomorrow before it sends anything", () => {
    expect(SQL).toMatch(/INSERT INTO public\.push_automations \(key, title, body, link\) VALUES/);
    expect(SQL).not.toMatch(/INSERT INTO public\.push_automations[^;]*enabled/);
    const daily = SQL.slice(SQL.indexOf("CREATE FUNCTION public.push_auto_daily("));
    expect(daily.indexOf("job_enqueue('push.auto_daily'")).toBeLessThan(daily.indexOf("push_auto_run(k)"));
  });
  it("never twice: welcome per member, closing per competition", () => {
    expect(SQL).toMatch(/l\.auto_key = _key AND l\.ref = '' AND l\.member_id = p\.id/);
    expect(SQL).toMatch(/l\.auto_key = 'closing' AND l\.ref = c\.id::text/);
  });
});
