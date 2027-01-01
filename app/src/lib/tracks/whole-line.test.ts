import { expect, it } from 'vitest';
import { exportLine } from '../library/line-actions';
import { followCoords } from './follow';
import { tracksGeoJson } from './layer';
import type { SavedTrack, WholeLine } from './store';

/**
 * A whole line given to what shows, follows or exports a hike would take what lies outside its part with it, so it is
 * of another type. Never called: `npm run check` fails where one of these compiles.
 */
export function neverCompiles(whole: WholeLine, kind: Parameters<typeof tracksGeoJson>[1]): void {
  // @ts-expect-error a whole line is not exported as the hike's
  void exportLine(whole, 'Walk', 'hike');
  // @ts-expect-error nor followed
  followCoords(whole, false);
  // @ts-expect-error nor drawn
  tracksGeoJson([whole], kind);
  // @ts-expect-error nor taken for one that is shown
  const shown: SavedTrack = whole;
  // @ts-expect-error and one that is shown is not written back
  const back: WholeLine = shown;
  void back;
}

it('is a test of types, made by npm run check', () => expect(neverCompiles).toBeTypeOf('function'));
