import type { Hole } from '../content/types';
import type { DailyDay } from './progress';
import { fmtPar, fmtTime } from './geo';
import { starsOf } from '../engine/golf';
import { regionLabel } from './content';

const SQUARE: Record<string, string> = { ace: '🟩', birdie: '🟩', par: '🟨', bogey: '🟧', double: '🟧', long: '🟥' };

/** The daily result as a few lines of text to paste anywhere. It gives nothing of the line away. */
export function shareText(day: number, hole: Hole, d: DailyDay): string {
  const tries = d.tries.map((t) => (t.grade ? SQUARE[t.grade] : '⬛')).join('');
  const best = d.tries.filter((t) => t.min !== null).sort((p, q) => p.min! - q.min!)[0];
  const lines = [`Contour Golf #${day} ⛳ ${hole.title}, ${regionLabel(hole.region)}`];
  if (best && best.grade) lines.push(`${fmtTime(best.min!)}, ${fmtPar(best.min!, hole.par)} ${'★'.repeat(starsOf(best.grade))}${'☆'.repeat(3 - starsOf(best.grade))}`);
  else lines.push('Did not reach the flag');
  lines.push(tries, 'https://spoorsny.app/games/contourgolf/');
  return lines.join('\n');
}
