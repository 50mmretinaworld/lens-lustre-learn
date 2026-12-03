/**
 * Tests for the /notifications screen.
 *
 * The one that matters most is the Follow back guard. PROJECT_MASTER_RECORD §0:
 * "absence of information must disable the action, never enable it." The Add
 * friend regression on 2026-07-31 happened precisely because unknown friendship
 * state was treated as "no friendship" and the button rendered anyway. The same
 * mistake here would show Follow back for someone the user already follows.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { NotificationGroup } from "@/lib/notificationText";

const mockHistory = vi.fn();
const mockFollowingSet = vi.fn();

vi.mock("@/hooks/notifications/useNotificationHistory", () => ({
  useNotificationHistory: () => mockHistory(),
  useFollowingSet: () => mockFollowingSet(),
  markGroupRead: vi.fn(),
  PAGE_SIZE: 25,
}));

vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/social/useFriendshipMutations", () => ({
  useToggleFollow: () => ({ mutateAsync: vi.fn(), isPending: false }), useAcceptFriendRequest: () => ({ mutateAsync: vi.fn(), isPending: false }), useRemoveFriendship: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
// Today's rows: the notification centre switch (notif_centre_ui) is OFF.
vi.mock("@/lib/notifications/centreUi", () => ({ useCentreUi: () => false }));
vi.mock("@/i18n/I18nContext", () => ({
  useT: () => (_key: string, fallback?: string) => fallback ?? _key,
}));

import Notifications from "@/pages/Notifications";

const group = (over: Partial<NotificationGroup> = {}): NotificationGroup => ({
  group_key: "g1",
  type: "post_reaction",
  notification_ids: ["n1"],
  actor_ids: ["actor-1"],
  actor_names: ["Anindita"],
  actor_usernames: ["aninditahidayat"],
  actor_avatars: [""],
  actor_count: 1,
  event_count: 1,
  unread_count: 1,
  reference_id: null,
  thumbnail_url: null,
  title: "t",
  message: "m",
  latest_at: new Date().toISOString(),
  ...over,
});

const withGroups = (groups: NotificationGroup[]) => {
  mockHistory.mockReturnValue({
    data: { pages: [groups] },
    isLoading: false,
    isError: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  });
};

const renderPage = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Notifications />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe("/notifications", () => {
  it("shows no app headline while the notification centre switch is off", () => {
    withGroups([group({ type: "entry_shortlisted", actor_ids: [], actor_names: [], actor_usernames: [], actor_avatars: [],
      actor_count: 0, message: 'Your entry in "Golden Hour" has been shortlisted.' })]);
    renderPage();
    expect(screen.queryByText("Entry shortlisted")).toBeNull();
    expect(screen.getByText(/Your entry in "Golden Hour" has been shortlisted\./)).toBeInTheDocument();
  });

  it("shows no filter tabs while the notification centre switch is off", () => {
    withGroups([group({ type: "post_comment" }), group({ group_key: "g2", type: "new_follower" })]);
    renderPage();
    expect(screen.queryByRole("group", { name: "Filter notifications" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Comments & mentions" })).toBeNull();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFollowingSet.mockReturnValue({ following: new Set<string>(), ready: true });
  });

  it("renders the aggregated sentence with the real counts", () => {
    // Names, not usernames. Owner decision 2026-08-01: FULL NAME first,
    // @username only as the fallback — on every surface, so the bell, this page
    // and the push message all say the same thing.
    withGroups([
      group({
        type: "new_post_from_following",
        actor_ids: ["a1", "a2", "a3"],
        actor_names: ["Anindita Hidayat", "Vicky Roy", "Somnath Pal"],
        actor_usernames: ["aninditahidayat", "vickyroy87", "somnath"],
        actor_count: 5,
        event_count: 33,
      }),
    ]);
    renderPage();
    // F-98c — the phrase is no longer one string. Each NAME is its own element
    // because each name is now a LINK to that member, so the sentence spans
    // several nodes and a single cross-boundary regex can no longer see it.
    // Asserting the pieces individually is not a weaker check than the old one:
    // it says more, because it names the address each person's name goes to.
    const anindita = screen.getByRole("link", { name: "Anindita Hidayat" });
    expect(anindita).toHaveAttribute("href", "/aninditahidayat");
    const vicky = screen.getByRole("link", { name: "Vicky Roy" });
    expect(vicky).toHaveAttribute("href", "/vickyroy87");
    // …and the phrase still READS as one sentence, in this order, with the
    // connectives in place. textContent of the wrapper, not of a leaf.
    expect(anindita.parentElement).toHaveTextContent(
      "Anindita Hidayat, Vicky Roy and 3 others",
    );
    // 3 names came back but the true distinct count is 5 → "and 3 others".
    expect(screen.getByText("3 others")).toBeInTheDocument();
    expect(screen.getByText(/shared 33 photos\./)).toBeInTheDocument();
  });

  it("links every named actor to their handle and never to their id", () => {
    // The F-98 rule, on this page: a member's name is either a link built from
    // their handle or it is plain text that says nobody knew the handle. It is
    // never an id URL. Somnath is beyond the two we name, so he is not here at
    // all — "3 others" is not a person and must not be clickable.
    withGroups([
      group({
        type: "new_post_from_following",
        actor_ids: ["a1", "a2"],
        actor_names: ["Anindita Hidayat", "Vicky Roy"],
        actor_usernames: ["aninditahidayat", ""],
        actor_count: 2,
        event_count: 2,
      }),
    ]);
    const { container } = renderPage();
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/aninditahidayat");
    expect(hrefs.filter((h) => (h || "").includes("/profile/"))).toHaveLength(0);
    // Vicky has no handle here, so her name is text that SAYS it is unlinked
    // rather than text that merely happens to be.
    const vicky = screen.getByText("Vicky Roy");
    expect(vicky.tagName).toBe("SPAN");
    expect(vicky).toHaveAttribute("data-unlinked", "missing");
  });

  it("falls back to the username when someone has no full name", () => {
    withGroups([
      group({ type: "new_follower", actor_names: [""], actor_usernames: ["vickyroy87"] }),
    ]);
    renderPage();
    // The name and the verb live in separate elements (the name is bold), so
    // assert them separately rather than with one regex across the boundary.
    expect(screen.getByText("vickyroy87")).toBeInTheDocument();
    expect(screen.getByText(/started following you\./)).toBeInTheDocument();
  });

  it("never renders the word Someone", () => {
    // "Someone commented on your photo" was the owner's complaint. A person with
    // neither a name nor a username is "A member" — a real, if anonymous, human.
    withGroups([
      group({ type: "post_comment", actor_names: [""], actor_usernames: [""] }),
    ]);
    renderPage();
    expect(screen.queryByText(/Someone/)).not.toBeInTheDocument();
    expect(screen.getByText("A member")).toBeInTheDocument();
    expect(screen.getByText(/commented on your photo\./)).toBeInTheDocument();
  });

  it("puts no name in front of a notification that has no human actor", () => {
    // A competition result is something that happened TO you. Gluing a person
    // onto the front of it was always wrong.
    withGroups([
      group({
        type: "entry_approved",
        actor_ids: [],
        actor_names: [],
        actor_usernames: [],
        actor_count: 0,
        message: "Your entry in \"Monsoon\" has been approved!",
      }),
    ]);
    renderPage();
    expect(screen.getByText(/Your entry in "Monsoon" has been approved!/)).toBeInTheDocument();
  });

  it("shows Follow back for a new follower we are NOT following", () => {
    withGroups([group({ type: "new_follower", actor_usernames: ["kasprzwoo"] })]);
    renderPage();
    expect(screen.getByRole("button", { name: /follow back/i })).toBeInTheDocument();
  });

  it("hides Follow back for someone already followed", () => {
    mockFollowingSet.mockReturnValue({ following: new Set(["actor-1"]), ready: true });
    withGroups([group({ type: "new_follower" })]);
    renderPage();
    expect(screen.queryByRole("button", { name: /follow back/i })).not.toBeInTheDocument();
  });

  it("hides Follow back while follow state is still UNKNOWN (§0: unknown must disable)", () => {
    mockFollowingSet.mockReturnValue({ following: new Set<string>(), ready: false });
    withGroups([group({ type: "new_follower" })]);
    renderPage();
    expect(screen.queryByRole("button", { name: /follow back/i })).not.toBeInTheDocument();
  });

  it("never shows Follow back on a passive row", () => {
    withGroups([group({ type: "post_reaction" })]);
    renderPage();
    expect(screen.queryByRole("button", { name: /follow back/i })).not.toBeInTheDocument();
  });

  it("separates unread from read into New and Last 30 days", () => {
    const older = new Date(Date.now() - 5 * 86_400_000).toISOString();
    withGroups([
      group({ group_key: "unread", unread_count: 1 }),
      group({ group_key: "read", unread_count: 0, latest_at: older }),
    ]);
    renderPage();
    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.getByText("Last 30 days")).toBeInTheDocument();
  });

  it("renders a thumbnail only when the RPC supplied one", () => {
    withGroups([
      group({ group_key: "with", thumbnail_url: "https://cdn.example/p.jpg" }),
      group({ group_key: "without", thumbnail_url: null }),
    ]);
    const { container } = renderPage();
    const imgs = [...container.querySelectorAll("img")].filter((i) =>
      (i.getAttribute("src") || "").includes("p.jpg"),
    );
    expect(imgs).toHaveLength(1);
  });

  it("shows an empty state rather than a blank screen", () => {
    withGroups([]);
    renderPage();
    expect(screen.getByText(/nothing here yet/i)).toBeInTheDocument();
  });
});
