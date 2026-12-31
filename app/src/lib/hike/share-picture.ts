/**
 * What the picture of a hike may show. The picture leaves the app, so a hike that hides its ends is
 * drawn from the server's answer only: the line cut at the hidden zones, the distance and climb for that part,
 * and the whole hike's time from start to finish, as friends get it. The phone's own cut (hide-ends.ts) is a plain circle around each end, which gives
 * its centre away, so it is never drawn here.
 *
 * Without that answer the picture has the name and day and nothing else. The phone's whole distance or climb
 * would not be safe even with no line beside it: anyone who can open the hike has the line and those figures for
 * the part shown, and the difference is how long the hidden parts are together. The time is the whole hike's
 * either way: it says roughly the same, and is shown because it is the hike's true time. Whether others get
 * the whole distance and climb too is one switch on the server (hike/FiguresOthersSee.java); change the
 * words in pictureNote with it.
 */
import { get } from 'svelte/store';
import { session } from '../account/session';
import type { components } from '../api/schema';
import type { Hike } from '../data/types';
import { ask, FriendsError } from '../friends/friends';
import { figures } from '../friends/hikes';
import type { Chip } from '../map/info-card';
import type { ShareCardInput } from './share-image';
import type { MeasuredSummary } from './summary';
import { formatDuration } from '../map/trip-progress';
import { samePart } from '../tracks/part';
import { summaryChips, summaryNow } from './summary-view';

type WithoutEnds = Omit<components['schemas']['HikeWithoutEnds'], 'line'> & { line: [number, number][][] | null };

/** The server's answer, or why there is nothing of the walk to show. */
export type Cut = WithoutEnds | 'signed-out' | 'not-sent' | 'unreachable' | 'all-hidden';

export type Picture = Pick<ShareCardInput, 'distance' | 'climb' | 'time' | 'shape' | 'note'>;

const ANSWER_MS = 8_000;

/** Whether the hike has a recorded line whose ends are to be hidden. */
export function hidesEnds(hike: Hike, s: MeasuredSummary): boolean {
  return hike.hideEnds && (hike.line !== null || s.shape.length > 0 || s.actual.distanceM !== null);
}

/** Asks the server for the hike without its ends. Never throws, and gives up on a weak signal. */
export async function cutOf(hike: Hike): Promise<Cut> {
  if (!get(session)) return 'signed-out';
  // Nor its marks, whatever else of it is there: the line there is then of another part.
  if (hike.pending || hike.line?.partWaiting) return 'not-sent';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = (await Promise.race([
      ask((c) => c.GET('/api/v1/hikes/{id}/without-ends', { params: { path: { id: hike.id } } })),
      new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('No answer')), ANSWER_MS)))
    ])) as WithoutEnds;
    return answer.line?.length ? answer : 'all-hidden';
  } catch (e) {
    return e instanceof FriendsError && e.status === 404 ? 'not-sent' : 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}

const figuresOf = (chips: Chip[]) => {
  const of = (label: string) => chips.find((c) => c.label === label)?.value ?? '';
  return { distance: of('Distance'), climb: of('Climb'), time: of('Time') };
};

/** The line and figures for the picture. `cut` is asked for only when hidesEnds says so. A summary of another part than the hike is now gives no line. */
export function pictureOf(hike: Hike, summary: MeasuredSummary, cut: Cut | null): Picture {
  const s = samePart(summary.part, hike.line?.part) ? summary : (summaryNow(hike, null) ?? { ...summary, shape: [] });
  if (hidesEnds(hike, s)) {
    if (cut === null || typeof cut === 'string') return { distance: '', climb: '', time: '', shape: [], note: '' };
    return { ...figuresOf(figures(cut)), shape: cut.line ?? [], note: 'Start and end not shown' };
  }
  // On no route, a plan is a line of the hiker's own: with the ends hidden its length is not told.
  const ownPlan = hike.hideEnds && hike.routeId === null;
  // The time others are shown is from start to finish, never the time moving.
  const time = s.actual.elapsedS > 0 ? formatDuration(s.actual.elapsedS) : '';
  return { ...figuresOf(summaryChips(ownPlan ? { ...s, planned: null } : s)), time, shape: s.shape, note: '' };
}

const ONLY = 'The picture shows only the name and day, because';
const FROM_ACCOUNT = `${ONLY} its line without the start and end comes from your account and`;

/** One sentence beside Share on what the picture leaves out. */
export function pictureNote(cut: Cut): string {
  switch (cut) {
    case 'signed-out': return `${FROM_ACCOUNT} you're not signed in.`;
    case 'not-sent': return `${FROM_ACCOUNT} this hike isn't there yet.`;
    case 'unreachable': return `${FROM_ACCOUNT} we can't reach it right now.`;
    case 'all-hidden': return `${ONLY} the whole walk is close to where it starts or ends.`;
    default: return 'The picture leaves out the start and end, and its distance and climb are for the part it shows. The time is for the whole hike.';
  }
}
