import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EMPTY_DRAFT, audienceLabel, broadcastToDraft, draftFields, parseAudienceCount, parseBroadcasts,
} from "@/hooks/admin/usePushCentre";

/**
 * CONTRACT — the admin page and 20261116_1500 must name the same functions,
 * arguments and columns. A renamed column would not fail a build: the page
 * would show 0 / "—" and look fine.
 */
// 1500 built it; 7500 (reminder, new audiences, automatic messages) replaces some functions — the LAST definition counts.
// 7840 (sticky) re-creates the list with sticky_hours; its save change is a splice (the save's last CREATE stays 7500's).
// 7850 (colours) re-creates the list again with title_color, body_color; its save change is a splice too.
const SQL = ["20261116_1500_push_centre.sql", "20261202_7500_push_reminder_audiences_auto.sql", "20261205_7840_push_sticky.sql", "20261206_7850_push_colour_bell.sql"]
  .map((f) => readFileSync(join(process.cwd(), "supabase/migrations", f), "utf8")).join("\n");
const HOOK = readFileSync(join(process.cwd(), "src/hooks/admin/usePushCentre.ts"), "utf8");
const EDGE = readFileSync(join(process.cwd(), "supabase/functions/send-broadcast-push/index.ts"), "utf8");

/** Where the newest `CREATE [OR REPLACE] FUNCTION public.<name>(` starts. */
function lastDef(name: string): number {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, "g");
  let at = -1;
  for (let m = re.exec(SQL); m; m = re.exec(SQL)) at = m.index;
  return at;
}

/** Argument names of the newest definition. */
function sqlArgs(name: string): string[] {
  const at = lastDef(name);
  const m = at < 0 ? null : /\(([^)]*)\)/.exec(SQL.slice(at));
  if (!m) throw new Error(`${name} is not created by 1500 / 7500`);
  return m[1].split(",").map((a) => a.trim().split(/\s+/)[0]).filter(Boolean);
}

/** Column names of that function's RETURNS TABLE (...). */
function sqlColumns(name: string): string[] {
  const at = lastDef(name);
  const m = /RETURNS TABLE \(([\s\S]*?)\)\s*(?:LANGUAGE|SET search_path)/.exec(SQL.slice(at));
  if (at < 0 || !m) throw new Error(`${name} has no RETURNS TABLE`);
  return m[1].split(",").map((c) => c.trim().split(/\s+/)[0]).filter(Boolean);
}

/** Every `.rpc("name" …, { _a: …, _b: … }` call in a source file → name → argument names. */
function rpcCalls(src: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const re = /\.rpc\("([a-z_]+)"(?: as never)?,\s*\{([^}]*)\}/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    out.set(m[1], [...m[2].matchAll(/(_[a-z_]+)\s*:/g)].map((x) => x[1]));
  }
  return out;
}

describe("page ↔ SQL (20261116_1500)", () => {
  it("every function the page calls exists with exactly those argument names", () => {
    const calls = rpcCalls(HOOK);
    expect([...calls.keys()].sort()).toEqual([
      "admin_push_audience", "admin_push_automation_run_now", "admin_push_automation_save",
      "admin_push_broadcast_cancel", "admin_push_broadcast_delete",
      "admin_push_broadcast_save", "admin_push_broadcast_schedule", "admin_push_broadcasts",
    ]);
    for (const [name, args] of calls) expect(sqlArgs(name), name).toEqual(args);
  });

  it("every function the sender calls exists with those argument names", () => {
    const calls = rpcCalls(EDGE);
    expect([...calls.keys()].sort()).toEqual(["push_broadcast_claim", "push_broadcast_finish", "push_broadcast_targets"]);
    for (const [name, args] of calls) expect(sqlArgs(name), name).toEqual(args);
  });

  it("the audience count reads every column the SQL returns, and nothing else", () => {
    const cols = sqlColumns("admin_push_audience");
    const row = Object.fromEntries(cols.map((c, i) => [c, c === "scheduling_on" ? true : i + 1]));
    const parsed = parseAudienceCount([row]);
    expect(Object.keys(parsed ?? {}).sort()).toEqual([...cols].sort());
    for (const c of cols) expect((parsed as unknown as Record<string, unknown>)[c], c).toBe(row[c]);
  });

  it("the lists read every column the SQL returns", () => {
    const cols = sqlColumns("admin_push_broadcasts").filter((c) => c !== "total_count");
    const row: Record<string, unknown> = Object.fromEntries(cols.map((c) => [c, `v-${c}`]));
    Object.assign(row, {
      id: 7, kind: "message", status: "sent", stuck: true, images: ["https://x/1.webp"], actions: [{ label: "Go", link: "/feed" }],
      audience: { kind: "all" }, audience_members: 9, reached_members: 8, devices: 7, delivered: 6, failed: 1, removed: 1,
      opened: 3, fail_reasons: { "404 UNREGISTERED": 1 }, total_count: 41,
      reminder: { after_hours: 24, title: "R", body: "" }, reminder_of: 4, auto_key: "closing", sticky_hours: 24, title_color: "#22c55e", body_color: null,
    });
    const { items, total } = parseBroadcasts([row]);
    expect(total).toBe(41);
    expect(Object.keys(items[0]).sort()).toEqual([...cols].sort());
    for (const c of cols) expect(items[0][c as keyof (typeof items)[0]], c).toEqual(row[c]);
  });

  it("a draft sends exactly the fields admin_push_broadcast_save reads", () => {
    const read = [...new Set([...SQL.slice(lastDef("admin_push_broadcast_save")).split("$fn$;")[0]
      .matchAll(/_fields->>?'([a-z_]+)'/g)].map((m) => m[1]))].sort();
    expect(Object.keys(draftFields(EMPTY_DRAFT)).sort()).toEqual(read);
  });

  it("the audience kinds the page offers are the ones push_audience_check accepts", () => {
    const from = lastDef("push_audience_check");
    const body = SQL.slice(from, SQL.indexOf("$fn$;", from));
    const kinds = [...body.matchAll(/k = '([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(kinds).toEqual(["active", "all", "badge", "entered", "inactive", "members", "new", "not_entered", "not_opened", "place", "role"]);
    // every kind the server accepts is also resolved by push_audience_members (else it matches nobody)
    const mfrom = lastDef("push_audience_members");
    const members = SQL.slice(mfrom, SQL.indexOf("$fn$;", mfrom));
    for (const k of kinds) expect(members, k).toContain(`WHEN '${k}'`);
    // the page offers every kind except the reminders' own
    const page = readFileSync(join(process.cwd(), "src/components/admin/push/PushComposer.tsx"), "utf8");
    for (const k of kinds.filter((x) => x !== "not_opened")) expect(page, k).toMatch(new RegExp(`kind: "${k}"`));
    expect(audienceLabel({ kind: "all" })).toBe("Everyone");
    expect(audienceLabel({ kind: "inactive", days: 60 })).toBe("Not seen for 60+ days");
    expect(audienceLabel({ kind: "place", country: "India", city: "Kolkata" })).toBe("Kolkata, India");
    expect(audienceLabel({ kind: "active", days: 7 })).toBe("Active in the last 7 days");
    expect(audienceLabel({ kind: "members", ids: ["a"] })).toBe("1 chosen member");
  });
});

describe("parsers never invent numbers", () => {
  it("empty or broken answers become empty lists / null, not zeros that look real", () => {
    expect(parseAudienceCount([])).toBeNull();
    expect(parseAudienceCount(null)).toBeNull();
    expect(parseBroadcasts(null)).toEqual({ items: [], total: 0 });
  });

  it("a history row copied as a new message keeps the content and drops the id", () => {
    const { items } = parseBroadcasts([{ id: 5, kind: "message", status: "sent", title: "T", body: "B", link: "/feed", images: [], actions: [], audience: { kind: "active", days: 30 } }]);
    const d = broadcastToDraft(items[0], true);
    expect(d).toMatchObject({ id: null, kind: "message", title: "T", body: "B", link: "/feed", audience: { kind: "active", days: 30 } });
  });
});
