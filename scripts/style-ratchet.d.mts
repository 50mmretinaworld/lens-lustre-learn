/** Types for scripts/style-ratchet.mjs. */
export type Kind = "caps" | "sharp" | "handBtn" | "tiny";
export type Counts = Record<Kind, number>;
export type Diff = { file: string; kind: Kind; now: number; allowed: number };
export declare const KINDS: readonly Kind[];
export declare const BASELINE_FILE: string;
export declare function stripComments(src: string): string;
export declare function scanSource(src: string): Counts;
export declare function listFiles(root: string): string[];
export declare function scanTree(root: string): Record<string, Counts>;
export declare function readBaseline(root: string): Record<string, Counts>;
export declare function compare(current: Record<string, Counts>, baseline: Record<string, Counts>): { up: Diff[]; down: Diff[] };
export declare function totals(map: Record<string, Counts>): Counts & { files: number };
