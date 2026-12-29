/** Search with a picture takes the file a photographer really has: the full original (Owner, 29 Dec 2026: "this is not working"). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/imageHash", () => ({ computeImageHash: async () => ({ sha256: "", phash: "00000000000000ff" }) }));
import { PICTURE_MAX_MB, readPicture } from "@/lib/marketplace/picture";

const file = (mb: number, type = "image/jpeg") => {
  const f = new File([new Uint8Array(8)], "DSC_3123.jpg", { type });
  Object.defineProperty(f, "size", { value: Math.round(mb * 1024 * 1024) });
  return f;
};

beforeEach(() => {
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => undefined;
  vi.stubGlobal("Image", class { onload: (() => void) | null = null; naturalWidth = 4024; naturalHeight = 6048; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
  HTMLCanvasElement.prototype.getContext = (() => ({
    drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(90) }),
  })) as never;
});
afterEach(() => vi.unstubAllGlobals());

describe("readPicture", () => {
  it("reads an original of 40 MB, the size the shop takes for sale", async () => {
    await expect(readPicture(file(40))).resolves.toEqual({ phash: "00000000000000ff", colours: ["bw"], shape: "portrait" });
  });
  it("says the limit when a file is over it", async () => {
    await expect(readPicture(file(PICTURE_MAX_MB + 1))).rejects.toThrow(`larger than ${PICTURE_MAX_MB} MB`);
  });
  it("names the kinds it can open", async () => {
    await expect(readPicture(file(1, "image/tiff"))).rejects.toThrow("JPG, PNG or WebP");
  });
});
