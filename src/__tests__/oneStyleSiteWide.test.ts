import { describe, it, expect } from "vitest";
import { scanSource, scanTree, readBaseline, compare } from "../../scripts/style-ratchet.mjs";

/**
 * ONE MODERN STYLE, SITE-WIDE (Owner 30 Nov 2026: "button somewhere round corner somewhere sharp corner?? central
 * policy one button style"; then "20% done, 80% still OLD"). Replaces the 11-file oneButtonStyle check, which only
 * looked at <button> on the account pages and let Links styled as buttons through.
 *
 * Every .tsx under src/ is scanned (scripts/style-ratchet.mjs). Per-file counts of spaced capitals, square corners,
 * hand-drawn buttons and tiny text are frozen in scripts/style-ratchet.baseline.json and may only go DOWN.
 * A file not in the baseline (every new file, and every file already moved onto the page kit) must be clean.
 */
describe("one modern style ratchet", () => {
  it("no file has more old-style spots than its baseline entry", () => {
    const { up } = compare(scanTree(process.cwd()), readBaseline(process.cwd()));
    // Fix: use <Button> / <Button asChild><Link/></Button> / chipCls / the page kit (components/ui/page-kit).
    expect(up.map((d) => `${d.file}: ${d.kind} ${d.allowed} → ${d.now}`)).toEqual([]);
  });

  it("an improved file has its baseline entry lowered in the same PR", () => {
    const { down } = compare(scanTree(process.cwd()), readBaseline(process.cwd()));
    // Fix: run `node scripts/style-ratchet.mjs --write` and commit the lowered baseline.
    expect(down.map((d) => `${d.file}: ${d.kind} ${d.allowed} → ${d.now}`)).toEqual([]);
  });
});

describe("style scanner", () => {
  it("counts spaced capitals, square corners and tiny text in class names", () => {
    const c = scanSource(`<span className="text-[9px] uppercase tracking-[0.2em] rounded-sm">x</span>
<span className="tracking-widest rounded-none text-[11px]">y</span>`);
    expect(c).toEqual({ caps: 3, sharp: 2, handBtn: 0, tiny: 1 });
  });

  it("does not count marks quoted in comments", () => {
    expect(scanSource(`/* never uppercase or rounded-sm */\n// tracking-[0.3em]\n<p className="text-sm">ok</p>`)).toEqual({ caps: 0, sharp: 0, handBtn: 0, tiny: 0 });
  });

  it("finds a Link styled as a button, and a <button> whose onClick holds an arrow", () => {
    const c = scanSource(`<Link to="/x" className="inline-flex px-4 py-2 border border-border">
  Go
</Link>
<button onClick={() => go()} className="px-3 py-1 border">
  Do
</button>
<a href="/y" className={cn("px-2", "border", on && "x")}>
  Y
</a>`);
    expect(c.handBtn).toBe(3);
  });

  it("counts the same on a Windows (\\r\\n) checkout as on CI (\\n)", () => {
    const long = `<button onClick={() => {\n${"  doSomething();\n".repeat(44)}}} className="px-3 py-1 border">\n  Go\n</button>\n`;
    expect(scanSource(long.replace(/\n/g, "\r\n"))).toEqual(scanSource(long));
    expect(scanSource(long).handBtn).toBe(1);
  });

  it("allows the shared pieces and one-side lines", () => {
    const c = scanSource(`<button className={chipCls(on)} onClick={() => t()}>
  a
</button>
<Link className={buttonVariants({ variant: "outline" })} to="/">
  b
</Link>
<button className="border-b px-3 py-2">
  tab
</button>`);
    expect(c.handBtn).toBe(0);
  });
});
