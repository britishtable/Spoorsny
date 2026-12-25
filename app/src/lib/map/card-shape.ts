/** Pure helpers that put a card's words into its shape: a short summary, the rest under headings. */
import type { CardSection, Chip } from './info-card';
import type { PlaceEntry } from './places';
import { summariseGrade } from '../data/grade';
import type { PlanStats } from '../data/plan';
import type { PublishedLength, RouteEntry, RouteLineStats } from '../data/types';
import { kmOf, lengthOf, publishedKm } from '../data/line-words';
import { wholeWalk } from '../data/whole-walk';
import type { RouteShape } from '../hike/shape';
import { estimatedTime, estimateNote } from '../data/estimate';
import { roughness } from './walking-time';
import { activeNoticesFor, noticeLabel, type Notice } from '../data/notices';

/** Three lines of the panel at 390 px wide, about 50 characters a line. */
const SUMMARY_CHARS = 140;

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

const SHAPE_WORDS: Record<RouteShape, string> = { loop: 'Loop', 'out-and-back': 'There and back', 'one-way': 'One way' };

/** A grade with no level to read is a chip only when it is this short. */
const GRADE_CHARS = 24;

/** Where a time starts to hedge: 'depending on route', '(provided no one freaks out)'. */
const HEDGE = /\s*(?:\((?=provided\b)|\b(?:hugely\s+)?depend(?:ing|ant|ent)\b)/i;
/** Where a guide's sentence about a height gain stops being the figure itself. */
const CLIMB_END = /\.(?=\s|$)|[:;(,]|\s+from\b/i;

const said = (text: string | null) => text?.replace(/^[.\s]+/, '').trim() ?? '';

/** The time, without its hedge unless what follows it names another figure or way. */
function timeOf(text: string | null): string | null {
  const time = said(text);
  const at = time.search(HEDGE);
  const short = at > 0 && !/\d|\bvia\b/i.test(time.slice(at)) ? time.slice(0, at).replace(/[,\s]+$/, '') : time;
  return short && short !== 'N/A' ? short : null;
}

/** The guide's height gain where it leads with one; '550m to 705m' and '200m at …' are altitudes. */
function gainOf(text: string | null): string | null {
  const lead = said(text).replace(/^approx\./i, 'approx').split(CLIMB_END)[0].trim();
  const figure = /^(?:(?:approx|~|\+\/-)\s*)?\d/i.test(lead) && !/\d\s*m?\s+(?:at\s|to\s+\d)/i.test(lead);
  return figure ? lead : null;
}

/**
 * A route's key facts, those it has: Distance, Climb, Time, Grade, Shape. `line` measures the
 * drawn line (the chosen plan's on the route page); a walk there and back is that line twice, and
 * its distance says so in place of a Shape. The guide's height gain outranks the computed
 * climb, which stands in only where the guide gives no figure. A line drawn in pieces says what its
 * length is of (its legs, "mapped", or its main line, with the side paths apart), and gives no
 * estimated time: the whole walk's is not known from it. A published length then goes first.
 */
export function routeChips(
  r: Pick<RouteEntry, 'grade' | 'time' | 'heightGain'> & {
    gradeSource?: RouteEntry['gradeSource'];
    shape?: RouteShape;
    publishedTime?: boolean;
    difficulty?: string | null;
    publishedLength?: PublishedLength;
  },
  line?: (Pick<PlanStats, 'distanceM' | 'ascentM'> & Pick<RouteLineStats, 'descentM' | 'pieces' | 'sideM'>) | null,
  // The route page leaves the estimate to RoutePlan once there is a plan, since a pick changes it.
  opts: { estimate?: boolean } = {}
): Chip[] {
  const chips: Chip[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value) chips.push({ label, value });
  };
  const whole = r.publishedLength;
  const stats = line && wholeWalk(line, r.shape);
  const back = !!stats && r.shape === 'out-and-back';
  if (whole) add('Distance', `${publishedKm(whole)} (${whole.by})`);
  if (stats) {
    if (whole) add('Mapped', kmOf(stats.distanceM + (stats.sideM ?? 0)));
    else add('Distance', kmOf(stats.distanceM, lengthOf({ pieces: stats.pieces, shape: r.shape })));
    if (!whole && stats.sideM) add('Side paths', kmOf(stats.sideM));
  }
  const mapped = stats?.pieces === 'apart' || (whole && stats) ? ' mapped' : '';
  // "≈": the elevation model is 30 m and the line follows simplified tile geometry.
  add('Climb', gainOf(r.heightGain) ?? (stats && stats.ascentM !== null ? `≈ ${Math.round(stats.ascentM)} m${mapped}` : null));
  add('Time', timeOf(r.time));
  // Only where no source gives a time (publishedTime, set by the data build): the app's own,
  // for the line as drawn, said as an estimate, never beside a guide's own time.
  const estimate = !r.time && r.publishedTime === false && stats && !stats.pieces && opts.estimate !== false
    ? estimatedTime(stats, roughness(r)) : null;
  if (estimate) chips.push({ label: 'Time', value: estimate, tone: 'muted', title: estimateNote(roughness(r), back) });
  const { level, stars } = summariseGrade(r.grade);
  const grade = level ?? (r.grade && r.grade.length <= GRADE_CHARS ? r.grade : null);
  if (grade) {
    // "~": read from the guide's prose, not from a labelled field.
    const prose = r.gradeSource === 'prose';
    chips.push({
      label: 'Grade',
      value: prose ? `${grade}~` : grade,
      ...(level && stars && { stars }),
      ...(prose && { title: 'Inferred from prose, not a labelled field' })
    });
  }
  add('Shape', r.shape && !back ? SHAPE_WORDS[r.shape] : null);
  return chips;
}

/**
 * A route's current closure or restriction from the notices the site publishes (notices.json), as
 * a warning chip by its own date, "may have changed" when old or undated. Advice, a guide's note and
 * a report stay on the route page, where each is said in full.
 */
export function noticeChips(notices: Notice[], routeId: string, today: Date = new Date()): Chip[] {
  const day = today.toISOString().slice(0, 10);
  return activeNoticesFor(notices, routeId, day)
    .filter((n) => n.kind === 'closed' || n.kind === 'restricted')
    .map((n) => ({ label: n.kind === 'closed' ? 'Closed' : 'Notice', value: noticeLabel(n, today), tone: 'warn' as const }));
}
