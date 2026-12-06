/**
 * PUSH CENTRE (PN3) — the admin page's one data layer.
 *
 * Every read and write goes through the 20261116_1500 RPCs (admin-gated in
 * SQL) and the send-broadcast-push edge function. Nothing here decides who
 * receives a push: the audience is resolved on the server, the same way for
 * the count the admin sees and for the send itself.
 *
 * Contract pinned against the SQL file by
 * src/hooks/admin/__tests__/usePushCentre.test.ts.
 */
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { queryKeys } from "@/lib/queryKeys";
import { pushColour } from "@/lib/notifications/pushColour";

export type PushAudience =
  | { kind: "all" }
  | { kind: "active"; days: 7 | 30 }
  | { kind: "role"; role: string }
  | { kind: "badge"; badge: string }
  | { kind: "members"; ids: string[] }
  // 20261202_7500 (Owner "go 1 3 4")
  | { kind: "new"; days: 7 | 30 }
  | { kind: "inactive"; days: 30 | 60 | 90 }
  | { kind: "entered"; competition: string }
  | { kind: "not_entered"; competition: string }
  | { kind: "place"; country: string; city?: string }
  /** reminders only — the page never offers it */
  | { kind: "not_opened"; broadcast: number };

export interface PushAction { label: string; link: string }

/** 7500: a second push, later, only to members who did not open the first. */
export interface PushReminder { after_hours: 6 | 12 | 24 | 48; title: string; body: string }
export const REMINDER_HOURS = [6, 12, 24, 48] as const;

export interface PushDraft {
  id: number | null;
  kind: "message" | "template";
  name: string;
  title: string;
  body: string;
  image_url: string;
  images: string[];
  link: string;
  /** ISO time or "" */
  countdown_until: string;
  actions: PushAction[];
  audience: PushAudience;
  reminder: PushReminder | null;
  /** 7840 · 0 = normal push; 1–168 = sticky on Android, leaves after this many hours */
  sticky_hours: number;
  /** 7850 · headline / message colour, "#rrggbb" or "" (normal colour) */
  title_color: string;
  body_color: string;
}

export const EMPTY_DRAFT: PushDraft = {
  id: null, kind: "message", name: "", title: "", body: "", image_url: "", images: [], link: "",
  countdown_until: "", actions: [], audience: { kind: "all" }, reminder: null, sticky_hours: 0, title_color: "", body_color: "",
};

/** Sticky choices in the composer (hours); the server allows 1–168. */
export const STICKY_HOURS = [6, 24, 72, 168] as const;

export interface PushAudienceCount {
  matched: number;
  held: number;
  eligible: number;
  reachable_members: number;
  devices: number;
  rich_devices: number;
  said_no: number;
  app_recent_no_phone: number;
  app_old_no_phone: number;
  website_only: number;
  scheduling_on: boolean;
}

export type PushView = "history" | "scheduled" | "drafts" | "templates";
export type PushStatus = "draft" | "scheduled" | "sending" | "sent" | "failed" | "cancelled";

export interface PushBroadcast {
  id: number;
  kind: "message" | "template";
  status: PushStatus;
  stuck: boolean;
  name: string | null;
  title: string;
  body: string;
  image_url: string | null;
  images: string[];
  link: string | null;
  countdown_until: string | null;
  actions: PushAction[];
  audience: PushAudience;
  scheduled_at: string | null;
  updated_at: string;
  started_at: string | null;
  created_by_name: string | null;
  sent_by_name: string | null;
  audience_members: number | null;
  reached_members: number | null;
  devices: number | null;
  delivered: number;
  failed: number;
  removed: number;
  opened: number;
  fail_reasons: Record<string, number>;
  reminder: PushReminder | null;
  /** 7840 · null = normal push; hours a sticky push stays */
  sticky_hours: number | null;
  /** 7850 · "#rrggbb" or null */
  title_color: string | null;
  body_color: string | null;
  /** the message this one reminds about */
  reminder_of: number | null;
  /** which automatic message created it */
  auto_key: AutoKey | null;
}

export type AutoKey = "welcome_1" | "welcome_3" | "closing";

/** Thrown when the 1500 functions are not on this database yet — the page shows the old box. */
export class PushRpcMissing extends Error {}

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));

function missing(err: { code?: string; message?: string } | null): boolean {
  return !!err && (err.code === "PGRST202" || err.code === "42883");
}

export function parseAudienceCount(rows: unknown): PushAudienceCount | null {
  const r = (Array.isArray(rows) ? rows[0] : rows) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    matched: num(r.matched), held: num(r.held), eligible: num(r.eligible),
    reachable_members: num(r.reachable_members), devices: num(r.devices), rich_devices: num(r.rich_devices),
    said_no: num(r.said_no), app_recent_no_phone: num(r.app_recent_no_phone),
    app_old_no_phone: num(r.app_old_no_phone), website_only: num(r.website_only),
    scheduling_on: r.scheduling_on === true,
  };
}

export function parseBroadcasts(rows: unknown): { items: PushBroadcast[]; total: number } {
  const list = (Array.isArray(rows) ? rows : []) as Record<string, unknown>[];
  return {
    total: list.length ? num(list[0].total_count) : 0,
    items: list.map((r) => ({
      id: num(r.id),
      kind: r.kind === "template" ? "template" : "message",
      status: (r.status as PushStatus) ?? "draft",
      stuck: r.stuck === true,
      name: (r.name as string) ?? null,
      title: String(r.title ?? ""),
      body: String(r.body ?? ""),
      image_url: (r.image_url as string) ?? null,
      images: Array.isArray(r.images) ? (r.images as string[]) : [],
      link: (r.link as string) ?? null,
      countdown_until: (r.countdown_until as string) ?? null,
      actions: Array.isArray(r.actions) ? (r.actions as PushAction[]) : [],
      audience: (r.audience as PushAudience) ?? { kind: "all" },
      scheduled_at: (r.scheduled_at as string) ?? null,
      updated_at: String(r.updated_at ?? ""),
      started_at: (r.started_at as string) ?? null,
      created_by_name: (r.created_by_name as string) ?? null,
      sent_by_name: (r.sent_by_name as string) ?? null,
      audience_members: numOrNull(r.audience_members),
      reached_members: numOrNull(r.reached_members),
      devices: numOrNull(r.devices),
      delivered: num(r.delivered), failed: num(r.failed), removed: num(r.removed), opened: num(r.opened),
      fail_reasons: (r.fail_reasons && typeof r.fail_reasons === "object" ? r.fail_reasons : {}) as Record<string, number>,
      reminder: parseReminder(r.reminder),
      sticky_hours: numOrNull(r.sticky_hours),
      title_color: pushColour(r.title_color),
      body_color: pushColour(r.body_color),
      reminder_of: numOrNull(r.reminder_of),
      auto_key: r.auto_key === "welcome_1" || r.auto_key === "welcome_3" || r.auto_key === "closing" ? r.auto_key : null,
    })),
  };
}

export function parseReminder(v: unknown): PushReminder | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const h = num(r.after_hours);
  if (!(REMINDER_HOURS as readonly number[]).includes(h)) return null;
  return { after_hours: h as PushReminder["after_hours"], title: String(r.title ?? ""), body: String(r.body ?? "") };
}

/** Draft → the `_fields` object admin_push_broadcast_save takes. */
export function draftFields(d: PushDraft): Record<string, unknown> {
  return {
    kind: d.kind,
    name: d.name.trim(),
    title: d.title.trim(),
    body: d.body,
    image_url: d.image_url.trim(),
    images: d.images,
    link: d.link.trim(),
    countdown_until: d.countdown_until,
    actions: d.actions.filter((a) => a.label.trim() && a.link.trim()),
    audience: d.audience,
    reminder: d.reminder && d.reminder.title.trim()
      ? { after_hours: d.reminder.after_hours, title: d.reminder.title.trim(), body: d.reminder.body }
      : null,
    // only sent when ticked: a database without SQL 7840 ignores an absent key
    ...(d.sticky_hours > 0 ? { sticky_hours: d.sticky_hours } : {}),
    // 7850: only sent when picked — a database without SQL 7850 ignores an absent key
    ...(pushColour(d.title_color) ? { title_color: pushColour(d.title_color) } : {}),
    ...(pushColour(d.body_color) ? { body_color: pushColour(d.body_color) } : {}),
  };
}

export function broadcastToDraft(b: PushBroadcast, asNew = false): PushDraft {
  return {
    id: asNew ? null : b.id,
    kind: asNew ? "message" : b.kind,
    name: asNew ? "" : b.name ?? "",
    title: b.title, body: b.body, image_url: b.image_url ?? "", images: b.images, link: b.link ?? "",
    countdown_until: b.countdown_until ?? "", actions: b.actions,
    // a reminder's own "not_opened" audience is the server's; a copy goes to everyone until the admin picks
    audience: b.audience.kind === "not_opened" ? { kind: "all" } : b.audience,
    reminder: b.reminder_of ? null : b.reminder,
    sticky_hours: b.sticky_hours ?? 0,
    title_color: b.title_color ?? "", body_color: b.body_color ?? "",
  };
}

export function usePushAudience(audience: PushAudience, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.adminPush(), "audience", audience],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_push_audience" as never, { _audience: audience } as never);
      if (missing(error)) throw new PushRpcMissing("admin_push_audience missing");
      if (error) throw error;
      return parseAudienceCount(data);
    },
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: (n, e) => !(e instanceof PushRpcMissing) && n < 2,
  });
}

export function usePushBroadcasts(view: PushView, page = 0, pageSize = 25) {
  return useQuery({
    queryKey: [...queryKeys.adminPush(), "list", view, page, pageSize],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_push_broadcasts" as never,
        { _view: view, _limit: pageSize, _offset: page * pageSize } as never);
      if (missing(error)) throw new PushRpcMissing("admin_push_broadcasts missing");
      if (error) throw error;
      return parseBroadcasts(data);
    },
    placeholderData: keepPreviousData,
    // P10: polls ONLY while a listed message is sending or scheduled, so its
    // delivered / failed numbers fill in by themselves on an admin-only page;
    // stops as soon as nothing is in flight. 30 s is the P10 floor.
    refetchInterval: (q) => (q.state.data?.items.some((b) => b.status === "sending" || b.status === "scheduled") ? 30_000 : false),
    retry: (n, e) => !(e instanceof PushRpcMissing) && n < 2,
  });
}

export interface SendResult {
  success?: boolean;
  test?: boolean;
  skipped?: string;
  sent?: number;
  failed?: number;
  removed?: number;
  devices?: number;
  members?: number;
  note?: string;
  error?: string;
  /** A short code when a send stopped part-way (NOT_CONFIGURED, GOOGLE_SIGN_IN, DATABASE, SEND_STOPPED). */
  stopped?: string;
  /** The picture is not stored on this site, so it was not put in the push. */
  picture_left_out?: boolean;
  errors?: string[];
}

/** Every write. Each returns { error } (a plain sentence) and refreshes the lists. */
export function usePushWrites() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.adminPush() });
  const say = (e: { message?: string } | null | undefined) => (e ? e.message || "Please try again" : null);

  const save = async (d: PushDraft): Promise<{ id: number | null; error: string | null }> => {
    const { data, error } = await supabase.rpc("admin_push_broadcast_save" as never,
      { _id: d.id, _fields: draftFields(d) } as never);
    void refresh();
    return { id: error ? null : num(data), error: say(error) };
  };

  const invoke = async (body: Record<string, unknown>): Promise<SendResult> => {
    const { data, error } = await supabase.functions.invoke("send-broadcast-push", { body });
    if (error) return { error: error.message || "Send failed" };
    return (data ?? {}) as SendResult;
  };

  /** Saves first, so what is tested is exactly what is stored. */
  const test = async (d: PushDraft): Promise<{ id: number | null; result: SendResult }> => {
    const s = await save(d);
    if (s.error || s.id === null) return { id: null, result: { error: s.error ?? "Could not save" } };
    return { id: s.id, result: await invoke({ broadcast_id: s.id, test: true }) };
  };

  /** at = null → now. A "now" send is also handed straight to the sender, so it never waits for the engine. */
  const schedule = async (d: PushDraft, at: string | null): Promise<{ id: number | null; result: SendResult }> => {
    const s = await save({ ...d, kind: "message" });
    if (s.error || s.id === null) return { id: null, result: { error: s.error ?? "Could not save" } };
    const { error } = await supabase.rpc("admin_push_broadcast_schedule" as never, { _id: s.id, _at: at } as never);
    if (error) {
      void refresh();
      return { id: s.id, result: { error: say(error) ?? "Could not schedule" } };
    }
    const result: SendResult = at === null ? await invoke({ broadcast_id: s.id }) : { success: true };
    void refresh();
    return { id: s.id, result };
  };

  const cancel = async (id: number) => {
    const { error } = await supabase.rpc("admin_push_broadcast_cancel" as never, { _id: id } as never);
    void refresh();
    return say(error);
  };

  const remove = async (id: number) => {
    const { error } = await supabase.rpc("admin_push_broadcast_delete" as never, { _id: id } as never);
    void refresh();
    return say(error);
  };

  return { save, test, schedule, cancel, remove };
}

/** "Everyone" · "Active in the last 7 days" · "Role: Judge" · "12 chosen members". */
export function audienceLabel(a: PushAudience, labelFor?: (kind: "role" | "badge" | "competition", key: string) => string): string {
  switch (a.kind) {
    case "all": return "Everyone";
    case "active": return `Active in the last ${a.days} days`;
    case "role": return `Role: ${labelFor ? labelFor("role", a.role) : a.role}`;
    case "badge": return `Badge: ${labelFor ? labelFor("badge", a.badge) : a.badge}`;
    case "members": return `${a.ids.length} chosen member${a.ids.length === 1 ? "" : "s"}`;
    case "new": return `Joined in the last ${a.days} days`;
    case "inactive": return `Not seen for ${a.days}+ days`;
    case "entered": return `Entered ${labelFor ? labelFor("competition", a.competition) : "a competition"}`;
    case "not_entered": return `Did not enter ${labelFor ? labelFor("competition", a.competition) : "a competition"}`;
    case "place": return a.city ? `${a.city}, ${a.country}` : a.country;
    case "not_opened": return "Did not open the first message";
  }
}

// ── 7500 · places for the "A place" audience ────────────────────────────────
export interface PushPlace { country: string; city: string | null; members: number }

export function parsePlaces(rows: unknown): PushPlace[] {
  return (Array.isArray(rows) ? rows : []).flatMap((r) => {
    const o = r as Record<string, unknown>;
    return typeof o.country === "string" && o.country
      ? [{ country: o.country, city: typeof o.city === "string" && o.city ? o.city : null, members: num(o.members) }]
      : [];
  });
}

export function usePushPlaces(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.adminPush(), "places"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_push_places" as never);
      if (error) throw error;
      return parsePlaces(data);
    },
    enabled,
    staleTime: 10 * 60_000,
  });
}

/** Competitions for the "Entered / Did not enter" audience: newest first (the public list, no admin data). */
export interface PushCompetition { id: string; title: string; ends_at: string | null }
export function usePushCompetitions(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.adminPush(), "competitions"],
    queryFn: async (): Promise<PushCompetition[]> => {
      const { data, error } = await supabase.from("competitions").select("id, title, ends_at")
        .order("starts_at", { ascending: false }).limit(50);
      if (error) throw error;
      return ((data ?? []) as Array<{ id: string; title: string | null; ends_at: string | null }>)
        .map((c) => ({ id: c.id, title: c.title ?? "Untitled", ends_at: c.ends_at }));
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}

// ── 7500 · automatic messages ───────────────────────────────────────────────
export interface PushAutomation {
  key: AutoKey;
  enabled: boolean;
  title: string;
  body: string;
  link: string | null;
  image_url: string | null;
  updated_at: string;
  updated_by_name: string | null;
  last_run_at: string | null;
  last_note: string | null;
  next_run_at: string | null;
  /** members (welcome) / competitions (closing) it would go to now */
  waiting: number;
  sends_30d: number;
  reached_30d: number;
  opened_30d: number;
}

export function parseAutomations(rows: unknown): PushAutomation[] {
  return (Array.isArray(rows) ? rows : []).flatMap((r) => {
    const o = r as Record<string, unknown>;
    if (o.key !== "welcome_1" && o.key !== "welcome_3" && o.key !== "closing") return [];
    return [{
      key: o.key,
      enabled: o.enabled === true,
      title: String(o.title ?? ""),
      body: String(o.body ?? ""),
      link: (o.link as string) ?? null,
      image_url: (o.image_url as string) ?? null,
      updated_at: String(o.updated_at ?? ""),
      updated_by_name: (o.updated_by_name as string) ?? null,
      last_run_at: (o.last_run_at as string) ?? null,
      last_note: (o.last_note as string) ?? null,
      next_run_at: (o.next_run_at as string) ?? null,
      waiting: num(o.waiting),
      sends_30d: num(o.sends_30d),
      reached_30d: num(o.reached_30d),
      opened_30d: num(o.opened_30d),
    }];
  });
}

export function usePushAutomations() {
  return useQuery({
    queryKey: [...queryKeys.adminPush(), "automations"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_push_automations" as never);
      if (missing(error)) throw new PushRpcMissing("admin_push_automations missing");
      if (error) throw error;
      return parseAutomations(data);
    },
    staleTime: 30_000,
    retry: (n, e) => !(e instanceof PushRpcMissing) && n < 2,
  });
}

export interface AutomationFields { enabled: boolean; title: string; body: string; link: string; image_url: string }

/** Save · Run now · Send test (a throw-away draft with the same words, tested on the admin's phone, then deleted). */
export function usePushAutomationWrites() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.adminPush() });
  const say = (e: { message?: string } | null | undefined) => (e ? e.message || "Please try again" : null);

  const saveAuto = async (key: AutoKey, f: AutomationFields): Promise<string | null> => {
    const { error } = await supabase.rpc("admin_push_automation_save" as never, { _key: key, _fields: f } as never);
    void refresh();
    return say(error);
  };

  const runNow = async (key: AutoKey): Promise<{ note: string | null; error: string | null }> => {
    const { data, error } = await supabase.rpc("admin_push_automation_run_now" as never, { _key: key } as never);
    void refresh();
    return { note: typeof data === "string" ? data : null, error: say(error) };
  };

  const testAuto = async (f: AutomationFields, sampleCompetition: string): Promise<SendResult> => {
    const fill = (t: string) => t.replace(/\{\s*competition\s*\}/gi, sampleCompetition);
    const draft: PushDraft = { ...EMPTY_DRAFT, name: "Test · automatic message", title: fill(f.title), body: fill(f.body),
      link: f.link, image_url: f.image_url };
    const { data, error } = await supabase.rpc("admin_push_broadcast_save" as never,
      { _id: null, _fields: draftFields(draft) } as never);
    if (error) return { error: say(error) ?? "Could not save" };
    const id = num(data);
    const { data: sent, error: sErr } = await supabase.functions.invoke("send-broadcast-push", { body: { broadcast_id: id, test: true } });
    await supabase.rpc("admin_push_broadcast_delete" as never, { _id: id } as never);
    void refresh();
    return sErr ? { error: sErr.message || "Send failed" } : ((sent ?? {}) as SendResult);
  };

  return { saveAuto, runNow, testAuto };
}
