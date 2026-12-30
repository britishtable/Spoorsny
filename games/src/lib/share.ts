import type { Hole } from '../content/types';
import type { DailyDay, WeekBest } from './progress';
import { fmtPar, fmtTime } from './geo';
import { starsOf, type Pt } from '../engine/golf';
import { challengeHash } from './challenge';
import { regionLabel } from './content';

/** Where the game is published. The build itself uses relative addresses, so this is the one place that names it. */
export const ADDRESS = 'https://spoorsny.app/games/contourgolf/';

const SQUARE: Record<string, string> = { ace: '🟩', birdie: '🟩', par: '🟨', bogey: '🟧', double: '🟧', long: '🟥' };

/** The daily result as a few lines of text to paste anywhere. It gives nothing of the line away. */
export function shareText(day: number, hole: Hole, d: DailyDay): string {
  const tries = d.tries.map((t) => (t.grade ? SQUARE[t.grade] : '⬛')).join('');
  const best = d.tries.filter((t) => t.min !== null).sort((p, q) => p.min! - q.min!)[0];
  const lines = [`Contour Golf #${day} ⛳ ${hole.title}, ${regionLabel(hole.region)}`];
  if (best && best.grade) lines.push(`${fmtTime(best.min!)}, ${fmtPar(best.min!, hole.par)} ${'★'.repeat(starsOf(best.grade))}${'☆'.repeat(3 - starsOf(best.grade))}`);
  else lines.push('Did not reach the flag');
  lines.push(tries, ADDRESS);
  return lines.join('\n');
}

/** A finished weekly course as a few lines of text: a square a hole, the stars and the time. No lines are given away. */
export function weeklyShareText(week: number, holes: Hole[], scores: Record<string, WeekBest | undefined>): string {
  const got = holes.map((h) => scores[h.id]);
  const stars = got.reduce((n, s) => n + (s ? starsOf(s.grade) : 0), 0);
  const total = got.reduce((n, s) => n + (s ? Math.round(s.min) : 0), 0);
  const par = holes.reduce((n, h, i) => n + (got[i] ? h.par : 0), 0);
  return [
    `Contour Golf weekly course ${week} ⛳`,
    `${stars} of ${holes.length * 3} stars, ${fmtTime(total)} against a par of ${fmtTime(par)}`,
    got.map((s) => (s ? SQUARE[s.grade] : '⬛')).join(''),
    `${ADDRESS}#/weekly`
  ].join('\n');
}

/** A walked line as a challenge to a friend: the hole, the time to beat, and an address that carries the pins. */
export function challengeText(hole: Hole, pins: Pt[], min: number): string {
  return [
    `Contour Golf ⛳ ${hole.title}, ${regionLabel(hole.region)}`,
    `I walked it in ${fmtTime(min)}. Can you find a faster line?`,
    `${ADDRESS}${challengeHash(hole, pins)}`
  ].join('\n');
}

/** Hands text to the phone's share sheet, or copies it where there is none. True when it was copied. */
export async function shareOrCopy(text: string): Promise<boolean> {
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text }); return false; }
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; /* the share sheet was closed, or copying is not allowed */ }
}
