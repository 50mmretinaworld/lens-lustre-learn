/** The issue editor's boxes ↔ the fields magazine_save takes (plan v3.3 §5.2). */
import { clampTrust } from "@/lib/trustNumbers";
import { cleanContents, contentsProblem, type ContentsRow } from "./describe";
import { slugProblem } from "./keys";
import type { IssueFields, MagazineIssue } from "./types";

export const LIMITS = { title: 120, label: 60, subtitle: 200, description: 5000, seoTitle: 120, seoDescription: 320, musicTitle: 120 } as const;

export interface IssueForm {
  title: string;
  issueNumber: string;
  issueLabel: string;
  slug: string;
  subtitle: string;
  description: string;
  readers: number;
  rating: number;
  ratingCount: number;
  contents: ContentsRow[];
  seoTitle: string;
  seoDescription: string;
  musicTitle: string;
  musicVolume: number;
}

export function emptyForm(): IssueForm {
  return {
    title: "", issueNumber: "", issueLabel: "", slug: "", subtitle: "", description: "",
    readers: 0, rating: 0, ratingCount: 0, contents: [], seoTitle: "", seoDescription: "", musicTitle: "", musicVolume: 0.5,
  };
}

export function formFromIssue(i: MagazineIssue): IssueForm {
  return {
    title: i.title, issueNumber: i.issue_number == null ? "" : String(i.issue_number), issueLabel: i.issue_label,
    slug: i.slug, subtitle: i.subtitle, description: i.description,
    readers: Number(i.admin_readers) || 0, rating: Number(i.admin_rating) || 0, ratingCount: Number(i.admin_rating_count) || 0,
    contents: Array.isArray(i.contents) ? i.contents.map((r) => ({ ...r })) : [],
    seoTitle: i.seo_title, seoDescription: i.seo_description,
    musicTitle: i.music_title, musicVolume: Number(i.music_volume ?? 0.5),
  };
}

/** The text fields to send (files are saved separately, right after their upload). */
export function fieldsFromForm(f: IssueForm, slugLocked: boolean): IssueFields {
  const t = clampTrust({ readers: f.readers, rating: f.rating, ratingCount: f.ratingCount });
  const num = f.issueNumber.trim();
  return {
    title: f.title.trim(),
    issue_number: num ? Math.trunc(Number(num)) : null,
    issue_label: f.issueLabel.trim(),
    ...(slugLocked ? {} : { slug: f.slug.trim().toLowerCase() }),
    subtitle: f.subtitle.trim(),
    description: f.description.trim(),
    admin_readers: t.readers,
    admin_rating: t.rating,
    admin_rating_count: t.ratingCount,
    contents: cleanContents(f.contents),
    seo_title: f.seoTitle.trim(),
    seo_description: f.seoDescription.trim(),
    music_title: f.musicTitle.trim(),
    music_volume: Math.min(1, Math.max(0, Math.round(f.musicVolume * 100) / 100)),
  };
}

/** Every box problem, in plain words; empty = can be saved. `pageCount` null = no pages yet. */
export function formProblems(f: IssueForm, pageCount: number | null, slugLocked: boolean): string[] {
  const out: string[] = [];
  const title = f.title.trim();
  if (!title) out.push("Title is empty.");
  else if (title.length > LIMITS.title) out.push(`Title can have at most ${LIMITS.title} characters.`);
  if (!slugLocked) {
    const p = slugProblem(f.slug.trim().toLowerCase());
    if (p) out.push(p);
  }
  const num = f.issueNumber.trim();
  if (num && !(/^\d+$/.test(num) && Number(num) >= 1 && Number(num) <= 100000)) out.push("Issue number must be a whole number from 1 to 100000.");
  if (f.issueLabel.trim().length > LIMITS.label) out.push(`Issue name can have at most ${LIMITS.label} characters.`);
  if (f.subtitle.trim().length > LIMITS.subtitle) out.push(`Subtitle can have at most ${LIMITS.subtitle} characters.`);
  if (!f.description.trim()) out.push("Description is required.");
  else if (f.description.trim().length > LIMITS.description) out.push(`Description can have at most ${LIMITS.description} characters.`);
  if (f.seoTitle.trim().length > LIMITS.seoTitle) out.push(`SEO title can have at most ${LIMITS.seoTitle} characters.`);
  if (f.seoDescription.trim().length > LIMITS.seoDescription) out.push(`SEO description can have at most ${LIMITS.seoDescription} characters.`);
  if (f.musicTitle.trim().length > LIMITS.musicTitle) out.push(`Music title can have at most ${LIMITS.musicTitle} characters.`);
  const c = contentsProblem(cleanContents(f.contents), pageCount);
  if (c) out.push(c);
  return out;
}
