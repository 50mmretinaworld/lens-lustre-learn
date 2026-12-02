import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as site from "@/lib/notifications/broadcastTap";
import * as sender from "../../supabase/functions/_shared/broadcastMessage";
import type { BroadcastContent } from "../../supabase/functions/_shared/broadcastMessage";

/**
 * {name} in an admin push (Owner 2 Dec 2026 "go name — title box and body both"):
 * every member's phone shows THEIR OWN first name; the admin preview uses the same rule.
 */
const HOSTS = ["cdn.example.test"];
const b: BroadcastContent = {
  id: 9, title: "{name}, Monsoon Moods closes tonight", body: "Hi {Name} — last chance, { NAME }!",
  image_url: null, images: null, link: "/competitions", countdown_until: null, actions: null,
};

describe("fillName / firstNameOf", () => {
  it("fills every spelling of {name}", () => {
    expect(sender.fillName("Hi {name}, {Name} and { NAME }", "Rahul")).toBe("Hi Rahul, Rahul and Rahul");
  });
  it("no name → 'there' ('There' at the start)", () => {
    expect(sender.fillName("Hi {name}", null)).toBe("Hi there");
    expect(sender.fillName("{name}, your entry is in", "  ")).toBe("There, your entry is in");
  });
  it("leaves text without {name} alone", () => {
    expect(sender.fillName("Closes tonight {date}", "Rahul")).toBe("Closes tonight {date}");
    expect(sender.hasNameToken("Closes tonight")).toBe(false);
    expect(sender.hasNameToken("Hi { name }")).toBe(true);
  });
  it("first name only, titles skipped, safe and short", () => {
    expect(sender.firstNameOf("Neil Basu")).toBe("Neil");
    expect(sender.firstNameOf("Dr. Neil Basu")).toBe("Neil");
    expect(sender.firstNameOf("Dr")).toBe("Dr");
    expect(sender.firstNameOf("  ")).toBeNull();
    expect(sender.firstNameOf(null)).toBeNull();
    expect(sender.firstNameOf("A\u0007b {name}")).toBe("A");
    expect(sender.firstNameOf("x".repeat(50))).toHaveLength(30);
  });
});

describe("the sender puts each member's own name in title AND message", () => {
  it("plain (every app build)", () => {
    const m = sender.buildBroadcastMessage(b, { token: "t", caps: [] }, { imageHosts: HOSTS, name: "Rahul" }) as {
      notification: { title: string; body: string };
    };
    expect(m.notification.title).toBe("Rahul, Monsoon Moods closes tonight");
    expect(m.notification.body).toBe("Hi Rahul — last chance, Rahul!");
  });
  it("rich (new app builds)", () => {
    const m = sender.buildBroadcastMessage(b, { token: "t", caps: ["rich"] }, { imageHosts: HOSTS, name: "Priya" }) as {
      data: Record<string, string>;
    };
    expect(m.data.title).toBe("Priya, Monsoon Moods closes tonight");
    expect(m.data.body).toBe("Hi Priya — last chance, Priya!");
  });
  it("test send keeps the 'Test · ' mark; no name → there", () => {
    const m = sender.buildBroadcastMessage(b, { token: "t", caps: [] }, { imageHosts: HOSTS, test: true }) as {
      notification: { title: string; body: string };
    };
    expect(m.notification.title).toBe("Test · There, Monsoon Moods closes tonight");
    expect(m.notification.body).toBe("Hi there — last chance, there!");
  });
  it("send-broadcast-push passes each member's name on every path (send, test, old one-box page)", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../supabase/functions/send-broadcast-push/index.ts"), "utf8");
    expect(src).toMatch(/deliveryId: t\.delivery_id, origin, name: names\.get\(owner\.get\(t\.token\)/);
    expect(src).toMatch(/test: true, origin, name: myName/);
    expect(src).toMatch(/title: fillName\(String\(title\), names\.get/);
    expect(src).toMatch(/body: body \? fillName\(String\(body\), names\.get/);
  });
});

describe("one rule — the admin preview copy == the sender copy", () => {
  const samples = ["Hi {name}", "{name}!", "{ Name } x {NAME}", "none", "", "{name}{name}"];
  const names = ["Rahul", null, "", "Dr. Neil Basu", "  Ana  Maria "];
  it.each(samples)("fillName agrees for %j", (t) => {
    for (const n of names) expect(site.fillName(t, n)).toBe(sender.fillName(t, n));
  });
  it.each(names)("firstNameOf agrees for %j", (n) => {
    expect(site.firstNameOf(n)).toBe(sender.firstNameOf(n));
  });
  it("the two source blocks are word-for-word the same", () => {
    const block = (f: string) => {
      const s = fs.readFileSync(path.resolve(__dirname, f), "utf8");
      return s.slice(s.indexOf("/* ── {name}:"));
    };
    expect(block("../lib/notifications/broadcastTap.ts")).toBe(block("../../supabase/functions/_shared/broadcastMessage.ts"));
  });
});
