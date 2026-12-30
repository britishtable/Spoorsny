import { writable, get } from 'svelte/store';
import type { Grade } from '../engine/golf';

/** What this browser remembers. Nothing leaves it: there is no account and no server. */
export interface HoleBest { min: number; grade: Grade; pins: [number, number][] }
export interface WeekBest { min: number; grade: Grade }
export interface DailyDay { tries: { min: number | null; grade: Grade | null }[]; best: number | null; done: boolean }
export interface Progress {
  best: Record<string, HoleBest>;
  daily: Record<number, DailyDay>;
  /** The best walk on each hole of each week's course, kept apart from the hole's best of all time. */
  weekly: Record<number, Record<string, WeekBest>>;
  seenHowTo: boolean;
  sound: boolean;
}

const KEY = 'spoorsny-contour-golf-v1';
const empty = (): Progress => ({ best: {}, daily: {}, weekly: {}, seenHowTo: false, sound: true });
function read(): Progress {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return empty(); }
}
export const progress = writable<Progress>(read());
progress.subscribe((p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: play on without saving */ } });

export const DAILY_TRIES = 3;

export function recordBest(id: string, min: number, grade: Grade, pins: [number, number][]) {
  progress.update((p) => {
    const old = p.best[id];
    if (!old || min < old.min) p.best[id] = { min, grade, pins };
    return p;
  });
}
export function recordDaily(day: number, min: number | null, grade: Grade | null) {
  progress.update((p) => {
    const d = p.daily[day] ?? { tries: [], best: null, done: false };
    if (d.tries.length < DAILY_TRIES) d.tries.push({ min, grade });
    if (min !== null && (d.best === null || min < d.best)) d.best = min;
    d.done = d.tries.length >= DAILY_TRIES;
    p.daily[day] = d;
    return p;
  });
}
export function recordWeekly(week: number, id: string, min: number, grade: Grade) {
  progress.update((p) => {
    const w = (p.weekly[week] ??= {});
    if (!w[id] || min < w[id].min) w[id] = { min, grade };
    return p;
  });
}
export function finishDaily(day: number) {
  progress.update((p) => { if (p.daily[day]) p.daily[day].done = true; return p; });
}
/** Days in a row with a finished daily hole, ending today or yesterday. */
export function streak(today: number): number {
  const p = get(progress);
  const got = (d: number) => p.daily[d]?.best != null;
  let d = got(today) ? today : today - 1, n = 0;
  while (got(d)) { n++; d--; }
  return n;
}
