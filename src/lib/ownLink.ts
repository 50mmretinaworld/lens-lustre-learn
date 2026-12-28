/**
 * IS THIS LINK OURS? — the one rule for links inside an article (editor, link check, reader).
 *
 * The live address counts as ours on every lane: an article written for the live site keeps working links on the test site
 * too, and opens them in the page instead of a new tab.
 */
import { SITE_HOST } from "@/lib/env";

const OWN = /^(?:https?:\/\/(?:www\.)?50mmretina\.com(?=[/?#]|$))?((?:\/(?!\/)|[?#]).*)?$/i;

/** The path on this site ("/journal/x") when the link is one of ours, else null. An address alone is "/". */
export function ownPath(url: string): string | null {
  const here = `https://${SITE_HOST}`;
  const rest = url.startsWith(here) && /^(?:[/?#]|$)/.test(url.slice(here.length)) ? url.slice(here.length) || "/" : url;
  if (!rest) return null;
  const m = OWN.exec(rest);
  return m ? m[1] ?? "/" : null;
}

export const isOwnLink = (url: string): boolean => ownPath(url) !== null;
