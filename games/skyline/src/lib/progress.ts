import { writable } from 'svelte/store';
import { ROUND, streak, type Mark } from '../engine/rules';

/** What this browser remembers. Nothing leaves it: there is no account and no server. */
export interface Progress {
  /** The marks of each day's round, in order. Five of them is a finished round. */
  days: Record<number, Mark[]>;
  /** The best mark for each view ever answered. */
  seen: Record<string, Mark>;
}
const KEY = 'spoorsny-skyline-v1';
function read(): Progress {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return { days: p.days ?? {}, seen: p.seen ?? {} }; } catch { return { days: {}, seen: {} }; }
}
export const progress = writable<Progress>(read());
progress.subscribe((p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: play on without saving */ } });

export function record(id: string, m: Mark, day?: number) {
  // New objects each time, so everything that reads them notices.
  progress.update((p) => {
    const d = day === undefined ? [] : (p.days[day] ?? []);
    return {
      seen: { ...p.seen, [id]: Math.max(p.seen[id] ?? 0, m) as Mark },
      days: day === undefined || d.length >= ROUND ? p.days : { ...p.days, [day]: [...d, m] }
    };
  });
}
export const run = (p: Progress, today: number) => streak((d) => (p.days[d]?.length ?? 0) >= ROUND, today);
