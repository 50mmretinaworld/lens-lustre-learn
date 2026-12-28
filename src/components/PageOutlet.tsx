/**
 * PageOutlet — the one place a page is shown inside a frame.
 *
 * "Something went wrong while loading this page" on /feed, cured by Reload (React #185, 7–28 Dec 2026).
 * Every page is its own file. The only cover for "the file is still on the way" used to sit ABOVE the whole
 * frame, so a signed-in member sent on from "/" to /feed had the top bar, both sidebars and the bottom bar
 * hidden while the feed's file came down. Those parts kept getting their answers while hidden, and each one
 * made React start again: its own count of redraws in a row reached 104, and it stops the page at 50.
 * After Reload the file was already on the device, so nothing was hidden and the page opened.
 *
 * With the cover here, only the page waits. The frame stays on the screen and is never hidden.
 * A frame must use this and never a bare <Outlet /> (src/components/__tests__/PageOutlet.test.tsx).
 */
import { Suspense } from "react";
import { Outlet } from "react-router-dom";
import BrandLoader from "@/components/BrandLoader";

const PageOutlet = () => (
  <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><BrandLoader /></div>}>
    <Outlet />
  </Suspense>
);

export default PageOutlet;
