/** Types for scripts/ios-no-payments.mjs (iOS 1.9, App Store 2.5.19: no payment code in the iPhone app file). */
export declare const isIosTarget: () => boolean;
export declare const STUB_MODULES: Record<string, string>;
export declare const PAYMENT_WORDS: RegExp;
export declare const IOS_HELP_DROP_SLUGS: string[];
export declare const IOS_HELP_EDITS: Array<[string, string]>;
export declare function iosHelpText(code: string): string;
export declare function isMoneyLine(line: string): boolean;
export declare function foldIosChecks(code: string): string;
export declare function stripMoneyLines(code: string): string;
export declare function iosNoPaymentsPlugin(): {
  name: string;
  enforce: "pre";
  load: (id: string) => string | null;
  transform: (code: string, id: string) => { code: string; map: null } | null;
} | null;
