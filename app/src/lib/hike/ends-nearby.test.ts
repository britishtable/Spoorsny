import { describe, expect, it } from 'vitest';
import type { Hike } from '../data/types';
import type { SavedTrack } from '../tracks/store';
import { endsOf, othersHide } from './ends-nearby';

const hike = (id: string, trackId: string | null, more: Partial<Hike> = {}) => ({ id, line: trackId === null ? null : { fileId: trackId }, hideEnds: true, deleted: false, ...more }) as Hike;
const track = (id: string, from: number, to: number, more: Partial<SavedTrack> = {}) =>
  ({ id, deleted: false, segments: [[[18.4, from, null, null], [18.4, to, null, null]]], ...more }) as SavedTrack;
const home = -33.9;
const near = home + 0.002; // about 220 m
const far = home + 0.1;
const here = endsOf(track('t0', home, far));

describe('whether the other hikes hide where this one starts or ends', () => {
  it.each([
    ['one that starts near its start', [hike('b', 'b')], [track('b', near, home + 0.05)], 'yes'],
    ['one that ends near its start', [hike('b', 'b')], [track('b', home + 0.05, near)], 'yes'],
    ['one that only passes', [hike('b', 'b')], [track('b', home + 0.05, home + 0.04)], 'no'],
    ['one that shows its ends', [hike('b', 'b', { hideEnds: false })], [track('b', near, near)], 'no'],
    ['a deleted one', [hike('b', 'b', { deleted: true })], [track('b', near, near)], 'no'],
    ['one with no line', [hike('b', null)], [], 'no'],
    ['itself', [hike('a', 'b')], [track('b', near, near)], 'no'],
    ['one whose track is not here', [hike('b', 'b')], [], 'unknown'],
    ['one whose points are not here', [hike('b', 'b')], [track('b', 0, 0, { segments: [], needsFile: true })], 'unknown'],
    ['one near and one not here', [hike('c', 'c'), hike('b', 'b')], [track('b', near, far)], 'yes']
  ] as const)('%s: %s', (_what, hikes, tracks, says) => {
    expect(othersHide(here, 'a', [...hikes], [...tracks])).toBe(says);
  });

  it('is not known when this one\'s own points are not here, unless no other hides anything', () => {
    expect(othersHide(null, 'a', [hike('b', 'b')], [track('b', near, far)])).toBe('unknown');
    expect(othersHide(null, 'a', [], [])).toBe('no');
  });
});
