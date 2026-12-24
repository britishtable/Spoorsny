import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { naismith, spoorsny, tobler } from './formulas';
import type { Row } from './rows';
import { recorded, score } from './score';

const row = (id: string, hours: number, range: [number, number] = [hours, hours]): Row => ({
  id, group: id, leg: 'up', exact: true, area: '', hours, range,
  route: { grade: null, difficulty: null }, legs: []
});

describe('score', () => {
  it('gives the average miss, the middle ratio, how many come out short and the worst of them', () => {
    const s = score([row('a', 1), row('b', 2), row('c', 4, [1.5, 6])], () => 2);
    expect(s).toMatchObject({ n: 3, miss: 0.5, ratio: 1, worst: { by: 0.5, id: 'c' } });
    expect(s.short).toBeCloseTo(1 / 3);
    expect(s.belowRange).toBe(0);
  });
});

describe('the formulas', () => {
  // About 1 km along the flat, then the same kilometre with 100 m of climb.
  const line = (up: number) => Array.from({ length: 11 }, (_, i): [number, number, number] => [18.4, -34 + i * 0.0009, 100 + i * up]);
  const hours = (f: typeof naismith, up: number) => f({ route: { grade: '1', difficulty: null }, legs: [line(up)] });
  it('are an hour for 5 km on the level by Naismith and Tobler, and longer by ours', () => {
    expect(hours(naismith, 0)).toBeCloseTo(0.2, 2);
    expect(hours(tobler, 0)).toBeCloseTo(0.2, 2);
    expect(hours(spoorsny, 0)).toBeCloseTo(0.35, 2);
  });
  it('are longer for a climb', () => {
    for (const f of [naismith, tobler, spoorsny]) expect(hours(f, 10)).toBeGreaterThan(hours(f, 0));
  });
});

describe('recorded hikes', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hikes-')); });
  afterEach(() => rmSync(dir, { recursive: true }));

  // Eleven points 100 m apart and five minutes between: 50 minutes.
  const gpx = (timed: boolean) => `<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>x</name><trkseg>${
    Array.from({ length: 11 }, (_, i) => `<trkpt lat="${-34 + i * 0.0009}" lon="18.4"><ele>${100 + i * 10}</ele>${
      timed ? `<time>${new Date(Date.UTC(2026, 0, 1, 6, i * 5)).toISOString()}</time>` : ''}</trkpt>`).join('')
  }</trkseg></trk></gpx>`;

  it('are read with their own time and the grade routes.json gives, and one without times is left out', () => {
    writeFileSync(join(dir, 'a.gpx'), gpx(true));
    writeFileSync(join(dir, 'b.gpx'), gpx(false));
    writeFileSync(join(dir, 'routes.json'), '{ "a.gpx": { "grade": "3" } }');
    const { whole } = recorded(dir);
    expect(whole.map((r) => r.id)).toEqual(['a.gpx']);
    expect(whole[0].hours).toBeCloseTo(50 / 60, 5);
    expect(whole[0].route).toEqual({ grade: '3', difficulty: null });
    expect(whole[0].legs[0]).toHaveLength(11);
    expect(spoorsny(whole[0])).toBeGreaterThan(0.35);
  });
});
