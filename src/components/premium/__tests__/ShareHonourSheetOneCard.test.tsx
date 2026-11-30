/**
 * THE HONOUR POPUP: ONE CARD, ONE SHARE (Owner 28 Nov 2026: "Any person can share two card at a time?? possible??").
 * One story-size card, one Share button (the phone's own share list), "Not now". Closing the share list says nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const toast = vi.fn();
vi.mock("@/hooks/core/use-toast", () => ({ toast: (...a: unknown[]) => toast(...a) }));
const share = vi.fn();
let photo: string | null = "https://example.test/p.jpg";
vi.mock("@/lib/premium/honourImage", () => ({
  resolveHonourPhoto: async () => photo,
  drawHonourImages: async () => ({ post: new Blob(["p"]), story: new Blob(["s"]) }),
  honourFileName: (_h: string | null, size: string) => `honour-${size}.jpg`,
  shareHonourImage: (...a: unknown[]) => share(...a),
  HONOUR_IMAGE_FAILED: "failed",
}));
vi.mock("@/components/premium/ShareHonourButton", () => ({ SHARE_HONOUR_TEXT: "Share my honour" }));
import ShareHonourSheet from "@/components/premium/ShareHonourSheet";

beforeEach(() => {
  toast.mockReset();
  share.mockReset();
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
});

const draw = (onClose = vi.fn()) => {
  render(<ShareHonourSheet userId="u1" name="Neil Basu" handle="neil.basu" heading="You've been honoured" quiet onClose={onClose} />);
  return onClose;
};

describe("the honour popup", () => {
  it("shows ONE card and ONE Share button, plus Not now", async () => {
    draw();
    expect(await screen.findAllByRole("img", { name: "Your honour card" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /share/i })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^post$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^story$/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  });

  it("Share hands over the story-size card, then the window closes (Owner 30 Nov: 'share done still showing')", async () => {
    share.mockResolvedValue("shared");
    const onClose = draw();
    await screen.findByRole("img", { name: "Your honour card" });
    fireEvent.click(screen.getByRole("button", { name: /share/i }));
    await waitFor(() => expect(share).toHaveBeenCalledWith(expect.any(Blob), "honour-story.jpg"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(toast).not.toHaveBeenCalled();
  });

  it("on a computer the image is saved, the member is told, and the window closes", async () => {
    share.mockResolvedValue("saved");
    const onClose = draw();
    await screen.findByRole("img", { name: "Your honour card" });
    fireEvent.click(screen.getByRole("button", { name: /share/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Image saved" }));
  });

  it("closing the phone's share list says nothing (no red 'Not shared') and keeps the window open", async () => {
    share.mockResolvedValue("cancelled");
    const onClose = draw();
    await screen.findByRole("img", { name: "Your honour card" });
    fireEvent.click(screen.getByRole("button", { name: /share/i }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: /share/i })).not.toBeDisabled());
    expect(onClose).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("Not now closes it", async () => {
    const onClose = draw();
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("quiet popup with no photo closes silently but tells WHY (item 20 record)", async () => {
    photo = null;
    const onClose = vi.fn();
    const onQuietFail = vi.fn();
    render(<ShareHonourSheet userId="u1" name="Neil Basu" handle="neil.basu" quiet onClose={onClose} onQuietFail={onQuietFail} />);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onQuietFail).toHaveBeenCalledWith("no-photo");
    expect(toast).not.toHaveBeenCalled();
    photo = "https://example.test/p.jpg";
  });
});

describe("the app's share list: closing it is not an error, for every save", () => {
  const src = readFileSync(join(process.cwd(), "src/lib/saveFile.ts"), "utf8");
  it("saveBlob turns the plugin's 'Share canceled' into false, not a throw", () => {
    expect(src).toMatch(/catch \(e\)[\s\S]{0,400}\/cancel\/i\.test[\s\S]{0,120}return false/);
    expect(src).toMatch(/Promise<boolean>/);
  });
  it("the honour share reports a closed list as 'cancelled'", () => {
    const h = readFileSync(join(process.cwd(), "src/lib/premium/honourImage.ts"), "utf8");
    expect(h).toMatch(/\(await saveBlob\(blob, fileName\)\) \? "shared" : "cancelled"/);
  });
  it("no 'downloaded' message after a closed list", () => {
    for (const f of ["src/pages/Wallet.tsx", "src/components/admin/AdminTransactions.tsx"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8")).toMatch(/if \(await saveBlob\(/);
    }
  });
});
