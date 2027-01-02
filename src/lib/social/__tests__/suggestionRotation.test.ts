/**
 * People You May Know — new names on every refresh (Owner 11 Dec 2026:
 * "on each refresh new names will come that not in … web both").
 *
 * Pins the device side: what is remembered, how much, and that both surfaces
 * and every refresh path go through the one shared place.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "@/test-utils/sourceText";
import {
  SUGGESTION_SKIP_CAP,
  newSuggestionSeed,
  recentlyShownSuggestions,
  rememberShownSuggestions,
  suggestionAsk,
} from "@/lib/social/suggestionRotation";

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
const code = (p: string) => stripComments(readFileSync(join(process.cwd(), p), "utf8"));

describe("what a refresh remembers", () => {
  beforeEach(() => localStorage.clear());

  it("remembers the people shown, newest refresh first", () => {
    rememberShownSuggestions("me", "s1", ids("a", 5));
    rememberShownSuggestions("me", "s2", ids("b", 5));
    const skip = recentlyShownSuggestions("me");
    expect(skip.slice(0, 5)).toEqual(ids("b", 5));
    expect(skip).toHaveLength(10);
  });

  it("the same list seen twice is one refresh, not two", () => {
    rememberShownSuggestions("me", "s1", ids("a", 5));
    rememberShownSuggestions("me", "s1", ids("a", 7)); // app row scrolled / re-rendered
    expect(recentlyShownSuggestions("me")).toEqual(ids("a", 7));
  });

  it("keeps at most the cap, dropping the oldest refreshes first", () => {
    for (let r = 0; r < 6; r++) rememberShownSuggestions("me", `s${r}`, ids(`r${r}`, 12));
    const skip = recentlyShownSuggestions("me");
    expect(skip).toHaveLength(SUGGESTION_SKIP_CAP);
    expect(skip).toContain("r5-0");
    expect(skip).not.toContain("r0-0"); // the best matches come back after the window
  });

  it("is kept per member", () => {
    rememberShownSuggestions("me", "s1", ids("a", 3));
    expect(recentlyShownSuggestions("someone-else")).toEqual([]);
  });

  it("every ask carries a NEW seed and the people just shown", () => {
    rememberShownSuggestions("me", "s1", ids("a", 2));
    const one = suggestionAsk("me")!;
    const two = suggestionAsk("me")!;
    expect(one.suggestion_seed).not.toEqual(two.suggestion_seed);
    expect(one.suggestion_skip).toEqual(ids("a", 2));
    expect(suggestionAsk(undefined)).toBeNull();
    expect(newSuggestionSeed().length).toBeLessThanOrEqual(64); // the server reads 64
  });

  it("survives a broken stored value", () => {
    localStorage.setItem("pymk-shown:v1:me", "{not json");
    expect(recentlyShownSuggestions("me")).toEqual([]);
    rememberShownSuggestions("me", "s1", ["x"]);
    expect(recentlyShownSuggestions("me")).toEqual(["x"]);
  });
});

describe("web AND app, every refresh path, one place", () => {
  it("every dashboard-init load sends the refresh ask", () => {
    expect(code("src/lib/dashboardInit.ts")).toMatch(/invoke\("dashboard-init", \{ body: ask \?\? \{\} \}\)/);
  });

  it("the web sidebar and the app row read the shared list and record what they showed", () => {
    for (const f of ["src/components/FeedRightSidebar.tsx", "src/components/feed/FeedFriendSuggestions.tsx"]) {
      const body = code(f);
      expect(body, f).toContain("usePeopleSuggestions(sidebarData)");
      expect(body, f).toContain("useRememberShownSuggestions(");
      expect(body, f).not.toMatch(/sidebarData\?\.suggestions/);
    }
  });

  it("the app row records only in the app (on web it renders nothing)", () => {
    expect(code("src/components/feed/FeedFriendSuggestions.tsx"))
      .toMatch(/useRememberShownSuggestions\(suggestionSeed, isNativeCapacitorApp\(\) \?/);
  });

  it("pull-to-refresh (and the new-posts pill) deal new people", () => {
    const feed = code("src/pages/Feed.tsx");
    const at = feed.indexOf("const refetch = useCallback(");
    expect(at).toBeGreaterThan(-1);
    expect(feed.slice(at, at + 400)).toContain("refreshPeopleSuggestions(queryClient, user?.id)");
  });

  it("the server deals per refresh and leaves the list out of its 60 s cache", () => {
    const fn = code("supabase/functions/dashboard-init/index.ts");
    expect(fn).toMatch(/_seed: ask\.seed,\s*_skip: ask\.skip/);
    expect(fn).toContain("suggestions_only === true");
    // a cache HIT with a seed re-deals the list
    expect(fn).toMatch(/if \(cached\) \{[\s\S]{0,200}suggestionAsk\.seed[\s\S]{0,120}pickSuggestions/);
  });
});
