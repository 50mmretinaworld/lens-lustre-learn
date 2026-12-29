/**
 * PHOTOS FOR SALE THAT ARE STILL GOING UP (Owner order 29 Dec 2026: "Carry on + closed page").
 *
 * After Upload the photographer is free: other pages of the site, a closed tab, a closed phone. The file and the form
 * are kept on the device (the shared store, lib/upload/jobStore) before anything is sent, so they never fill in the
 * form twice. One job = one photo of the shop:
 *
 *   saved ─start─▶ photo made ('uploading') ─send─▶ arrived (the job is deleted)
 *     · where the browser can finish an upload alone (Chrome, Edge, Android) it gets the file and the site may close;
 *     · everywhere else this page sends it, on any page of the site, and goes on at the next visit;
 *     · a refusal by the server ─▶ failed: said on the card, with "Try again" and "Remove".
 *
 * One photo can never be made twice: a job asks the server what became of its photo before it sends again, and looks
 * for the photo a lost answer already made. This file only knows the steps; ./uploadDeps does the real talking.
 *
 * The card view (Card Design, 29 Dec 2026) travels with the job: set in the form, or changed while the file goes up, it
 * is kept on the device beside the file (CARD, its own record, so the steps never write over a newer view) and sent as
 * soon as the photo exists, again when the file has arrived if it did not go through. A small copy of the photo
 * (PREVIEW) lets My photos show the card before the server has made its preview.
 */
import type { PhotoDetails, PhotoStatus } from "./photos";
import type { CardAuto, CardView } from "./cardView";
import { backoffMs } from "@/lib/offline/outbox";
import { safeRandomUUID } from "@/lib/safeUuid";
import { idbUploadStore, memoryUploadStore, type UploadJobStore } from "@/lib/upload/jobStore";

export const MARKET_DB = "retina-market-uploads";
export const MARKET_MAX_ATTEMPTS = 12;
const FILE = "original";
const CARD = "card";
const PREVIEW = "preview";

/** The card of a photo on its way: `view` null = Auto; `usual` = remember this kind of view; `sent` = the server has it. */
export interface JobCard { view: CardView | null; auto: CardAuto | null; usual?: boolean; sent?: boolean }

export interface MarketJob {
  id: string;
  userId: string;
  createdAt: number;
  mime: string;
  bytes: number;
  details: PhotoDetails;
  category: string;
  /** The photo in the shop, once the server made it. */
  photoId: string | null;
  step: "send" | "failed";
  /** The file was on its way at least once: ask what became of it before sending again. */
  tried: boolean;
  /** The server was asked to make the photo at least once: look for it before asking again (the answer may be lost with the page). */
  asked?: boolean;
  /** The shop has the category. */
  catSet?: boolean;
  attempts: number;
  nextAt: number;
  lastError?: string;
}

/** The server said no: trying again without a change cannot help. */
export class UploadRefused extends Error {
  /** `over`: the photo itself is marked "could not use" in the shop, with its reason. Nothing is left to try. */
  constructor(message: string, public over = false) { super(message); }
}

/** Who carries the file right now. `other` = another window of the site; `wait` = nobody: no internet, or a pause before the next try. */
export type Carrier = "page" | "browser" | "other" | "wait";
export interface UploadView { job: MarketJob; pct: number; by: Carrier }

/** A browser that finishes an upload by itself (Background Fetch). */
export interface BrowserUploads {
  /** Hand the file over. false = this browser refused it. */
  start(job: MarketJob, file: Blob): Promise<boolean>;
  /** Is it still at work on this job? Calls `onProgress` (0–100) and, once it ended, `onEnd(arrived)`. */
  follow(jobId: string, onProgress: (pct: number) => void, onEnd: (arrived: boolean) => void): Promise<boolean>;
  stop(jobId: string): Promise<void>;
}

export interface MarketUploadDeps {
  start(job: MarketJob): Promise<string>;
  /** The photo a start whose answer was lost has made, if any. `taken` = photos of other jobs. */
  findStarted(job: MarketJob, taken: string[]): Promise<string | null>;
  /** null = the photo is gone (removed). */
  look(photoId: string): Promise<{ status: PhotoStatus; fail: string | null } | null>;
  /** Ask the server to check a file that may have arrived already. false = not there. */
  confirm(photoId: string): Promise<boolean>;
  send(job: MarketJob, file: Blob, onProgress: (pct: number) => void, signal: AbortSignal): Promise<void>;
  setCategory(photoId: string, category: string): Promise<void>;
  /** The card view (mp_photo_card). Never sends the photo to review again. */
  setCard(photoId: string, card: JobCard): Promise<void>;
  remove(photoId: string): Promise<void>;
  browser(): Promise<BrowserUploads | null>;
  online(): boolean;
  now(): number;
}

/* ── where jobs live: on the device; in memory when the device has no room ─────────────────────────────────────── */

let disk: UploadJobStore<MarketJob> | null | undefined;
let ram = memoryUploadStore<MarketJob>();
const onDisk = () => (disk === undefined ? (disk = idbUploadStore<MarketJob>(MARKET_DB)) : disk);

async function save(job: MarketJob, file: Blob, more: [string, Blob][] = []): Promise<void> {
  const d = onDisk();
  if (d) {
    try { await d.putFile(job.id, FILE, file); for (const [n, b] of more) await d.putFile(job.id, n, b); await d.putJob(job); return; }
    catch { await d.deleteFiles(job.id).catch(() => undefined); }
  }
  await ram.putFile(job.id, FILE, file);
  for (const [n, b] of more) await ram.putFile(job.id, n, b);
  await ram.putJob(job);
}
const storeOf = (id: string) => (ram.jobs.has(id) ? ram : onDisk() ?? ram);
async function all(): Promise<MarketJob[]> {
  const saved = await (onDisk()?.allJobs().catch(() => []) ?? []);
  return [...saved, ...(await ram.allJobs())];
}
async function drop(id: string): Promise<void> {
  const s = storeOf(id);
  await s.deleteJob(id);
  await s.deleteFiles(id);
}

/* ── the card view of a job ────────────────────────────────────────────────────────────────────────────────────── */

const blobText = (b: Blob) => (typeof b.text === "function" ? b.text() : new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => no(r.error);
  r.readAsText(b);
}));
const cardBlob = (c: JobCard) => new Blob([JSON.stringify(c)], { type: "application/json" });
async function readCard(id: string): Promise<JobCard | null> {
  try { const b = await storeOf(id).getFile(id, CARD); return b ? (JSON.parse(await blobText(b)) as JobCard) : null; } catch { return null; }
}
const unsent = (c: JobCard) => JSON.stringify({ ...c, sent: undefined });

/** The card to the server once the photo exists. Never throws: the next step tries again. */
async function sendCard(job: MarketJob, d: Pick<MarketUploadDeps, "setCard">): Promise<void> {
  if (!job.photoId) return;
  const c = await readCard(job.id);
  if (!c || c.sent) return;
  try {
    await d.setCard(job.photoId, c);
    const now = await readCard(job.id);              // changed again meanwhile: that one still has to go
    if (now && unsent(now) === unsent(c)) await storeOf(job.id).putFile(job.id, CARD, cardBlob({ ...c, sent: true }));
  } catch { /* kept on the device; sent with the next step */ }
}

/** The card a photo on its way has now (null = none set, Auto). */
export const marketUploadCard = (jobId: string) => readCard(jobId);
/** The small copy of a photo on its way, for its card in My photos. */
export async function marketUploadPreview(jobId: string): Promise<Blob | null> {
  try { return await storeOf(jobId).getFile(jobId, PREVIEW); } catch { return null; }
}

/**
 * The photographer changed the card of a photo that is still going up. Kept on the device and sent at once when the
 * photo exists. false = no such job any more (the file has arrived): save it on the photo itself.
 */
export async function setMarketUploadCard(jobId: string, card: Omit<JobCard, "sent">, d: Pick<MarketUploadDeps, "setCard">): Promise<boolean> {
  const s = storeOf(jobId);
  const job = (await s.allJobs()).find((j) => j.id === jobId);
  if (!job) return false;
  const old = await readCard(jobId);
  await s.putFile(jobId, CARD, cardBlob({ ...card, auto: card.auto ?? old?.auto ?? null }));
  await sendCard(job, d);
  return true;
}

/* ── what the screen sees ──────────────────────────────────────────────────────────────────────────────────────── */

export type MarketUploadEvent = { type: "changed" } | { type: "arrived" | "failed"; job: MarketJob };
const listeners = new Set<(e: MarketUploadEvent) => void>();
export function subscribeMarketUploads(fn: (e: MarketUploadEvent) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
function emit(e: MarketUploadEvent) { listeners.forEach((l) => { try { l(e); } catch { /* never break the runner */ } }); }

const live = new Map<string, { pct: number; by: Carrier }>();
function show(id: string, by: Carrier, pct: number) {
  const was = live.get(id);
  if (was && was.by === by && was.pct === pct) return;
  live.set(id, { by, pct });
  emit({ type: "changed" });
}

export async function marketUploads(userId: string): Promise<UploadView[]> {
  return (await all()).filter((j) => j.userId === userId).sort((a, b) => b.createdAt - a.createdAt)
    .map((job) => ({ job, ...(live.get(job.id) ?? { pct: 0, by: "wait" as const }) }));
}

/** Would closing the site now stop an upload? (The browser's "Leave site?" question.) */
export function closingStopsUpload(): boolean {
  return [...live.values()].some((v) => v.by === "page");
}

/* ── the steps ─────────────────────────────────────────────────────────────────────────────────────────────────── */

const running = new Map<string, AbortController>();
/** Jobs the browser failed to carry on this visit: this page sends them. */
const noBrowser = new Set<string>();

/** One window of the site at a time works on a job. false = another one does. */
async function alone(id: string, work: () => Promise<void>): Promise<boolean> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks) { await work(); return true; }
  return locks.request(`market-upload-${id}`, { ifAvailable: true }, async (l) => { if (!l) return false; await work(); return true; });
}

async function arrived(job: MarketJob, d: MarketUploadDeps): Promise<void> {
  if (job.category && !job.catSet) await d.setCategory(job.photoId!, job.category).catch(() => undefined); // the page closed before it was set
  await sendCard(job, d);
  live.delete(job.id);
  await drop(job.id);
  emit({ type: "arrived", job });
}

/** Make the photo in the shop, unless this job already has one. */
async function ensurePhoto(job: MarketJob, d: MarketUploadDeps, keep: (j: MarketJob) => Promise<void>): Promise<string> {
  if (job.photoId) return job.photoId;
  const taken = (await all()).flatMap((j) => (j.photoId ? [j.photoId] : []));
  const again = job.attempts > 0 || !!job.asked;
  if (!job.asked) { job.asked = true; await keep(job); }
  job.photoId = (again ? await d.findStarted(job, taken) : null) ?? await d.start(job);
  await keep(job);
  if (job.category) {
    try { await d.setCategory(job.photoId, job.category); job.catSet = true; await keep(job); } catch { /* asked again when the file has arrived; it can still be picked under Edit */ }
  }
  await sendCard(job, d);
  return job.photoId;
}

async function advance(id: string, d: MarketUploadDeps, signal: AbortSignal): Promise<void> {
  const s = storeOf(id);
  const found = (await s.allJobs()).find((j) => j.id === id);
  if (!found) { if (live.delete(id)) emit({ type: "changed" }); return; }   // another window finished it
  if (found.step === "failed") return;
  const job = found;
  const keep = async (j: MarketJob) => { if (!signal.aborted) await s.putJob(j); };
  const browser = noBrowser.has(id) ? null : await d.browser();
  const follow = () => browser!.follow(id, (pct) => { if (!signal.aborted) show(id, "browser", pct); }, (ok) => {
    if (!ok) noBrowser.add(id);
    show(id, "wait", live.get(id)?.pct ?? 0);
    void runMarketUpload(id, d);
  });
  try {
    if (browser && job.tried && await follow()) return;
    if (!d.online()) { show(id, "wait", 0); return; }
    show(id, "page", live.get(id)?.pct ?? 0);

    if (job.tried && job.photoId) {
      const p = await d.look(job.photoId);
      if (!p || p.status === "removed") { live.delete(id); await drop(id); emit({ type: "changed" }); return; }
      if (p.status === "failed" && p.fail === "abandoned") {      // kept waiting over a day: a fresh photo, same form
        await d.remove(job.photoId).catch(() => undefined);
        job.photoId = null; job.tried = false; job.attempts = 0;
        await keep(job);
      } else if (p.status !== "uploading" || await d.confirm(job.photoId)) { await arrived(job, d); return; }
    }
    await ensurePhoto(job, d, keep);
    if (signal.aborted) return;
    const file = await s.getFile(id, FILE);
    if (!file) throw new UploadRefused("The photo is no longer on this device. Please upload it again.");
    job.tried = true;
    await keep(job);

    if (browser && await browser.start(job, file)) {
      show(id, "browser", 0);
      if (await follow()) return;
    }
    show(id, "page", 0);
    await d.send(job, file, (pct) => { if (!signal.aborted) show(id, "page", pct); }, signal);
    if (!signal.aborted) await arrived(job, d);
  } catch (e) {
    if (signal.aborted) return;
    const attempts = job.attempts + 1;
    if (e instanceof UploadRefused && e.over) { live.delete(id); await drop(id); emit({ type: "failed", job: { ...job, lastError: e.message } }); return; }
    const refused = e instanceof UploadRefused || attempts >= MARKET_MAX_ATTEMPTS;
    const next: MarketJob = { ...job, attempts, lastError: e instanceof Error ? e.message : String(e),
      ...(refused ? { step: "failed" as const } : { nextAt: d.now() + backoffMs(attempts) }) };
    await keep(next);
    live.set(id, { by: "wait", pct: 0 });
    emit(refused ? { type: "failed", job: next } : { type: "changed" });
  }
}

/** Work on one job now, if nobody does. Never throws. */
export async function runMarketUpload(id: string, d: MarketUploadDeps): Promise<void> {
  if (running.has(id)) return;
  const stop = new AbortController();
  running.set(id, stop);
  try { if (!await alone(id, () => advance(id, d, stop.signal))) show(id, "other", 0); }
  catch { /* the store could not be read: the next tick tries again */ }
  finally { if (running.get(id) === stop) running.delete(id); }
}

/** Every job of this member that is due, one after the other (site opened, back online, a tick). */
export async function runMarketUploads(userId: string, d: MarketUploadDeps): Promise<void> {
  for (const { job, by } of (await marketUploads(userId)).reverse()) {
    if (job.step === "send" && (by === "wait" || by === "other") && job.nextAt <= d.now()) await runMarketUpload(job.id, d);
  }
}

/** `card` = the view set in the form; `preview` = a small copy of the photo for its card while it goes up. */
export interface NewUpload { userId: string; file: File; details: PhotoDetails; category: string; card?: Omit<JobCard, "sent"> | null; preview?: Blob | null }

/** Keep the file and the form of one photo on the device. No tick may take the job before its photo is made. */
async function keepNew(n: NewUpload, d: MarketUploadDeps): Promise<MarketJob> {
  const job: MarketJob = {
    id: safeRandomUUID(), userId: n.userId, createdAt: d.now(), mime: n.file.type, bytes: n.file.size, details: n.details,
    category: n.category, photoId: null, step: "send", tried: false, attempts: 0, nextAt: 0,
  };
  running.set(job.id, new AbortController());
  live.set(job.id, { by: "page", pct: 0 });
  try {
    await save(job, n.file, [...(n.card ? [[CARD, cardBlob(n.card)] as [string, Blob]] : []), ...(n.preview ? [[PREVIEW, n.preview] as [string, Blob]] : [])]);
  } catch (e) { running.delete(job.id); live.delete(job.id); throw e; }
  return job;
}

/** Make the photo of a kept job and let go: the sending runs on its own. */
async function beginNew(job: MarketJob, d: MarketUploadDeps): Promise<MarketJob> {
  try {
    if (d.online()) await ensurePhoto(job, d, (j) => storeOf(j.id).putJob(j));
  } catch (e) {
    if (e instanceof UploadRefused) { live.delete(job.id); await drop(job.id); throw e; }
    job.attempts = 1;
    await storeOf(job.id).putJob(job).catch(() => undefined);
  } finally { running.delete(job.id); }
  emit({ type: "changed" });
  void runMarketUpload(job.id, d);
  return job;
}

/**
 * The Upload button. Keeps the file and the form, makes the photo, and lets go: the sending runs on its own.
 * Throws only when the server refused the details (the form stays filled in and says why). No internet is no error.
 */
export async function addMarketUpload(n: NewUpload, d: MarketUploadDeps): Promise<MarketJob> {
  return beginNew(await keepNew(n, d), d);
}

/**
 * Many photos with one press. EVERY file is kept on the device first, so a photographer who leaves at once loses none:
 * what had no time to start goes on at the next visit. Then the photos are made, a few at a time. One answer per photo,
 * in the same order.
 */
export async function addMarketUploads(list: NewUpload[], d: MarketUploadDeps): Promise<({ job: MarketJob } | { error: unknown })[]> {
  const kept: ({ job: MarketJob } | { error: unknown })[] = [];
  for (const n of list) kept.push(await keepNew(n, d).then((job) => ({ job }), (error: unknown) => ({ error })));
  let next = 0;
  const worker = async () => {
    while (next < kept.length) {
      const i = next++, k = kept[i];
      if ("job" in k) kept[i] = await beginNew(k.job, d).then((job) => ({ job }), (error: unknown) => ({ error }));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return kept;
}

export async function retryMarketUpload(id: string, d: MarketUploadDeps): Promise<void> {
  const s = storeOf(id);
  const job = (await s.allJobs()).find((j) => j.id === id);
  if (!job) return;
  await s.putJob({ ...job, step: "send", attempts: 1, nextAt: 0, lastError: undefined });
  live.delete(id);
  emit({ type: "changed" });
  await runMarketUpload(id, d);
}

/** Stop sending and forget the file (the photo was removed). */
export async function cancelMarketUpload(id: string, d: Pick<MarketUploadDeps, "browser">): Promise<void> {
  running.get(id)?.abort();
  running.delete(id);
  live.delete(id);
  await drop(id);
  emit({ type: "changed" });
  await (await d.browser().catch(() => null))?.stop(id).catch(() => undefined);
}

/** Sign-out: files waiting to go up belong to the departing member alone. */
export async function clearMarketUploads(): Promise<boolean> {
  running.forEach((c) => c.abort());
  running.clear();
  live.clear();
  noBrowser.clear();
  await ram.clear();
  try { await onDisk()?.clear(); return true; } catch { return false; }
}

export function __resetMarketUploads(store?: UploadJobStore<MarketJob> | null) {
  running.clear(); live.clear(); noBrowser.clear(); listeners.clear(); ram = memoryUploadStore<MarketJob>(); disk = store;
}
