import { MAX_SCORE } from '../engine/rules';

export const ADDRESS = 'https://spoorsny.app/games/whichroute/';
const SQUARE = ['⬛', '🟨', '🟩'];
export const squares = (points: number[]) => points.map((p) => SQUARE[p]).join('');

/** The daily result as three lines to paste anywhere. It names no route and gives no answer away. */
export const shareText = (day: number, points: number[]) =>
  [`Which route is this? #${day}`, `${squares(points)} ${points.reduce((a, b) => a + b, 0)} of ${MAX_SCORE}`, ADDRESS].join('\n');
