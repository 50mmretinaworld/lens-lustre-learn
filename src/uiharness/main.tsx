/**
 * DEV-ONLY SCREENSHOT HARNESS — the thing that lets UI be LOOKED AT before it
 * ships, instead of reasoned about.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * OWNER INSTRUCTION, 2026-08-15: "execute it highly polished way not like
 * 10000000000 visual bugs. and find out a way to check the app by you before
 * uploading blindly."
 *
 * That is a fair charge. Client code was being written, tested for LOGIC by
 * vitest, and shipped, with nobody's eyes ever on the pixels — because the app
 * only rendered on the owner's device. Vitest asserts that a function returns
 * the right string; it says nothing about a button sitting half off the screen.
 *
 * WHAT THIS IS: a second Vite entry (`/uiharness.html`) that mounts ONE
 * component at a time with fixed mock props, no network, no auth, no router
 * dependency on real data. Deterministic, so a screenshot of it is comparable
 * run to run, and a headless Chromium in the build container can capture it at
 * real phone sizes and the image can be inspected before anything is pushed.
 *
 * WHY IT CANNOT REACH A MEMBER, two independent reasons:
 *   1. Vite's default build input is `index.html` ALONE. vite.config.ts
 *      overrides only rollupOptions.OUTPUT (manualChunks) and never .input, so
 *      `uiharness.html` is dev-served and never compiled into a release.
 *   2. The guard below. Even if a future config change swept extra HTML entries
 *      into the build, this refuses to mount outside development.
 *
 * WHY MOCK DATA RATHER THAN THE REAL DATABASE: this container cannot reach
 * supabase.co directly (verified — the websocket and REST calls fail with
 * ERR_CONNECTION_RESET; the MCP connector is a separate path). Even if it
 * could, screenshots driven by live data would change every time somebody
 * posts, and a comparison that changes on its own is not a comparison.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createRoot } from "react-dom/client";
import React, { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { installFakeBackend, type FakeRoute } from "./fakeBackend";
import { fixtureRoutes } from "./fixtureRoutes";
import { isConsentPendingScene, isSignedOutScene, providesOwnShell } from "./sceneConfig";
import "../index.css";

if (!import.meta.env.DEV) {
  throw new Error("uiharness is development-only and must never be bundled for release");
}

const params = new URLSearchParams(window.location.search);
const name = params.get("scene") ?? "";

/**
 * ORDER MATTERS MORE THAN ANYTHING ELSE IN THIS FILE.
 *
 * `installFakeBackend` must run BEFORE a single app module is evaluated,
 * because `src/integrations/supabase/client.ts` creates its client at module
 * scope — the client captures `fetch` and reads the session out of
 * localStorage right there. An ordinary `import { SCENES } from "./scenes"`
 * would be HOISTED above this call by the module loader, the client would be
 * built against the real `window.fetch`, and every real-screen scene would sit
 * in a loading state for ever while trying to reach a host this container
 * cannot route to.
 *
 * Hence the dynamic import below. The three static imports above are safe
 * precisely because none of them touches app code.
 */
/**
 * honour-share only: the member's Featured photo (a repo image served by Vite), so the honour card is drawn for real.
 * Every other scene keeps "no Featured photo" — its baseline does not move.
 */
const honourRoutes: FakeRoute[] = [
  (r) => (r.path === "/rest/v1/rpc/get_premium_members" ? { body: [{ user_id: "harness-viewer", photo_url: "/src/assets/agents/sophia.jpg" }] } : undefined),
];
installFakeBackend({
  routes: name === "honour-share" ? [...honourRoutes, ...fixtureRoutes] : fixtureRoutes,
  signedIn: !isSignedOutScene(name),
  consented: !isConsentPendingScene(name),
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * `?native=1` — PHOTOGRAPH THE APP, NOT JUST THE WEBSITE.
 *
 * THE HOLE THIS FILLS, and it is the reason the owner kept finding faults the
 * sweep had just called clean. 2026-08-16, in about two minutes on his phone,
 * he found three: the composer had no preview/crop screen, the wall grid's
 * like and comment counts were invisible, and a blank gap sat in the feed. The
 * sweep had reported "63 screenshots, 0 problems" the same morning.
 *
 * All three live behind `isNativeCapacitorApp()`. That reads
 * `window.Capacitor.isNativePlatform()`, and NOTHING in this harness ever set
 * `window.Capacitor` — so it returned false on every run since the harness was
 * written. `appFlow` was false in all 63 screenshots. The app's own code path
 * had never been rendered ONCE, let alone looked at.
 *
 * A checker that silently tests only half the product is worse than no checker,
 * because it issues a clean bill of health for the half it never opened.
 *
 * This must run BEFORE the dynamic import below, for the same reason the fake
 * backend does: app modules read this at module scope, and an import hoisted
 * above it would see the website again.
 *
 * The stub is deliberately MINIMAL — `isNativePlatform` and an empty `Plugins`
 * bag. It is not a Capacitor emulator and must not grow into one: anything that
 * genuinely needs a native plugin (the camera, the share sheet) cannot be
 * proven here and must still be tested on a real device. What it DOES prove is
 * every layout decision the app makes differently from the web, which is where
 * all three of those faults were.
 * ─────────────────────────────────────────────────────────────────────────────
 */
// `&footer=on`: the floating app footer switch (Admin → Features) answers on — src/lib/ui/footerStyle.ts.
if (params.get("footer") === "on") (globalThis as { __harnessFeatures?: string[] }).__harnessFeatures = ["floating_footer"];

if (params.get("native") === "1") {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    // `&ios=1`: the iPhone app (isNativeIOSApp). Its status-bar rule (src/lib/native/safeArea.ts) is drawn with the
    // phone's strips set below — a desktop WebKit reports env(safe-area-inset-*) as 0.
    getPlatform: () => (params.get("ios") === "1" ? "ios" : "android"),
    Plugins: {
      /**
       * THE BUILD LABEL BESIDE LOGOUT — stubbed 2026-08-16, and the owner had
       * to ask twice before I checked instead of asserting.
       *
       * He looked at a screenshot of the account sheet and said: "Where is app
       * version before logout button ?? like now ??" I told him it was still
       * there and that the harness simply could not resolve a version. That
       * was TRUE and it was not good enough — "trust me, it appears on your
       * phone" is exactly the kind of claim this whole harness exists to stop
       * anyone making.
       *
       * `getAppVersionLabel()` reads `Capacitor.Plugins.App.getInfo()` and
       * returns "" when there is no App plugin, and `AppVersionLabel` renders
       * nothing for "". The stub's `Plugins` bag was empty, so the label was
       * absent from every app-mode screenshot ever taken — and its LAYOUT, a
       * `flex-1` sharing the footer row with Logout, had therefore never been
       * photographed either. That is a real blind spot, not just a missing
       * decoration: the row looks completely different with it.
       *
       * The numbers are the ones the workflow stamps for this build. They are
       * fixed so two runs produce identical pixels (the scene rule), and this
       * remains a STUB, not an emulator — nothing here proves the plugin works
       * on a device, only that the row is drawn correctly when it answers.
       */
      App: {
        getInfo: async () => ({ build: "1095", version: "1.2.7" }),
      },
      /**
       * PN4 item 9 — `&pushoff=1`: the phone answers "this app's notifications
       * are off", so the "Turn on notifications" card is photographed
       * (tools/uishot/push-card-shots.mjs). Opt-in only: every other app-mode
       * scene keeps its baseline. A stub, not proof the plugin works on a phone.
       */
      ...(params.get("pushoff") === "1"
        ? { PushCentre: { status: async () => ({ enabled: false, rich: true }), openSettings: async () => {} } }
        : {}),
    },
  };
  /**
   * `&ios=1` — the iPhone's own strips, as iOS reports them to the app (iPhone 15: 59 px status bar, 34 px home
   * indicator; `&safetop=` / `&safebottom=` for other phones). The class is the one safeArea.ts puts on <html>; the
   * two numbers stand in for env(safe-area-inset-*), which only a real iPhone fills in.
   */
  if (params.get("ios") === "1") {
    const root = document.documentElement;
    root.classList.add("app-ios");
    root.style.setProperty("--safe-top", `${Number(params.get("safetop") ?? 59)}px`);
    root.style.setProperty("--safe-bottom", `${Number(params.get("safebottom") ?? 34)}px`);
  }
}

const { SCENES, A11Y_ONLY_SCENES } = await import("./scenes");
/**
 * P23 S10a-2: an a11y-only scene resolves by name, but `Index` below lists
 * `SCENES` alone — so it never enters the visual sweep's scene list.
 */
const scene = SCENES[name] ?? A11Y_ONLY_SCENES[name];

/** Retries and refetching would make two runs of the same scene differ. */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, staleTime: Infinity, gcTime: Infinity },
    mutations: { retry: false },
  },
});

function Index() {
  return (
    <div className="min-h-screen bg-background p-6 text-foreground">
      <h1 className="mb-1 text-lg font-semibold">UI harness</h1>
      <p className="mb-5 text-sm text-muted-foreground">
        Development only. Append <code>?scene=&lt;name&gt;</code>.
      </p>
      <ul className="space-y-1">
        {Object.keys(SCENES).sort().map((k) => (
          <li key={k}>
            <a className="text-primary underline" href={`?scene=${encodeURIComponent(k)}`}>
              {k}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A `screen-` scene brings its own router, auth, theme and query client (see
 * AppShell.tsx), so wrapping it again throws "You cannot render a <Router>
 * inside another <Router>" and photographs as a blank page — which is exactly
 * what the first run of the real screens did.
 */
const ownShell = providesOwnShell(name);

/**
 * ⚠ PRODUCTION DOES NOT USE STRICTMODE. `src/main.tsx` has none.
 *
 * StrictMode double-invokes every effect: run → clean up → run again. For most
 * components that is harmless and catches real mistakes, which is why it is on
 * here. For a component whose effect touches BROWSER HISTORY it is not
 * harmless — the crop dialog pushes an entry, the StrictMode cleanup calls
 * history.back(), and the re-registered popstate listener catches that back as
 * if the member had pressed it. The dialog then closes itself the instant it
 * opens, in the harness only.
 *
 * So the harness must be able to render BOTH ways, or it cannot tell a real
 * fault from its own. `?strict=0` renders the tree exactly as production does.
 * Default stays ON: everything else benefits from the extra checking.
 */
const strict = params.get("strict") !== "0";
const Root = ({ children }: { children: React.ReactNode }) =>
  strict ? <StrictMode>{children}</StrictMode> : <>{children}</>;

createRoot(document.getElementById("harness-root")!).render(
  ownShell && scene ? (
    <Root>{scene()}</Root>
  ) : (
  <Root>
    <QueryClientProvider client={queryClient}>
      {/* MemoryRouter: components that use navigate()/Link must mount, but a
          harness must never depend on the real route table or on history. */}
      {/* The future flags are set to keep the harness console CLEAN. A capture
          run reports every console warning as a problem, and a warning that is
          always there is one nobody reads — which is how a real one gets past. */}
      <MemoryRouter
        initialEntries={["/harness"]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {scene ? scene() : <Index />}
      </MemoryRouter>
    </QueryClientProvider>
  </Root>
  ),
);
