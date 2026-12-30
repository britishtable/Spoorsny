/** The rules, with no browser in them: the day's round, points, the streak and the text to share. */
import type { ViewEntry } from '../content/types';
import { random, seedOf, shuffled } from './random';

export type Kind = 'name' | 'find';
export interface Question { id: string; kind: Kind }
/** 2: right. 1: right, with the names shown on the map. 0: wrong. */
export type Mark = 0 | 1 | 2;
export const ROUND = 5;
export const mark = (right: boolean, helped: boolean): Mark => (right ? (helped ? 1 : 2) : 0);
export const total = (marks: readonly Mark[]): number => marks.reduce<number>((a, b) => a + b, 0);

/** Day one of the daily round. Days are counted in local time: the round changes at your midnight. */
export const EPOCH = Date.UTC(2026, 11, 30);
export function dayNumber(now = new Date()): number {
  return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - EPOCH) / 86400000) + 1;
}

/** Item n of a list that is dealt out in a shuffled order, and shuffled afresh each time it runs out. */
function deal<T>(list: T[], n: number, name: string): T {
  const turn = Math.floor(n / list.length), at = ((n % list.length) + list.length) % list.length;
  return shuffled(list, random(seedOf(`${name} ${turn}`)))[at];
}
/**
 * The same five for everyone on a day: two easy, two middling, one hard. The third and the last
 * turn the question round: the peak is named and the player picks it out.
 */
export function dailyRound(views: ViewEntry[], day: number): Question[] {
  const picked: ViewEntry[] = [];
  const take = (level: number, each: number, k: number) => {
    const list = views.filter((v) => v.level === level), pool = list.length ? list : views;
    // Never the same peak twice in a round, which would give an answer away, nor the same lookout if it can be helped.
    for (const strict of [2, 1, 0]) for (let skip = 0; skip < pool.length; skip++) {
      const v = deal(pool, (day - 1) * each + k + skip * each, `level ${level}`);
      const clash = picked.some((p) => p.id === v.id || (strict > 0 && p.region === v.region && p.peak === v.peak) || (strict > 1 && p.region === v.region && (p.from === v.from || p.peak === v.from || p.from === v.peak)));
      if (!clash) { picked.push(v); return; }
    }
  };
  take(1, 2, 0); take(1, 2, 1); take(2, 2, 0); take(2, 2, 1); take(3, 1, 0);
  if (!picked[2].find && picked[3].find) [picked[2], picked[3]] = [picked[3], picked[2]];
  return picked.map((v, i) => ({ id: v.id, kind: (i === 2 || i === 4) && v.find ? 'find' : 'name' }));
}
/** Practice in one region: every view once, in an order of its own, about one in three turned round. */
export function practiceRound(views: ViewEntry[], region: string, seed: number): Question[] {
  const rnd = random(seed);
  return shuffled(views.filter((v) => v.region === region), rnd).map((v) => ({ id: v.id, kind: v.find && rnd() < 0.35 ? 'find' : 'name' }));
}
/** Days in a row with a finished round, ending today or yesterday. */
export function streak(done: (day: number) => boolean, today: number): number {
  let d = done(today) ? today : today - 1, n = 0;
  while (done(d)) { n++; d--; }
  return n;
}
const SQUARE = ['⬛', '🟨', '🟩'];
export const ADDRESS = 'https://spoorsny.app/games/skyline/';
/** A few lines to paste anywhere. No place is named, so nothing is given away. */
export function shareText(day: number, marks: readonly Mark[]): string {
  return [`Skyline #${day}: ${total(marks)} of ${ROUND * 2}`, marks.map((m) => SQUARE[m]).join(''), ADDRESS].join('\n');
}
const WINDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const wind = (bearing: number) => WINDS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
export const km = (d: number) => (d < 10 ? `${d.toFixed(1)} km` : `${Math.round(d)} km`);
export const metres = (m: number) => `${String(m).replace(/(\d)(?=\d{3}$)/, '$1\u00a0')}\u00a0m`;
/** Where to see a place on Spoorsny. The app opens on an area of its guide, and has no address for a single peak. */
export const spoorsnyLink = (area?: { id: string }) => `https://spoorsny.app/${area ? `?area=${encodeURIComponent(area.id)}` : ''}`;
