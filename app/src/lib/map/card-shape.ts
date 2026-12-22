/** Pure helpers that put a card's words into its shape: a short summary, the rest under headings. */
import type { CardSection, Chip } from './info-card';
import type { PlaceEntry } from './places';
import { summariseGrade } from '../data/grade';
import type { PlanStats } from '../data/plan';
import type { RouteEntry } from '../data/types';

/** About three lines of the panel. */
const SUMMARY_CHARS = 240;

/** A full stop after one of these does not end a sentence: 'St. James'. */
const ABBREVIATION = /(?<![\p{L}.])(St|Mt|c|e\.g|i\.e|No)\.$/u;

function paragraphsOf(text: string): string[] {
  return text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
}

export function sentencesOf(paragraph: string): string[] {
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

/** Where a guide's sentence about a time or a height gain stops being the figure itself. */
const TIME_END = /\.(?=\s|$)|[:;(]|\s+(?=(?:hugely\s+)?depend(?:ing|ant|ent)\b)/i;
const CLIMB_END = /\.(?=\s|$)|[:;(,]|\s+from\b/i;
/** A grade with no level to read is a chip only when it is this short. */
const GRADE_CHARS = 24;

function figure(text: string | null, end: RegExp): string | null {
  const lead = text?.replace(/^[.\s]+/, '').split(end)[0].trim();
  return lead && lead !== 'N/A' ? lead : null;
}

/**
 * A route's key facts, those it has: Distance, Climb, Time, Grade, Shape. `stats` measures the
 * drawn line (the chosen plan's on the route page); the guide's height gain stands in where the
 * line has no heights. The guide writes sentences, so a chip takes only the figure that leads one.
 */
export function routeChips(
  r: Pick<RouteEntry, 'grade' | 'time' | 'heightGain'> & { gradeSource?: RouteEntry['gradeSource']; shape?: string },
  stats?: Pick<PlanStats, 'distanceM' | 'ascentM'> | null
): Chip[] {
  const chips: Chip[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value) chips.push({ label, value });
  };
  add('Distance', stats ? `${(stats.distanceM / 1000).toFixed(1)} km` : null);
  // "≈": the elevation model is 30 m and the line follows simplified tile geometry.
  add('Climb', stats && stats.ascentM !== null ? `≈ ${Math.round(stats.ascentM)} m` : figure(r.heightGain, CLIMB_END));
  add('Time', figure(r.time, TIME_END));
  const { level, stars } = summariseGrade(r.grade);
  const grade = level ?? (r.grade && r.grade.length <= GRADE_CHARS ? r.grade : null);
  if (grade) {
    // "~": read from the guide's prose, not from a labelled field.
    chips.push({ label: 'Grade', value: r.gradeSource === 'prose' ? `${grade}~` : grade, ...(level && stars && { stars }) });
  }
  add('Shape', r.shape);
  return chips;
}
