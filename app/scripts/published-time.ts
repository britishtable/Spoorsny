/**
 * Whether anything the app shows for a route gives a walking time: the guide's time field, a
 * section headed Time, a time in the write-up, or the managing body's or club's trail note. The
 * route page shows Naismith's estimate only where none does (app/src/lib/data/estimate.ts): an
 * estimate beside a published time would contradict it, and on a long route understate it.
 */
import type { TrailNote } from '../src/lib/map/trail-notes';

const NUM = String.raw`\d+(?:[.,]\d+)?\s*½?|½`;
const WORD = 'an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const DURATION = new RegExp(
  [
    // "6 hrs", "2-4 hours", "1½ hours", "30 to 45 minutes", "3 h"
    String.raw`(?:^|[^\w])(?:${NUM})\s*(?:(?:-|–|to)\s*(?:${NUM})\s*)?(?:hours?|hrs?|h|minutes?|mins?)\b`,
    // "1h30"
    String.raw`\b\d+\s*h\s*\d{2}\b`,
    // "an hour", "four and a half hours", "half an hour"
    String.raw`\b(?:(?:${WORD})(?:\s+and\s+a\s+half)?|half\s+an?)\s+(?:hours?|hrs?)\b`,
    // A time given in days: "a day trip", "a strenuous day", "the first day", "a morning or afternoon"
    String.raw`\b(?:full|half|long|strenuous)[\s-]day\b|\ba day (?:trip|walk|hike|outing)\b`,
    String.raw`\b(?:first|second|third|fourth|fifth|last) day\b|\b(?:two|three|four|five|\d+)[\s-]days?\b`,
    String.raw`\ba morning or (?:an )?afternoon\b`
  ].join('|'),
  'i'
);

export function mentionsDuration(text: string): boolean {
  return DURATION.test(text);
}

interface Timed {
  time: string | null;
  sections: Record<string, string>;
  description: string;
  trail?: { osmRelation?: number | null; osmWay?: number | null; sourceText?: string | null; notes?: { text: string }[] };
  publishedTime?: boolean;
}

/** Sets `publishedTime` on every route; `notes` are every region's trail notes together. */
export function withPublishedTime(content: Timed[], notes: TrailNote[]): void {
  const byRelation = new Map(notes.filter((n) => n.osmRelation != null).map((n) => [n.osmRelation, n.text]));
  const byWay = new Map(notes.filter((n) => n.osmWay != null).map((n) => [n.osmWay, n.text]));
  for (const r of content) {
    const note =
      r.trail?.osmRelation != null ? byRelation.get(r.trail.osmRelation)
      : r.trail?.osmWay != null ? byWay.get(r.trail.osmWay) : undefined;
    r.publishedTime =
      !!r.time ||
      Object.keys(r.sections).some((h) => /^\s*time\b/i.test(h)) ||
      Object.values(r.sections).some(mentionsDuration) ||
      mentionsDuration(r.description) ||
      (!!note && mentionsDuration(note)) ||
      mentionsDuration(r.trail?.sourceText ?? '') ||
      (r.trail?.notes ?? []).some((n) => mentionsDuration(n.text));
  }
}
