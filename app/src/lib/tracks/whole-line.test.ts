import { expect, it } from 'vitest';
import { endsOf } from '../hike/ends-nearby';
import { makeSummary, summaryAfterHideEnds, summaryNow } from '../hike/summary-view';
import type { MeasuredSummary } from '../hike/summary';
import type { Hike } from '../data/types';
import { exportLine } from '../library/line-actions';
import { followCoords } from './follow';
import { tracksGeoJson } from './layer';
import { profileStretches, type SavedTrack, type WholeLine } from './store';

/**
 * A whole line given to what shows, follows or exports a hike would take what lies outside its part with it, so it is
 * of another type. Never called: `npm run check` fails where one of these compiles.
 */
export function neverCompiles(whole: WholeLine, kind: Parameters<typeof tracksGeoJson>[1], hike: Hike, summary: MeasuredSummary): void {
  // @ts-expect-error a whole line is not exported as the hike's
  void exportLine(whole, 'Walk', 'hike');
  // @ts-expect-error nor followed
  followCoords(whole, false);
  // @ts-expect-error nor drawn
  tracksGeoJson([whole], kind);
  // @ts-expect-error nor its profile drawn
  profileStretches(whole);
  // @ts-expect-error nor its ends told
  endsOf(whole);
  // @ts-expect-error nor a summary made of it
  void makeSummary(hike, whole);
  // @ts-expect-error nor made again
  summaryNow(hike, whole);
  // @ts-expect-error nor put right for hidden ends
  summaryAfterHideEnds(hike, summary, whole);
  // @ts-expect-error nor taken for one that is shown
  const shown: SavedTrack = whole;
  // @ts-expect-error and one that is shown is not written back
  const back: WholeLine = shown;
  void back;
}

it('is a test of types, made by npm run check', () => expect(neverCompiles).toBeTypeOf('function'));
