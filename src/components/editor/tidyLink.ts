/** A typed address gets https:// when it has none; anything that is not a web, mail, phone or site link is refused. */
export function tidyLink(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (/^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(t)) return t;
  if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(t)) return `mailto:${t}`;
  return /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t) ? `https://${t}` : null;
}
