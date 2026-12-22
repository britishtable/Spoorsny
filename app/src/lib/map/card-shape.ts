/** Pure helpers that put a card's words into its shape: a short summary, the rest under headings. */
import type { Card, CardSection, Chip } from './info-card';
import type { PlaceEntry } from './places';

/** About three lines of the panel. */
const SUMMARY_CHARS = 240;

/** A full stop after one of these does not end a sentence: 'St. James'. */
const ABBREVIATION = /(?<![\p{L}.])(St|Mt|c|e\.g|i\.e|No)\.$/u;

function paragraphsOf(text: string): string[] {
  return text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
}

function sentencesOf(paragraph: string): string[] {
  const out: string[] = [];
  for (const piece of paragraph.split(/(?<=[.!?])\s+(?=\p{Lu})/u)) {
    if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += ` ${piece}`;
    else out.push(piece);
  }
  return out;
}

/**
 * The first sentences of the first paragraph, and what is left as paragraphs. A sentence is never
 * cut: one that would take the summary past its length waits in the rest, unless it is the first.
 */
export function splitSummary(text: string, maxSentences = 2): { summary: string; rest: string[] } {
  const [first = '', ...others] = paragraphsOf(text);
  const sentences = sentencesOf(first);
  let taken = 1;
  while (taken < Math.min(maxSentences, sentences.length) && sentences.slice(0, taken + 1).join(' ').length <= SUMMARY_CHARS) taken++;
  const left = sentences.slice(taken).join(' ');
  return { summary: sentences.slice(0, taken).join(' '), rest: left ? [left, ...others] : others };
}

/** A headed section: an array as a list, a string as paragraphs; null with nothing to say. */
export function textSection(heading: string, text: string | string[] | undefined): CardSection | null {
  if (Array.isArray(text)) return text.length ? { heading, body: { type: 'list', items: text } } : null;
  const paragraphs = paragraphsOf(text ?? '');
  return paragraphs.length ? { heading, body: { type: 'text', paragraphs } } : null;
}

/** The hours for the month `now` is in: '08:00–19:00 today'. A range such as [9, 3] wraps the year. */
export function hoursToday(hours: PlaceEntry['hours'], now: Date): string | null {
  const month = now.getMonth() + 1;
  const h = hours?.find(({ months: [from, to] }) => (from <= to ? month >= from && month <= to : month >= from || month <= to));
  return h ? `${h.open}–${h.close} today` : null;
}

/** A place's key facts, those it has: Fee, Gates, Hours, Dogs, Bikes, Permit. */
export function placeChips(e: PlaceEntry, now: Date): Chip[] {
  const gates = e.gates?.length ?? 0;
  const facts: [string, string | null | undefined, Chip['tone']?][] = [
    ['Fee', e.fee?.chip],
    ['Gates', gates ? `${gates} ${gates === 1 ? 'gate' : 'gates'}` : null],
    ['Hours', hoursToday(e.hours, now)],
    ['Dogs', e.dogs],
    ['Bikes', e.bikes],
    ['Permit', e.permit, 'warn']
  ];
  return facts.flatMap(([label, value, tone]) => (value ? [{ label, value, ...(tone && { tone }) }] : []));
}

/**
 * A card that only has `text` and `lines`, in the shape: a summary and one folded 'More'. A warning
 * line stays in `lines`, where it is seen without opening anything.
 */
export function shapeFromPlain(c: Card): Card {
  if (c.summary || c.chips || c.sections) return c;
  const { text, lines = [], ...card } = c;
  const warnings = lines.filter((l) => l.tone === 'warn');
  const words = [text ?? '', ...lines.filter((l) => l.tone !== 'warn').map((l) => l.text)].join('\n');
  const { summary, rest } = splitSummary(words);
  if (!summary) return c;
  const more = textSection('More', rest.join('\n'));
  return { ...card, summary, ...(more && { sections: [more] }), ...(warnings.length && { lines: warnings }) };
}
