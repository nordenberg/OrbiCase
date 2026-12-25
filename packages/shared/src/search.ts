// Search results: the words, highlighting and a short excerpt (the matching itself is in the
// database, migration 0029). Pure functions, shared by web and app.

/** The words of a search, lowercased: "Offert, KUND!" → ["offert", "kund"]. */
export function searchTerms(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))];
}

/** At least two letters or digits: shorter searches are not sent (the database refuses them too). */
export const canSearch = (q: string) => searchTerms(q).join("").length >= 2;

export type TextPart = { text: string; hit: boolean };

/** Splits a text into parts, marking every occurrence of a search word (any case). */
export function highlight(text: string, terms: readonly string[]): TextPart[] {
  const words = terms.filter(Boolean).sort((a, b) => b.length - a.length);
  if (!words.length || !text) return text ? [{ text, hit: false }] : [];
  const lower = text.toLowerCase();
  const parts: TextPart[] = [];
  let i = 0, plain = 0;
  while (i < text.length) {
    const w = words.find((w) => lower.startsWith(w, i));
    if (w) {
      if (plain < i) parts.push({ text: text.slice(plain, i), hit: false });
      parts.push({ text: text.slice(i, i + w.length), hit: true });
      i += w.length;
      plain = i;
    } else {
      i++;
    }
  }
  if (plain < text.length) parts.push({ text: text.slice(plain), hit: false });
  return parts;
}

/**
 * About `max` characters around the first search word, cut at spaces, with … where text was
 * left out. Whitespace (line breaks too) becomes single spaces.
 */
export function excerpt(text: string, terms: readonly string[], max = 180): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const lower = flat.toLowerCase();
  const first = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), Infinity);
  let start = Number.isFinite(first) ? Math.max(0, first - Math.floor(max / 4)) : 0;
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    start = space >= 0 && space < (Number.isFinite(first) ? first : flat.length) ? space + 1 : start;
  }
  let end = Math.min(flat.length, start + max);
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    if (space > start) end = space;
  }
  return `${start > 0 ? "… " : ""}${flat.slice(start, end)}${end < flat.length ? " …" : ""}`;
}
