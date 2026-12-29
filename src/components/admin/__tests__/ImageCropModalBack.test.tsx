import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ImageCropModal from "@/components/admin/ImageCropModal";

/** An editor draws itself again on every autosave, each time with a new onCancel. The box must not take a step Back for that. */
describe("ImageCropModal and the Back step", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const box = (onCancel: () => void) => <ImageCropModal imageSrc="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onCropComplete={() => undefined} onCancel={onCancel} />;

  it("stays open when the page behind it draws again, and steps back once when it closes", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined), push = vi.spyOn(window.history, "pushState");
    const first = vi.fn(), second = vi.fn(), r = render(box(first));
    r.rerender(box(second));
    expect(back).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledTimes(1);
    r.unmount();
    expect(back).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new PopStateEvent("popstate")); // the step it asked for
  });

  it("closes on Back with the newest onCancel", () => {
    vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const first = vi.fn(), second = vi.fn(), r = render(box(first));
    r.rerender(box(second));
    act(() => { window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    r.unmount();
  });
});
