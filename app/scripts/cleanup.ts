/**
 * What the scrape of the guide left in its text that is not the guide's words: the captions of its
 * embedded slideshows and photos, the slideshow's instructions, its pages' title suffixes and words
 * run together. Generic rules, applied by the transform, so data/routes.json stays as scraped.
 *
 * A guide page's text comes as lines: a link or a photo caption breaks a line, a sentence may run
 * over several. A caption is a short line with no closing punctuation. Captions are dropped only
 * where something else says they are captions (a slideshow beside them, or the page's own title), so
 * a real sentence that lacks its full stop is kept.
 */

/** "Platteklip Gorge - Table Mountain Hiking Guide" → "Platteklip Gorge"; "CorridorFace" → "Corridor Face". */
export function cleanTitle(title: string): string {
  return title
    .replace(/[\u00a0\s]+/g, ' ')
    .replace(/\s+-\s+[A-Z][\w ]*\b(Hiking|Scrambling|Climbing|Walking) Guide$/, '')
    // Two words the scrape ran together across a line break: two lower-case letters then a capital
    // that starts a word (so "McGregor" and "DeVilliers" stay).
    .replace(/(?<=[a-z]{2})(?=[A-Z][a-z]{2})/g, ' ')
    .replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
    .replace(/ {2,}/g, ' ')
    .trim();
}

const SLIDESHOW = /^\s*(MM[\s-]|If the slide ?show does not|.*click (on )?the 3 vertical dots)/i;
const LINK = /^\s*(https?:|www\.|photos\.app)/i;
const CLOSED = /[.!?;:)\]]\s*$/;
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'at', 'in', 'on', 'from', 'via', 'route', 'mm', 'table', 'mountain', 'guide']);

/** A height, a distance or a time: a figure of the guide's, never a caption. */
const FIGURE = /\d\s*(m|km|hrs?|hours?|mins?|minutes?)\b/i;

/** A list of names run through with commas: a sentence that lacks its full stop ("views over A, B, C and D"). */
const LIST = /,.*,/;

/** A short line with no closing punctuation that is not a link, a figure or a list: what a caption looks like. */
const captionLike = (line: string) =>
  line.trim().length <= 100 && !CLOSED.test(line) && !LINK.test(line) && !FIGURE.test(line) && !LIST.test(line);

const tokens = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['\u2019]/g, '')
    .split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t));

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}
/** Two spellings of one word: the guide spells its own names several ways ("Llandundo", "Nordhoek"). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5)) return true;
  const x = bigrams(a), y = bigrams(b);
  const hits = x.filter((g) => y.includes(g)).length;
  return x.length + y.length > 0 && (2 * hits) / (x.length + y.length) >= 0.7;
}

/** A line that only names the page: most of its words are the title's. Empty of words counts too. */
function titleLike(line: string, title: string): boolean {
  if (!captionLike(line)) return false;
  const words = tokens(line);
  if (words.length === 0) return true;
  const own = [...tokens(title), ...tokens(cleanTitle(title))];
  return words.filter((w) => own.some((t) => sameWord(w, t))).length / words.length >= 0.6;
}

/**
 * One section's text (or the whole description) without the scrape's leftovers. `whole` lets the
 * title take the whole text: true for the page's untitled head section, which repeats the title.
 */
export function cleanBody(body: string, title: string, whole = false): string {
  const lines = body.split('\n');
  const drop = new Set<number>();
  // A slideshow's caption line and instructions, and the photo captions on either side of them.
  for (let i = 0; i < lines.length; i++) {
    if (!SLIDESHOW.test(lines[i])) continue;
    drop.add(i);
    for (let j = i - 1; j >= 0 && (drop.has(j) || captionLike(lines[j])); j--) drop.add(j);
    let k = i + 1;
    while (k < lines.length && (SLIDESHOW.test(lines[k]) || captionLike(lines[k]))) k++;
    if (k === lines.length) for (let j = i + 1; j < k; j++) drop.add(j);
  }
  let kept = lines.filter((_, i) => !drop.has(i)).filter((l) => l.trim() !== '');
  // The heading of the guide's figures, run onto the end of its overview.
  while (kept.length > 1 && kept[kept.length - 1].trim().toLowerCase() === 'key statistics') kept.pop();
  // The page's own title, standing alone at the end: a caption, where a sentence ends before it.
  let end = kept.length;
  while (end > 0 && titleLike(kept[end - 1], title)) end--;
  if (end < kept.length && (end === 0 ? whole : CLOSED.test(kept[end - 1]))) kept = kept.slice(0, end);
  return kept.join('\n').trim();
}

/**
 * Every section cleaned; one left empty is dropped. A titled section is never emptied of its own
 * words: its heading says what its short lines are ("Warning signs on this route": where they
 * stand), so only its slideshow lines go.
 */
export function cleanSections(sections: Record<string, string>, title: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [heading, body] of Object.entries(sections)) {
    let clean = cleanBody(body, title, heading === '');
    if (!clean && heading) clean = body.split('\n').filter((l) => l.trim() && !SLIDESHOW.test(l)).join('\n').trim();
    if (clean) out[heading] = clean;
  }
  return out;
}
