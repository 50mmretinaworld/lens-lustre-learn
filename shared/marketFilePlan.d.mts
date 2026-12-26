/** Types of marketFilePlan.mjs (used by the preview job in Node and by the download Function). */
export interface PlanEdit {
  at: number;
  cut: number;
  put?: string;
  fill?: number;
  w?: "gps" | "nogps";
  no?: number[];
  crc?: true;
}
export interface FilePlan { v: 1; size: number; gps: boolean; edits: PlanEdit[] }
export const LICENCE_WIDTH: number;
export const CHECK_URL: string;
export class PlanError extends Error { constructor(code: string, message: string); code: string }
export function toBase64(b: Uint8Array): string;
export function fromBase64(s: string): Uint8Array;
export function crc32(b: Uint8Array, from?: number, to?: number): number;
export function planFile(bytes: Uint8Array, mime: string, inflate: (b: Uint8Array) => Uint8Array): FilePlan;
export function createPatcher(plan: FilePlan, opts: { gps: boolean; licence: string; fileSize: number }): {
  size: number;
  push(chunk: Uint8Array): Uint8Array[];
  end(): Uint8Array[];
};
export function applyPlan(bytes: Uint8Array, plan: FilePlan, opts: { gps: boolean; licence: string }): Uint8Array;
