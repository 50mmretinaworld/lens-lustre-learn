/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE iPHONE APP CARRIES NO PAYMENT CODE AT ALL (App Store 2.5.19 / 3.1.1).
 *
 * Apple rejected iOS 1.8 (build 42, 9 Dec 2026) under guideline 2.5.19 "hidden
 * features": "the app contains card payment collection outside of in-app
 * purchase". The 1.8 app only SWITCHED the wallet off on iPhone
 * (isNativeIOSApp()) — the Wallet screen with Razorpay / Stripe / PayPal / UPI
 * checkout, the admin payment-gateway settings and every deposit / withdraw
 * text were still inside the app file. Apple reads the app file, so a switched-
 * off feature is a hidden feature.
 *
 * With VITE_APP_TARGET=ios (set ONLY by .github/workflows/ios-build.yml) this
 * plugin builds an app file without them:
 *   1. STUB_MODULES are replaced by a tiny screen with no payment code
 *      (Wallet, Referrals, the whole Admin panel — admins use the website).
 *   2. Translation lines about money movement are left out of the app.
 *   3. _headers / _redirects (the website's Cloudflare files; the CSP names the
 *      payment hosts) are deleted by ios-build.yml after `npm run build` —
 *      scripts/generate-headers.mjs still needs _headers during the build.
 * scripts/ios-no-payments-check.mjs then reads the finished dist/ and FAILS the
 * iOS build if any payment word is still inside — a ratchet, not a promise.
 *
 * The website and the Android app are built without VITE_APP_TARGET and are
 * byte-for-byte unchanged by this file.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import fs from "node:fs";
import path from "node:path";

export const isIosTarget = () => process.env.VITE_APP_TARGET === "ios";

const notInAppScreen = (name) => `
import { Link } from "react-router-dom";
export default function IosNotInApp() {
  return (
    <div className="mx-auto max-w-md px-6 py-16 text-center">
      <p className="text-sm text-muted-foreground">This page is not part of the iPhone app.</p>
      <Link to="/dashboard" className="mt-4 inline-block text-primary underline">Back to my account</Link>
    </div>
  );
}
export const __iosStub = ${JSON.stringify(name)};
`;

/**
 * Source files replaced in the iPhone app (path from the repo root, forward slashes) → the
 * replacement source. Hooks keep their exported names and return shape, with nothing in them.
 */
export const STUB_MODULES = {
  "src/pages/Wallet.tsx": notInAppScreen("Wallet"),
  "src/pages/Referrals.tsx": notInAppScreen("Referrals"),
  // The WHOLE Photo Marketplace is left out of the iPhone app (iOS 2.0, Owner 31 Dec 2026): we told Apple the app sells
  // nothing. App.tsx names no shop page there, so the bundler drops all of it; NOT_IN_APP_WORDS below proves it.
  // The two replacements that follow are a second lock on the seller page and on the website's way to pay.
  "src/pages/MarketplaceSell.tsx": notInAppScreen("MarketplaceSell"),
  "src/lib/marketplace/webBuy.ts": `
export async function buyLicence() { throw new Error("MP-APP-010: buy in the app"); }
export async function buyMany() { throw new Error("MP-APP-010: buy in the app"); }
export async function finishOpenPayments() { return 0; }
export async function confirmOrder() { throw new Error("MP-APP-010: buy in the app"); }
`,
  // Admins run the site from the website; the admin panel holds the payment-gateway settings.
  "src/pages/AdminPanel.tsx": notInAppScreen("Admin"),
  "src/hooks/wallet/useWallet.ts": `
const none = async () => null;
export const useWallet = () => ({
  balance: 0, transactions: [], exchangeRate: { rate: 0, source: "none", auto_fetch: false },
  loading: false, toINR: () => 0, addFunds: none, deductFunds: none, refresh: async () => {},
});
`,
  "src/hooks/wallet/useWalletSummary.ts": `
export const useWalletSummary = () => ({ balance: 0, isLoading: false });
`,
  // 2.3.1 / 5.6.1: the server-switched "Share your experience" pre-prompt is not in the iPhone app
  // (App.tsx no longer mounts it there; this keeps its lazy chunk out of the app file too).
  "src/components/ReviewCardPrompt.tsx": `
export default function NoReviewCard() { return null; }
`,
};

/** Words that mean "money moves through this app". Shared with the dist check. */
export const PAYMENT_WORDS =
  /razorpay|stripe\.com|\bstripe\b|paypal|netbanking|net banking|\bUPI\b|bank transfer|\bdeposits?\b|withdraw(al|als|n)?\b|add funds|checkout|payment gateway|card number|\bcvv\b|cash prizes?|entry fees?\b|vote & earn|vote and earn|50mm wallet|paid courses?/i;

/**
 * Things the website and Android have and the iPhone app must not carry at all, not even switched off (App Store 2.5.19
 * "hidden features"): the Photo Marketplace and the "Ask Anything" AI chat. Shared with the dist check. Exact spelling on
 * purpose: the bare word "marketplace" stays in the list of reserved profile addresses.
 */
export const NOT_IN_APP_WORDS =
  /\/marketplace\/|\bMarketplace\b|[Pp]hoto licen[cs]e|[Ss]ell your photos|[Mm]y purchases|NativePurchases|mp_order|mp-store-verify|ask-anything|Ask Anything|Ask anything/;

/** Translation keys that only exist for the wallet, gift credits, vote rewards, referral money or an admin's price box. */
const MONEY_KEY = /^(wal|wallet|aw|at|gc|ref|referral|referrals|withdraw|deposit|pay|payment|payout)\.|giftCredit|vote_reward|nav\.gifts$|^cm\.(phPrize|feeRange)$/;

/**
 * Wider money wording, used ONLY to leave translation lines out (never by the dist check, where
 * "payment" / "wallet" also appear in harmless code). Nothing on an iPhone screen talks about a
 * wallet, a payment or a refund, so these lines have no reader in the app.
 */
const MONEY_TEXT = /wallet|payment|refund|bank details|payout|\bTxn\b/i;

/** One translation line: `  "key": "value",` — returns true when it must stay out of the app. */
export function isMoneyLine(line) {
  const m = line.match(/^\s*"([^"]+)"\s*:\s*"(.*)",?\s*$/);
  if (!m) return false;
  const [, key, value] = m;
  return MONEY_KEY.test(key) || PAYMENT_WORDS.test(key) || PAYMENT_WORDS.test(value) || MONEY_TEXT.test(key) || MONEY_TEXT.test(value);
}

/**
 * The iPhone app file only ever runs inside the iPhone app, where isNativeIOSApp() is always
 * true. Writing that in as a constant lets the minifier drop every "not on iPhone" branch —
 * the wallet texts, deposit links and money wording behind them leave the app file.
 * The function's own definition (authDeepLink.ts) is left alone.
 */
export function foldIosChecks(code) {
  return code.replace(/\bisNativeIOSApp\(\)/g, "(true)");
}

/**
 * THE HELP PAGE (/help, "Questions & answers") in the iPhone app. src/lib/answers/answers.ts must stay
 * identical to the server copy (answersOneSource.test.ts), so the iPhone wording is made HERE, at build
 * time. The app has no wallet, no Vote & Earn, no entry fees and no paid courses, so its Help page must
 * not describe them — a page that tells the reviewer about money the app never shows reads as a hidden
 * feature (2.5.19). Only removals: no new fact is added. Every `from` MUST be found, or the iOS build
 * stops — a reworded answer can never slip back into the app unseen.
 */
export const IOS_HELP_DROP_SLUGS = ["are-competitions-free", "vote-and-earn", "earn-money-from-photography"];
export const IOS_HELP_EDITS = [
  ["enter juried competitions with cash prizes and certificates,", "enter juried competitions and earn certificates,"],
  ["enter juried competitions with cash prizes and certificates,", "enter juried competitions and earn certificates,"],
  [
    `      "Most competitions are free to enter. Where a competition has an entry fee, it is shown clearly on that competition's page before anyone enters.",\n`,
    "",
  ],
  ["Winners receive cash prizes and certificates. The prizes for each competition are listed on its page.", "Winners receive certificates."],
  ["Some courses are free; for paid courses, the price is shown on the course page. Taking a course", "Taking a course"],
  ["prizes, judging, certificates, courses, Vote & Earn and the apps.", "judging, certificates, courses and the apps."],
  [`  { title: "Earning", slugs: ["earn-money-from-photography", "vote-and-earn"] },\n`, ""],
  [`"how-to-enter-a-photography-competition", "are-competitions-free", "what-do-winners-receive",`, `"how-to-enter-a-photography-competition", "what-do-winners-receive",`],
];

export function iosHelpText(code) {
  let out = code.replace(/\r\n/g, "\n");
  for (const slug of IOS_HELP_DROP_SLUGS) {
    const re = new RegExp(`\\n  \\{\\n    slug: "${slug}",[\\s\\S]*?\\n  \\},(?=\\n)`);
    if (!re.test(out)) throw new Error(`ios-no-payments: Help answer "${slug}" not found in answers.ts — update IOS_HELP_DROP_SLUGS`);
    out = out.replace(re, "");
  }
  for (const [from, to] of IOS_HELP_EDITS) {
    if (!out.includes(from)) throw new Error(`ios-no-payments: Help text not found in answers.ts — update IOS_HELP_EDITS: ${from.trim().slice(0, 80)}`);
    out = out.replace(from, to);
  }
  return out;
}

export function stripMoneyLines(code) {
  return code
    .split("\n")
    .filter((line) => !isMoneyLine(line))
    .join("\n");
}

/** Loose files of public/ that only the Photo Marketplace uses: its background-upload helper and its fonts. */
export const isShopFile = (name) => /^(market-upload-sw\.js|fonts\/mp-[^/]+)$/.test(name.replace(/\\/g, "/"));

export function iosNoPaymentsPlugin() {
  if (!isIosTarget()) return null;
  const root = process.cwd();
  let outDir = path.join(root, "dist");
  const rel = (id) => path.relative(root, id.split("?")[0]).split(path.sep).join("/");
  return {
    name: "ios-no-payments",
    enforce: "pre",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    // public/ is copied as it is, so the shop's loose files are taken out of the finished folder.
    closeBundle() {
      if (!fs.existsSync(outDir)) return;
      for (const name of fs.readdirSync(outDir, { recursive: true })) if (isShopFile(String(name))) fs.rmSync(path.join(outDir, String(name)));
    },
    load(id) {
      return STUB_MODULES[rel(id)] ?? null;
    },
    transform(code, id) {
      const file = rel(id);
      if (!/^src\/.*\.(ts|tsx)$/.test(file)) return null;
      let out = code;
      if (/^src\/i18n\/translations(\.[a-z]+)?\.ts$/.test(file)) out = stripMoneyLines(out);
      if (file === "src/lib/answers/answers.ts") out = iosHelpText(out);
      if (file !== "src/lib/native/authDeepLink.ts") out = foldIosChecks(out);
      return out === code ? null : { code: out, map: null };
    },
  };
}
