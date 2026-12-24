import { describe, expect, it } from 'vitest';
import { trailNet, type P3 } from './trail-route';
import { inSlices, nearestOf, noneNear, walkFrom, walkSteps, EXIT_CAP_M, SHELTER_CAP_M, type Place, type Walk, type Walks } from './ways-out';

// Metres to degrees near -33.5.
const LON = 1 / 92_800;
const LAT = 1 / 111_195;
const at = (east: number, north: number): P3 => [19.4 + east * LON, -33.5 + north * LAT];
const ll = (east: number, north: number) => ({ lon: at(east, north)[0], lat: at(east, north)[1] });
const place = (name: string, east: number, north: number, over: Partial<Place> = {}): Place => ({ name, ...ll(east, north), ...over });
function run<T>(steps: Generator<void, T>): T {
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}
const walks = (lines: P3[][], exits: Place[], shelters: Place[] = [], bases = lines.map(() => 'osm')): Walks =>
  run(walkSteps(trailNet({ features: lines.map((coordinates, i) => ({ properties: { basis: bases[i] }, geometry: { type: 'LineString', coordinates } })) }), shelters, exits));

// A gorge: the path runs 6 km east to the car park; the cliff-top car park is 1 km north, on its own path.
const gorge = [at(0, 0), at(3000, 0), at(6000, 0)];
const top = [at(-2000, 1000), at(0, 1000)];
const exits = [place('Cliff-top car park', 0, 1000), place('Gorge car park', 6000, 0)];
const name = (n: ReturnType<typeof nearestOf>) => (n && n !== 'none' ? n.place.name : n);

describe('nearestOf', () => {
  it('names the place nearest on foot, not the one at the top of the cliff', () => {
    const n = nearestOf(exits, ll(100, 0), EXIT_CAP_M, 'exits', walks([gorge, top], exits));
    expect(n).toMatchObject({ place: { name: 'Gorge car park' }, how: '5.9 km on foot', brief: '5.9 km on foot' });
  });

  it('until the walk is measured, says the straight line is one', () => {
    expect(nearestOf(exits, ll(100, 0), EXIT_CAP_M, 'exits', undefined))
      .toMatchObject({ place: { name: 'Cliff-top car park' }, how: '1.0 km in a straight line; measuring the walk…' });
    expect(nearestOf(exits, ll(100, 0), EXIT_CAP_M, 'exits', null)).toMatchObject({ how: '1.0 km in a straight line' });
  });

  it('with no mapped way to any of them, gives the straight line and says so', () => {
    const one = [exits[0]];
    expect(nearestOf(one, ll(100, 0), EXIT_CAP_M, 'exits', walks([gorge, top], one)))
      .toMatchObject({ how: '1.0 km in a straight line; no mapped path', brief: '1.0 km in a straight line' });
    // Off the network altogether.
    expect(nearestOf(exits, ll(3000, 900), EXIT_CAP_M, 'exits', walks([gorge, top], exits))).toMatchObject({ how: '3.0 km in a straight line; too far from the mapped paths to measure the walk' });
  });

  it('beyond the cap names nothing, by the straight line or by the walk', () => {
    const hut = [place('Far cave', 9000, 0)];
    expect(nearestOf(hut, ll(-2000, 0), SHELTER_CAP_M, 'shelters', undefined)).toBe('none');
    const round = [at(0, 0), at(0, -4000), at(9000, -4000), at(9000, 0)];
    expect(nearestOf(hut, ll(0, 0), SHELTER_CAP_M, 'shelters', walks([round], [], hut))).toBe('none');
    expect(nearestOf([], ll(0, 0), SHELTER_CAP_M, 'shelters', null)).toBe('none');
    expect(noneNear('shelter', SHELTER_CAP_M)).toBe('No shelter known within 10 km on foot along the mapped paths.');
    expect(noneNear('way out', EXIT_CAP_M)).toBe('No way out known within 25 km on foot along the mapped paths.');
  });

  it('off the path, says how much of the way is a straight line to it', () => {
    expect(nearestOf(exits, ll(1000, 200), EXIT_CAP_M, 'exits', walks([gorge, top], exits)))
      .toMatchObject({ place: { name: 'Gorge car park' }, how: '5.2 km on foot, the first 200 m in a straight line to the path' });
  });

  it('says when part of the way is a guess', () => {
    const n = nearestOf(exits, ll(100, 0), EXIT_CAP_M, 'exits', walks([[at(0, 0), at(3000, 0)], [at(3000, 0), at(6000, 0)]], exits, [], ['osm', 'approximate']));
    expect(n).toMatchObject({ how: '5.9 km on foot; part of the way is a guess, not a mapped path' });
  });

  it('at the place itself, gives only the distance', () => {
    expect(nearestOf(exits, ll(5960, 0), EXIT_CAP_M, 'exits', undefined)).toMatchObject({ how: '40 m' });
  });
});

describe('walkFrom', () => {
  it('counts the road where the way to a place leaves the paths', () => {
    const far = [place('Farm', 1500, -1500, { joins: [[at(3000, 0)[0], at(3000, 0)[1], 2100]] })];
    const w = walkFrom(walks([gorge], far), 'exits', ll(0, 0)) as Walk;
    expect(w.metres).toBeCloseTo(5100, -1);
    // Without that, nothing is known of the way there.
    expect(walkFrom(walks([gorge], [place('Farm', 1500, -1500)]), 'exits', ll(0, 0))).toBeNull();
  });

  it('a hiker and a place part way along one long straight piece', () => {
    const mid = [place('Hut', 1000, 0), place('Other', 2500, 0)];
    const w = walks([[at(0, 0), at(3000, 0)]], mid);
    expect(walkFrom(w, 'exits', ll(1600, 0))).toMatchObject({ place: 0 });
    expect((walkFrom(w, 'exits', ll(1600, 0)) as Walk).metres).toBeCloseTo(600, -1);
    expect(walkFrom(w, 'exits', ll(2900, 0))).toMatchObject({ place: 1 });
  });

  it('does not cross to another line unless the nearest one leads nowhere, and then only one underfoot', () => {
    const w = (north: number) => walks([[at(0, 0), at(500, 0)], [at(0, north), at(2000, north)]], [place('Gate', 2000, north)]);
    expect(walkFrom(w(60), 'exits', ll(250, 0))).toMatchObject({ place: 0 });
    expect(walkFrom(w(200), 'exits', ll(250, 0))).toBeNull();
  });
});

describe('inSlices', () => {
  it('lets the page go on between slices, and stops when cancelled', async () => {
    let n = 0;
    function* slow(): Generator<void, string> {
      for (; n < 5; n++) { const t = performance.now(); while (performance.now() - t < 3); yield; }
      return 'done';
    }
    let between = 0;
    const tick = setInterval(() => between++, 0);
    expect(await inSlices(slow(), () => false, 2)).toBe('done');
    clearInterval(tick);
    expect(between).toBeGreaterThan(0);
    n = 0;
    expect(await inSlices(slow(), () => true, 2)).toBeNull();
    expect(n).toBeLessThan(5);
  });
});
