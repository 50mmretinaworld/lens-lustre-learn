import { describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { lazy, Suspense, useLayoutEffect, type ComponentType } from "react";
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import PageOutlet from "@/components/PageOutlet";

vi.mock("@/components/BrandLoader", () => ({ default: () => <p>loading</p> }));

/** Why this exists: see the note at the top of PageOutlet.tsx (the /feed error screen of December 2026). */
describe("the frame stays up while a page's file is on the way", () => {
  it("being sent on from / to a page still downloading never hides the frame", async () => {
    let arrive!: (m: { default: ComponentType }) => void;
    const Slow = lazy(() => new Promise<{ default: ComponentType }>((ok) => { arrive = ok; }));
    let taken = 0;
    const Frame = () => {
      useLayoutEffect(() => () => { taken++; }, []);
      return <><nav>top bar</nav><PageOutlet /></>;
    };
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Suspense fallback={<p>whole screen hidden</p>}>
          <Routes>
            <Route element={<Frame />}>
              <Route path="/" element={<Navigate to="/feed" replace />} />
              <Route path="/feed" element={<Slow />} />
            </Route>
          </Routes>
        </Suspense>
      </MemoryRouter>,
    );
    expect(screen.queryByText("whole screen hidden")).toBeNull();
    expect(screen.getByText("top bar")).toBeVisible();
    await act(async () => { arrive({ default: () => <p>the feed</p> }); });
    expect(screen.getByText("the feed")).toBeVisible();
    expect(taken).toBe(0);
  });

  it("no frame shows a bare <Outlet />", () => {
    const root = join(process.cwd(), "src");
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => {
      const f = join(d, n);
      return statSync(f).isDirectory() ? (n === "__tests__" ? [] : files(f)) : /\.tsx$/.test(n) ? [f] : [];
    });
    const bare = files(root)
      .filter((f) => /<Outlet\b/.test(readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")))
      .map((f) => relative(root, f).split(sep).join("/"));
    // App.tsx: RequireAuth only decides who may pass. It draws nothing of its own, and Layout's PageOutlet is above it.
    expect(bare.sort()).toEqual(["App.tsx", "components/PageOutlet.tsx"]);
  });
});
