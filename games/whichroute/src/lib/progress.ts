import { writable } from 'svelte/store';
import { dailyRound } from './content';
import { isDone, pointsFor, QUESTIONS, streak } from '../engine/rules';

/** What this browser remembers. Nothing leaves it: there is no account and no server. */
export interface Progress {
  /** Picks made each day, a list for each question reached. */
  daily: Record<number, number[][]>;
  /** Points for each practice question, last time it was played, oldest first. */
  practice: Record<string, number>;
  sound: boolean;
}
const KEY = 'spoorsny-which-route-v1';
const empty = (): Progress => ({ daily: {}, practice: {}, sound: true });
function read(): Progress {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return empty(); }
}
export const progress = writable<Progress>(read());
progress.subscribe((p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: play on without saving */ } });

export function recordDaily(day: number, i: number, picks: number[]) {
  progress.update((p) => ({ ...p, daily: { ...p.daily, [day]: Object.assign([...(p.daily[day] ?? [])], { [i]: picks }) } }));
}
export function recordPractice(id: string, points: number) {
  progress.update((p) => { const { [id]: _, ...rest } = p.practice; return { ...p, practice: { ...rest, [id]: points } }; });
}

/** How a day stands: points for each question finished, in order. */
export function dayPoints(p: Progress, day: number): number[] {
  const round = dailyRound(day), out: number[] = [];
  for (const [i, picks] of (p.daily[day] ?? []).entries()) {
    if (!picks || !isDone(picks, round[i].answer)) break;
    out.push(pointsFor(picks, round[i].answer));
  }
  return out;
}
export const daysRunning = (p: Progress, day: number) => streak((d) => !!p.daily[d] && dayPoints(p, d).length === QUESTIONS, day);
