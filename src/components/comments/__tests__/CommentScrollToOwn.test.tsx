/**
 * AFTER POSTING, THE MEMBER SEES THEIR OWN COMMENT (Meta's way). Owner 28 Nov 2026: "after comment … if long
 * comment then scroll to the user's comment". The ONE comment list (CommentThread) scrolls to the member's own new
 * comment or reply the moment it appears, opening a folded reply thread first; nothing else moves the list.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("@/hooks/profile/useProfileData", () => ({ usePrefetchProfile: () => () => {} }));
vi.mock("@/components/UserIdentityBlock", () => ({ default: ({ name }: { name: string | null }) => <span>{name}</span> }));
vi.mock("@/components/MentionInput", () => ({
  default: ({ placeholder }: { placeholder?: string }) => <input placeholder={placeholder} readOnly />,
}));
vi.mock("@/components/AutoBadge", () => ({ default: () => <span data-testid="auto-badge" /> }));
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CommentThread, { type ThreadComment } from "@/components/comments/CommentThread";

const ME = "viewer-1";
const now = () => new Date().toISOString();
let n = 0;
const comment = (over: Partial<ThreadComment> = {}): ThreadComment => ({
  id: `c${++n}`,
  user_id: "someone-else",
  content: `comment ${n}`,
  created_at: "2026-08-20T10:00:00.000Z",
  updated_at: "2026-08-20T10:00:00.000Z",
  parent_id: null,
  is_pinned: false,
  author_name: "A Member",
  author_avatar: null,
  author_badges: [],
  author_last_active: null,
  like_count: 0,
  is_liked: false,
  replies: [],
  ...over,
});

const client = new QueryClient();
const tree = (comments: ThreadComment[]) => (
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <CommentThread comments={comments} loading={false} currentUserId={ME} isAdmin={false} hideComposer
        onAdd={() => {}} onEdit={async () => true} onDelete={() => {}} />
    </MemoryRouter>
  </QueryClientProvider>
);

const scrolled = vi.fn();
beforeEach(() => {
  scrolled.mockReset();
  Element.prototype.scrollIntoView = function (this: Element, opts?: unknown) {
    scrolled((this as HTMLElement).dataset.commentId, opts);
  } as Element["scrollIntoView"];
});

describe("the member's own new comment is brought into view", () => {
  const long = Array.from({ length: 30 }, () => comment());

  it("opening a long list does not move it", () => {
    render(tree(long));
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("a new own comment (the optimistic row) is scrolled to, the least needed", () => {
    const { rerender } = render(tree(long));
    const mine = comment({ user_id: ME, created_at: now(), content: "my new comment" });
    rerender(tree([...long, mine]));
    expect(scrolled).toHaveBeenCalledWith(mine.id, { block: "nearest" });
  });

  it("a new own reply opens its folded thread, then is scrolled to", () => {
    const parent = comment({ replies: [comment()] });
    const { rerender } = render(tree([...long, parent]));
    expect(screen.queryByText("my reply")).toBeNull();
    const reply = comment({ user_id: ME, created_at: now(), parent_id: parent.id, content: "my reply" });
    rerender(tree([...long, { ...parent, replies: [...parent.replies, reply] }]));
    expect(screen.getByText("my reply")).toBeInTheDocument();
    expect(scrolled).toHaveBeenCalledWith(reply.id, { block: "nearest" });
  });

  it("someone else's new comment, or an old own comment loaded later, never moves the list", () => {
    const { rerender } = render(tree(long));
    rerender(tree([...long, comment({ created_at: now() }), comment({ user_id: ME })]));
    expect(scrolled).not.toHaveBeenCalled();
  });
});
