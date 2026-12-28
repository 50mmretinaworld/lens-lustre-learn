import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { ViteImageOptimizer } from "vite-plugin-image-optimizer";
import { laneDefine, laneHtmlTokens } from "./scripts/lane-config.mjs";
// F-AUD-1: every build names its commit in index.html, so a measurement can
// wait for THIS build to be served. See scripts/web-build-commit.mjs.
import { buildCommitPlugin } from "./scripts/web-build-commit.mjs";
// VID-1: the AAC WASM core for browsers without native AAC (Firefox) → plain ESM.
import { aacCoreEsmPlugin } from "./scripts/web-aac-core-esm.mjs";
// App Store 2.5.19 (iOS 1.8 rejected 9 Dec 2026): with VITE_APP_TARGET=ios the iPhone app file
// carries no payment code at all. Returns null (no-op) for the website and Android builds.
import { iosNoPaymentsPlugin } from "./scripts/ios-no-payments.mjs";

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * `index.html` GETS THE LANE FROM lane-config.mjs, NOT FROM Vite's env lookup.
 *
 * Vite's built-in `%VITE_X%` replacement in index.html reads the environment and
 * has NO fallback: an unset variable leaves the token in the shipped HTML and
 * emits only a warning. That is how www.50mmretina.com came to serve
 * `var origin = "%VITE_SITE_ORIGIN%"` and lose its apex→www redirect, while
 * staging — whose Pages project did define the variable — looked perfect.
 *
 * This plugin substitutes the lane tokens itself, through laneValue()'s rule
 * (unset -> production, "" -> build failure), BEFORE Vite's replacement runs.
 * Vite then finds nothing left to do for these tokens. Variables that are
 * genuinely per-deployment and have no sensible default — %VITE_SUPABASE_URL% —
 * are deliberately left to Vite, and scripts/verify-html-tokens.mjs fails the
 * build if any of those go unresolved.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function laneHtmlPlugin() {
  const tokens: Record<string, string> = laneHtmlTokens();
  const pattern = new RegExp(`%(${Object.keys(tokens).join("|")})%`, "g");
  return {
    name: "lane-html-tokens",
    enforce: "pre" as const,
    transformIndexHtml: {
      order: "pre" as const,
      handler(html: string) {
        return html.replace(pattern, (_match, key: string) => tokens[key]);
      },
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  /**
   * This lane's addresses, resolved at build time. The production defaults and
   * the "empty is not a default" rule live in scripts/lane-config.mjs, so that
   * src/ contains no host literal and a staging bundle carries no production
   * string. See src/lib/env.ts.
   */
  define: laneDefine(),
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  // VID-1: the AAC worker is an ES module worker (Firefox ≥ 114, Safari ≥ 15);
  // dev serves the core through aacCoreEsmPlugin instead of the dep optimizer.
  worker: { format: "es" as const, plugins: () => [aacCoreEsmPlugin()] },
  optimizeDeps: { exclude: ["@mediabunny-aac-core"] },
  plugins: [
    iosNoPaymentsPlugin(),
    aacCoreEsmPlugin(),
    laneHtmlPlugin(),
    buildCommitPlugin(),
    react(),
    mode === "development" && componentTagger(),
    ViteImageOptimizer({
      jpg: { quality: 70 },
      jpeg: { quality: 70 },
      png: { quality: 75 },
      webp: { quality: 75 },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // VID-1: the AAC-LC WASM core (FFmpeg's encoder) from @mediabunny/aac-encoder,
      // loaded ONLY by src/lib/video/aacWasm.worker.ts for browsers without native
      // AAC encoding (Firefox). The package's own bundle starts its worker from a
      // blob: URL; importing the core directly lets Vite emit our worker to
      // /assets/ so the CSP keeps worker-src 'self'. The package "exports" field
      // hides this file, hence the alias.
      "@mediabunny-aac-core": path.resolve(__dirname, "./node_modules/@mediabunny/aac-encoder/dist/modules/build/aac.js"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "@tanstack/react-query", "@tanstack/query-core"],
  },
  /**
   * SOW v2.1 — Step 3: Vendor chunk isolation.
   * framer-motion (~55KB gz) and react-markdown (~30KB gz) are isolated into
   * standalone chunks so they: (a) load in parallel with route chunks instead
   * of bloating them, (b) cache independently across navigations, (c) never
   * appear in /judge first paint when not yet imported. This is the correct
   * fix for the <350KB Lighthouse JS payload gate — per-component dynamic
   * imports of a singleton library would only create waterfalls.
   */
  build: {
    rollupOptions: {
      output: {
        /**
         * EVERY FILE NAME CHANGES ONCE (live incident 24 Nov 2026). Before the root fix in functions/assets/[[path]].ts,
         * an empty 500 for some /assets/ files went out stamped "immutable, 1 year" — Cloudflare kept it (purged) AND
         * every browser that opened the site in that hour kept it, and a browser cache cannot be purged from here.
         * Base-36 fingerprints give every code file a new address, so no browser is ever sent to a stored error.
         * Names keep the `<name>-<8 chars>.js` shape every check reads. Leave this setting as it is from now on.
         */
        hashCharacters: "base36",
        manualChunks: {
          "vendor-framer-motion": ["framer-motion"],
          "vendor-react-markdown": ["react-markdown"],
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-query": ["@tanstack/react-query", "@tanstack/query-core"],
          // THE ONE TEXT BOX (TextComposer, Owner 3 Dec "like Meta"): the editor loads only with a
          // screen that has the box, in its own cacheable file, never inside one screen's chunk.
          "vendor-lexical": ["lexical", "@lexical/react/LexicalComposer", "@lexical/react/LexicalComposerContext", "@lexical/react/LexicalPlainTextPlugin", "@lexical/react/LexicalContentEditable", "@lexical/react/LexicalErrorBoundary", "@lexical/react/LexicalHistoryPlugin", "@lexical/react/LexicalTypeaheadMenuPlugin"],
          // The article editor's extra parts (headings, lists, links, tables). Only an editing page downloads this file;
          // the text box above never does. Shared by every screen that uses components/editor/RichEditor.
          "vendor-lexical-rich": ["@lexical/rich-text", "@lexical/list", "@lexical/link", "@lexical/table", "@lexical/markdown", "@lexical/react/LexicalRichTextPlugin", "@lexical/react/LexicalDraggableBlockPlugin"],
        },
      },
    },
  },
}));
