import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PUSH_CARD_BG, PUSH_COLOURS, hasPushColour, pushColour } from "@/lib/notifications/pushColour";
import { pushColour as senderPushColour, buildBroadcastMessage, type BroadcastContent } from "../../../../supabase/functions/_shared/broadcastMessage";
import { getNotifLink } from "@/lib/notificationLinks";
import { AdminPushTextView } from "@/components/notifications/AdminPushText";

/** 7850 · admin push colours + every admin push in the bell (Owner 6 Dec 2026). */

describe("one colour rule — client, sender and SQL agree", () => {
  const cases: Array<[unknown, string | null]> = [
    ["#22C55E", "#22c55e"], [" #facc15 ", "#facc15"], ["", null], [null, null], [undefined, null],
    ["green", null], ["#12345", null], ["#1234567", null], [7, null], ["javascript:x", null], ["#22c55e;color:red", null],
  ];
  it.each(cases)("%s → %s (client and sender)", (v, want) => {
    expect(pushColour(v)).toBe(want);
    expect(senderPushColour(v)).toBe(want);
  });

  it("the SQL rule uses the same pattern", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261206_7850_push_colour_bell.sql"), "utf8");
    expect(sql).toContain("'^#[0-9a-f]{6}$'");
  });

  it("every ready-made colour passes the rule; 'Normal' is the empty choice", () => {
    for (const c of PUSH_COLOURS) expect(c.value === "" ? true : pushColour(c.value) === c.value, c.label).toBe(true);
    expect(PUSH_COLOURS[0]).toEqual({ value: "", label: "Normal" });
    expect(hasPushColour(null, "")).toBe(false);
    expect(hasPushColour(null, "#facc15")).toBe(true);
  });
});

describe("sender: colours ride only on the app-drawn (rich) push", () => {
  const base: BroadcastContent = {
    id: 1, title: "Hi {name}", body: "Body", image_url: null, images: [], link: "/feed", countdown_until: null, actions: [],
    title_color: "#22C55E", body_color: "bad",
  };
  it("rich: data.title_color lower case, a bad colour left out", () => {
    const m = buildBroadcastMessage(base, { token: "t", caps: ["rich"] }, { imageHosts: [] }) as { data: Record<string, string> };
    expect(m.data.title_color).toBe("#22c55e");
    expect(m.data.body_color).toBeUndefined();
  });
  it("plain (older app / iPhone): no colour keys", () => {
    const m = buildBroadcastMessage(base, { token: "t" }, { imageHosts: [] }) as { data: Record<string, string> };
    expect(m.data.title_color).toBeUndefined();
  });
});

describe("bell: a tap opens the admin's address, only inside this site", () => {
  it.each([
    ["/competitions", "/competitions"],
    ["/competitions/spring?x=1", "/competitions/spring?x=1"],
    ["https://evil.example", "/notifications"],
    ["//evil.example", "/notifications"],
    [null, "/notifications"],
  ])("%s → %s", (link, want) => {
    expect(getNotifLink({ type: "admin_push", link: link as string | null })).toBe(want);
  });
});

describe("AdminPushText — the one way an admin push is written", () => {
  const html = (p: Parameters<typeof AdminPushTextView>[0]) => renderToStaticMarkup(createElement(AdminPushTextView, p));

  it("fills {name} with the reader's first name ('there' when unknown)", () => {
    expect(html({ title: "Hi {name}", message: "m", firstName: "Neil" })).toContain("Hi Neil");
    expect(html({ title: "Hi {name}", message: "m", firstName: null })).toContain("Hi there");
  });

  it("no colour: plain text in the page's own colours, no card", () => {
    const h = html({ title: "T", message: "M" });
    expect(h).toContain('data-admin-push="plain"');
    expect(h).not.toContain("background-color");
  });

  it("a colour: dark card in both themes, headline and message in their colours", () => {
    const h = html({ title: "T", message: "M", titleColor: "#22c55e", bodyColor: "#facc15" });
    expect(h).toContain('data-admin-push="coloured"');
    expect(h).toContain(`background-color:${PUSH_CARD_BG}`);
    expect(h).toContain("color:#22c55e");
    expect(h).toContain("color:#facc15");
  });

  it("a bad colour is never written into the page", () => {
    const h = html({ title: "T", message: "M", titleColor: "red;background:url(x)", bodyColor: null });
    expect(h).toContain('data-admin-push="plain"');
    expect(h).not.toContain("url(x)");
  });
});

describe("both bell lists return the colours (the centre list is the one live draws)", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261206_7850_push_colour_bell.sql"), "utf8");
  it("unread bell AND history list get title_color, body_color, link", () => {
    expect(sql).toMatch(/get_my_unread_notifications_grouped[\s\S]*total_unread integer, title_color text, body_color text, link text\)/);
    expect(sql).toMatch(/get_my_notifications_grouped[\s\S]*latest_at timestamp with time zone, title_color text, body_color text, link text\)/);
  });
  it("the centre row and the classic bell row both draw admin_push with AdminPushText", () => {
    for (const f of ["src/components/notifications/CentreNotificationRow.tsx", "src/components/NotificationBell.tsx"]) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      expect(src, f).toMatch(/type === "admin_push"[\s\S]{0,400}<AdminPushText/);
    }
  });
});
