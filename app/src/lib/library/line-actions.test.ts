import 'fake-indexeddb/auto';
import { get } from 'svelte/store';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ shareFile: vi.fn(async (..._: unknown[]) => {}) }));
vi.mock('$lib/native/flag', () => ({ NATIVE: true }));
vi.mock('$lib/native/export', () => ({ shareFile: h.shareFile }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => {}) }));

import { min, point, trimmed, twelve } from '$lib/hike/fixtures/twelve';
import { applyServerHike, hikes, journalLoaded, logHike } from '$lib/journal/store';
import { guidance } from '$lib/map/guidance';
import { followCoords } from '$lib/tracks/follow';
import { parseGpx } from '$lib/tracks/gpx';
import { newLine } from '$lib/tracks/measure';
import { loadTracks, savedTracks } from '$lib/tracks/store';
import { exportLine, followLine } from './line-actions';
import { clearLibrary } from './seed-fixtures';

beforeEach(async () => {
  await loadTracks();
  journalLoaded.set(true);
  await clearLibrary();
});

it('Export GPX and Follow again give the part', async () => {
  const marks = [{ lon: point(4)[0], lat: point(4)[1], name: 'Spring' }, { lon: point(11)[0], lat: point(11)[1], name: 'Home' }];
  await logHike({ id: 'h1', routeId: null, title: 'Walk', date: null, notes: '' }, newLine('h1', { ...twelve(), marks }, 'recorded'));
  await applyServerHike(trimmed(get(hikes).get('h1')!, { from: min(2), to: min(9), movedAt: 1 }));
  const line = () => get(savedTracks).find((t) => t.id === 'h1')!;

  await exportLine(line(), 'Walk', 'hike');
  const [out] = parseGpx(h.shareFile.mock.calls[0][1] as string, 'x');
  expect(out.segments).toEqual([Array.from({ length: 8 }, (_, i) => point(i + 2))]);
  // A spot marked on the way home is no more in it than the way home is.
  expect(out.marks.map((m) => m.name)).toEqual(['Spring']);

  await followLine(line(), 'Walk', true);
  expect(get(guidance)).toMatchObject({ kind: 'track', id: 'h1', reverse: true });
  const along = followCoords(line(), true);
  expect(along).toHaveLength(8);
  expect(along[0].slice(0, 2)).toEqual(point(9).slice(0, 2));
});
