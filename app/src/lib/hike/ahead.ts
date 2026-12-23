/** The landmarks along a hike's line: what is coming up, and the notices for close and passed. */
import { locateOnLine, nearestOnLine, type Point3 } from '../map/profile';
import { compassPoint, pointReadout } from '../map/guidance';
import { haversineM } from '../map/snap';
import { otherSide, sideOfLine, type HikeProgress, type Side } from './progress';

export type NotableKind = 'viewpoint' | 'waterfall' | 'cave' | 'peak' | 'water' | 'junction' | 'gate';
export interface Candidate {
  id: string;
  name: string;
  kind: string;
  own: boolean;
  lon: number;
  lat: number;
}
/** `side` from aheadItems is as the line is drawn; nextAhead and notices give it as the hiker meets it. */
export interface AheadItem extends Candidate {
  alongM: number;
  offM: number;
  side: Side;
}

export const NEAR_ROUTE_M = 60;
export const NOTICE_NEAR_M = 50;
export const NOTICE_FAR_M = 150;
export const NOTICE_SPACING_M = 500;
/** Best first. 'own' stands for the app's own landmarks, of any kind; kinds not here come last. */
export const NOTICE_ORDER: string[] = [
  'own',
  'viewpoint',
  'waterfall',
  'cave',
  'peak',
  'water',
  'junction'
];
const SAME_PLACE_M = 30;
const PASSED_SHOWN_MS = 30_000;

export interface Pass {
  id: string;
  name: string;
  kind: string;
  at: number;
  alongM: number;
}
export interface NoticeState {
  shownIds: string[];
  lastNoticeAtWalkedM: number | null;
  passed: Pass[];
}
export type Notice =
  | { kind: 'close'; item: AheadItem; inM: number; text: string }
  | { kind: 'passed'; item: AheadItem; text: string; until: number }
  | { kind: 'passed-while-off'; items: AheadItem[]; text: string };

/** Where a landmark stands in NOTICE_ORDER, lower is better. The recorder's pocket alerts use it too. */
export const noticeRank = (c: Candidate): number => {
  const i = NOTICE_ORDER.indexOf(c.own ? 'own' : c.kind);
  return i === -1 ? NOTICE_ORDER.length : i;
};
const rank = noticeRank;

export function aheadItems(coords: Point3[], candidates: Candidate[]): AheadItem[] {
  const near: AheadItem[] = [];
  for (const c of candidates) {
    const p: [number, number] = [c.lon, c.lat];
    const nearest = nearestOnLine(coords, p);
    if (!nearest || nearest.distanceM > NEAR_ROUTE_M) continue;
    const { alongM } = locateOnLine(coords, p)!;
    near.push({ ...c, alongM, offM: nearest.distanceM, side: sideOfLine(coords, alongM, p) });
  }
  near.sort((a, b) => rank(a) - rank(b) || a.offM - b.offM);
  const kept: AheadItem[] = [];
  for (const item of near) {
    const twice = kept.some(
      (k) =>
        k.name.toLowerCase() === item.name.toLowerCase() &&
        haversineM([k.lon, k.lat], [item.lon, item.lat]) <= SAME_PLACE_M
    );
    if (!twice) kept.push(item);
  }
  return kept.sort((a, b) => a.alongM - b.alongM);
}

/** A free walk's landmarks: all of them, there being no line to be near. */
export function freeItems(candidates: Candidate[]): AheadItem[] {
  return candidates.map((c) => ({ ...c, alongM: 0, offM: 0, side: 'left' }));
}

/** The `n` items nearest `at`, within `withinM`, nearest first, with how far and which way. */
export function nearby(
  items: AheadItem[],
  at: [number, number],
  n = 3,
  withinM = 2000
): { item: AheadItem; metres: number; bearing: string }[] {
  return items
    .map((item) => ({ item, metres: haversineM(at, [item.lon, item.lat]) }))
    .filter((x) => x.metres <= withinM)
    .sort((a, b) => a.metres - b.metres)
    .slice(0, n)
    .map(({ item, metres }) => ({
      item,
      metres,
      bearing: compassPoint(pointReadout({ lon: at[0], lat: at[1] }, { lon: item.lon, lat: item.lat }).deg)
    }));
}

/** Every item still in front of the hiker, nearest first. */
function inFront(items: AheadItem[], p: HikeProgress): { item: AheadItem; inM: number }[] {
  const { alongM } = p;
  // On a loop whose way round is not yet known, nothing is known to be in front.
  if (alongM === null || p.netM != null) return [];
  if (p.phase !== 'back') {
    return items.filter((i) => i.alongM > alongM).map((item) => ({ item, inM: item.alongM - alongM }));
  }
  return items
    .filter((i) => i.alongM < alongM)
    .reverse()
    .map((i) => ({ item: asMet(i, p), inM: alongM - i.alongM }));
}

/** The item with its side as the hiker, going the way they now are, meets it. */
function asMet(item: AheadItem, p: HikeProgress): AheadItem {
  return p.phase === 'back' ? { ...item, side: otherSide(item.side) } : item;
}

export function nextAhead(
  items: AheadItem[],
  p: HikeProgress,
  n = 3
): { item: AheadItem; inM: number }[] {
  return inFront(items, p).slice(0, n);
}

/** The items the hiker went by between two steps, in the order met. */
export function crossedBetween(items: AheadItem[], prev: HikeProgress | null, next: HikeProgress): AheadItem[] {
  const from = prev?.alongM;
  const to = next.alongM;
  if (!prev || from == null || to === null) return [];
  if (next.phase !== 'back') return items.filter((i) => i.alongM > from && i.alongM <= to);
  // New ground first: the last of the way out, when the turn came between these two steps.
  const out = items.filter((i) => i.alongM > prev.furthestM && i.alongM <= next.furthestM);
  const turnedAt = prev.phase === 'back' ? from : next.furthestM;
  const home = items.filter((i) => i.alongM >= to && i.alongM < turnedAt && !out.includes(i));
  return [...out, ...home.reverse()];
}

function closeItem(
  state: NoticeState,
  items: AheadItem[],
  p: HikeProgress
): { item: AheadItem; inM: number } | null {
  if (p.off || (p.phase !== 'out' && p.phase !== 'back')) return null;
  const last = state.lastNoticeAtWalkedM;
  if (last !== null && p.doneM - last < NOTICE_SPACING_M) return null;
  const unshown = inFront(items, p).filter((c) => !state.shownIds.includes(c.item.id));
  // Held back when something better would fall in the same stretch.
  const best = unshown.filter(
    (c) =>
      c.inM >= NOTICE_NEAR_M &&
      c.inM <= NOTICE_FAR_M &&
      !unshown.some((o) => rank(o.item) < rank(c.item) && o.inM < c.inM + NOTICE_SPACING_M)
  );
  return best.sort((a, b) => rank(a.item) - rank(b.item))[0] ?? null;
}

/**
 * The notice for the way from `prev` to `next`, if any. Batched fixes: put every one through
 * stepProgress, then call this once with the progress from before the batch and after it. Every
 * item gone by is recorded in `passed`; only an announced one gets a 'passed' notice, and after a
 * burst junctions and gates are not named. `crossedAt` gives when an item was gone by, for a batch
 * whose fixes are older than `now`; without it (or for an item it does not know) that is `now`.
 */
export function stepNotices(
  state: NoticeState,
  items: AheadItem[],
  prev: HikeProgress | null,
  next: HikeProgress,
  now: number,
  opts: { burst: boolean; crossedAt?: (id: string) => number | undefined }
): { state: NoticeState; notice: Notice | null } {
  const fresh = crossedBetween(items, prev, next).filter((i) => !state.passed.some((p) => p.id === i.id));
  const passed = [
    ...state.passed,
    ...fresh.map(({ id, name, kind, alongM }) => ({ id, name, kind, at: opts.crossedAt?.(id) ?? now, alongM }))
  ];
  const after: NoticeState = { ...state, passed };

  if (opts.burst) {
    const named = fresh
      .filter((i) => i.kind !== 'junction' && i.kind !== 'gate')
      .map((i) => asMet(i, next));
    if (!named.length) return { state: after, notice: null };
    const text = `Passed while your screen was off: ${named.map((i) => i.name).join(', ')}`;
    return { state: after, notice: { kind: 'passed-while-off', items: named, text } };
  }
  const announced = fresh
    .filter((i) => state.shownIds.includes(i.id))
    .sort((a, b) => rank(a) - rank(b))[0];
  if (announced) {
    const item = asMet(announced, next);
    const text = `Passed ${item.name} · Read about it`;
    return { state: after, notice: { kind: 'passed', item, text, until: now + PASSED_SHOWN_MS } };
  }

  const close = closeItem(after, items, next);
  if (!close) return { state: after, notice: null };
  const { item, inM } = close;
  const text = `${item.name}, ${Math.round(inM / 10) * 10} m ahead, on your ${item.side}`;
  return {
    state: {
      ...after,
      shownIds: [...after.shownIds, item.id],
      lastNoticeAtWalkedM: next.doneM
    },
    notice: { kind: 'close', item, inM, text }
  };
}
