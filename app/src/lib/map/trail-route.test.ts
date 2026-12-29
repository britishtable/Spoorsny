import { describe, it, expect } from 'vitest';
import { joinEnds, routeToTarget, trailNet, type Basis, type P3 } from './trail-route';
import { haversineM } from './snap';

// Metres to degrees near -33.5.
const LON = 1 / 92_800;
const LAT = 1 / 110_900;
const O: [number, number] = [19.4, -33.5];
const at = (east: number, north: number, z?: number): P3 =>
  z === undefined ? [O[0] + east * LON, O[1] + north * LAT] : [O[0] + east * LON, O[1] + north * LAT, z];
const ll = (p: P3) => ({ lon: p[0], lat: p[1] });

/** A line every 50 m from (e0, n) east to (e1, n), heights from h(east). */
function eastLine(e0: number, e1: number, n = 0, h?: (e: number) => number): P3[] {
  const out: P3[] = [];
  for (let e = e0; e <= e1; e += 50) out.push(at(e, n, h?.(e)));
  return out;
}

function fc(lines: P3[][], bases: string[]) {
  return {
    features: lines.map((coordinates, i) => ({
      properties: { basis: bases[i] },
      geometry: { type: 'LineString', coordinates }
    }))
  };
}

function lengthOf(coords: P3[]): number {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += haversineM([coords[i - 1][0], coords[i - 1][1]], [coords[i][0], coords[i][1]]);
  return m;
}

describe('joinEnds', () => {
  it("joins a line end that stops 10 m short of another line's middle", () => {
    const lines = [eastLine(0, 1000), [at(500, 10), at(500, 800)]];
    const bases: Basis[] = ['osm', 'approximate'];
    const j = joinEnds(lines, bases, 25);
    expect(j.lines.length).toBe(3);
    expect(j.bases[2]).toBe('approximate');
    const r = routeToTarget(trailNet(fc(j.lines, j.bases)), ll(at(0, 0)), ll(at(500, 800)));
    expect(r.kind).toBe('route');
  });

  it('does not join ends 40 m apart', () => {
    const net = trailNet(fc([eastLine(0, 1000), [at(500, 40), at(500, 800)]], ['osm', 'approximate']));
    expect(routeToTarget(net, ll(at(0, 0)), ll(at(500, 800)))).toEqual({ kind: 'straight', reason: 'no-path' });
  });
});

describe('routeToTarget', () => {
  // An osm line 0-1000 m east, then an approximate one carrying on to 2000 m.
  const net = trailNet(fc([eastLine(0, 1000), eastLine(1000, 2000)], ['osm', 'approximate']));

  it("on the line: starts at the hiker's nearest point, and the pieces keep their basis", () => {
    const r = routeToTarget(net, ll(at(200, 50)), ll(at(1800, 0)));
    if (r.kind !== 'route') throw new Error(r.reason);
    expect(r.pieces.map((p) => p.basis)).toEqual(['osm', 'approximate']);
    expect(r.offLineM).toBeCloseTo(50, -1);
    expect(r.rejoin).toBeNull();
    expect(Math.abs(r.walkM - 1600) / 1600).toBeLessThan(0.01);
  });

  it('off the line: a straight piece to the rejoin point comes first', () => {
    const r = routeToTarget(net, ll(at(200, 300)), ll(at(1800, 0)));
    if (r.kind !== 'route') throw new Error(r.reason);
    expect(r.pieces[0].basis).toBe('straight');
    expect(r.offLineM).toBeCloseTo(300, -1);
    expect(r.rejoin!.lon).toBeCloseTo(at(200, 0)[0], 6);
    expect(r.rejoin!.lat).toBeCloseTo(at(200, 0)[1], 6);
  });

  it('target off the network: a straight last piece ending at the target', () => {
    const target = at(1800, 200);
    const r = routeToTarget(net, ll(at(200, 0)), ll(target));
    if (r.kind !== 'route') throw new Error(r.reason);
    const last = r.pieces.at(-1)!;
    expect(last.basis).toBe('straight');
    expect(last.coords.at(-1)![0]).toBeCloseTo(target[0], 9);
    expect(last.coords.at(-1)![1]).toBeCloseTo(target[1], 9);
  });

  it('target 20 m off: no straight last piece', () => {
    const r = routeToTarget(net, ll(at(200, 0)), ll(at(1800, 20)));
    if (r.kind !== 'route') throw new Error(r.reason);
    expect(r.pieces.at(-1)!.basis).toBe('approximate');
  });

  it('far: either end more than 2 km from every line', () => {
    expect(routeToTarget(net, ll(at(200, 2500)), ll(at(1800, 0)))).toEqual({ kind: 'straight', reason: 'far' });
    expect(routeToTarget(net, ll(at(200, 0)), ll(at(1800, -2500)))).toEqual({ kind: 'straight', reason: 'far' });
  });

  it('climb counts only the uphill along the route, from line heights', () => {
    // 100 m at the west end, 300 m at 500 m east, 200 m at the east end.
    const h = (e: number) => (e <= 500 ? 100 + (e / 500) * 200 : 300 - ((e - 500) / 500) * 100);
    const hilly = trailNet(fc([eastLine(0, 1000, 0, h)], ['osm']));
    const east = routeToTarget(hilly, ll(at(0, 0)), ll(at(1000, 0)));
    const west = routeToTarget(hilly, ll(at(1000, 0)), ll(at(0, 0)));
    if (east.kind !== 'route' || west.kind !== 'route') throw new Error('no route');
    expect(east.climbM).toBe(200);
    expect(west.climbM).toBe(100);
  });

  it('a hiker exactly on a line end or a junction gets a finite route', () => {
    for (const from of [at(0, 0), at(1000, 0), at(2000, 0)]) {
      const r = routeToTarget(net, ll(from), ll(at(1500, 0)));
      if (r.kind !== 'route') throw new Error(r.reason);
      expect(Number.isFinite(r.walkM)).toBe(true);
      expect(r.walkM).toBeGreaterThanOrEqual(0);
      for (const p of r.pieces.flatMap((x) => x.coords)) expect(p.every((v) => v === undefined || Number.isFinite(v))).toBe(true);
    }
  });

  it('walk distance is the sum of the pieces', () => {
    const r = routeToTarget(net, ll(at(200, 300)), ll(at(1800, 200)));
    if (r.kind !== 'route') throw new Error(r.reason);
    expect(r.walkM).toBeCloseTo(r.pieces.reduce((s, p) => s + lengthOf(p.coords), 0), 3);
  });
});

describe('aimPoint', () => {
  const line = eastLine(0, 1000);
  it('aims 150 m on from where the hiker is along the line', async () => {
    const { aimPoint } = await import('./trail-route');
    const a = aimPoint(line, ll(at(200, 30)));
    expect(haversineM([a.lon, a.lat], [at(350, 0)[0], at(350, 0)[1]])).toBeLessThan(1);
  });
  it('near the end, aims at the end', async () => {
    const { aimPoint } = await import('./trail-route');
    const a = aimPoint(line, ll(at(950, 0)));
    expect(haversineM([a.lon, a.lat], [at(1000, 0)[0], at(1000, 0)[1]])).toBeLessThan(1);
  });
});

describe('pointGuide', () => {
  const target = ll(at(3000, 1500));
  const fix = ll(at(0, 0));
  const piece = (basis: Basis, coords: P3[]) => ({ basis, coords });

  it('on the line: walk, climb and time, then the straight distance and bearing', async () => {
    const { pointGuide } = await import('./trail-route');
    const { formatDuration } = await import('./trip-progress');
    const { walkS } = await import('./walking-time');
    const { pointReadout } = await import('./guidance');
    const route = { kind: 'route' as const, pieces: [piece('osm', eastLine(0, 1000))], walkM: 6400, climbM: 820, descentM: 100, offLineM: 10, rejoin: null };
    const g = pointGuide(route, fix, target, null);
    const read = pointReadout(fix, target);
    expect(g.headline).toBe(`6.4 km to walk · +820 m · allow ${formatDuration(walkS({ distanceM: 6400, climbM: 820, descentM: 100 }, null))}`);
    expect(pointGuide(route, fix, target, 0.8).headline).toBe(`6.4 km to walk · +820 m · ~${formatDuration(walkS({ distanceM: 6400, climbM: 820, descentM: 100 }, null, 0.8))}`);
    expect(g.detail).toBe(`straight ${read.distance}, ${read.bearing}`);
    expect(haversineM([g.aim.lon, g.aim.lat], [at(150, 0)[0], at(150, 0)[1]])).toBeLessThan(1);
  });

  it('off the line: how far to rejoin and which way, then the rest; the arrow aims at the rejoin point', async () => {
    const { pointGuide } = await import('./trail-route');
    const { pointReadout } = await import('./guidance');
    const rejoin = ll(at(0, -340));
    const route = {
      kind: 'route' as const,
      pieces: [piece('straight', [at(0, 0), at(0, -340)]), piece('osm', eastLine(0, 1000, -340))],
      walkM: 6440, climbM: 820, descentM: 100, offLineM: 340, rejoin
    };
    const g = pointGuide(route, fix, target, null);
    expect(g.headline).toBe(`Off the line: 340 m to rejoin, ${pointReadout(fix, rejoin).bearing}`);
    expect(g.detail).toBe(`then 6.1 km · +820 m · straight ${pointReadout(fix, target).distance}, ${pointReadout(fix, target).bearing}`);
    expect(g.aim).toEqual(rejoin);
  });

  it('no mapped way, too far, or no network yet: the straight readout and why', async () => {
    const { pointGuide } = await import('./trail-route');
    const { pointReadout } = await import('./guidance');
    const read = pointReadout(fix, target);
    const none = pointGuide({ kind: 'straight', reason: 'no-path' }, fix, target, null);
    expect(none.headline).toBe(`${read.distance} ${read.bearing}`);
    expect(none.detail).toBe('No mapped way there: straight line only');
    expect(none.aim).toEqual(target);
    expect(pointGuide({ kind: 'straight', reason: 'far' }, fix, target, null).detail).toBe('Too far from the mapped lines: straight line only');
    const early = pointGuide(null, fix, target, null);
    expect(early.headline).toBe(`${read.distance} ${read.bearing}`);
    expect(early.detail).toBe('');
  });
});

describe('the final approach (review fixes)', () => {
  const net = trailNet(fc([eastLine(0, 2000)], ['osm']));
  // A cave 200 m off the line.
  const cave = at(1000, 200);

  it('standing next to an off-network landmark: straight to it, not back to the line', async () => {
    const { pointGuide } = await import('./trail-route');
    const r = routeToTarget(net, ll(at(1000, 190)), ll(cave));
    expect(r).toEqual({ kind: 'straight', reason: 'near' });
    const g = pointGuide(r, ll(at(1000, 190)), ll(cave), 1);
    expect(g.aim).toEqual(ll(cave));
    expect(g.headline).not.toContain('Off the line');
  });

  it('between the line and the landmark: straight to it', () => {
    expect(routeToTarget(net, ll(at(1040, 150)), ll(cave))).toEqual({ kind: 'straight', reason: 'near' });
  });

  it('both ends meeting the line at the same point: straight to it, never an empty route', async () => {
    const { pointGuide } = await import('./trail-route');
    const r = routeToTarget(net, ll(at(2050, 60)), ll(at(2020, 20)));
    expect(r).toEqual({ kind: 'straight', reason: 'near' });
    const g = pointGuide(r, ll(at(2050, 60)), ll(at(2020, 20)), 1);
    expect(g.aim.lon).toBeCloseTo(at(2020, 20)[0], 9);
    expect(g.detail).toBe('Close by: straight line');
  });
});

describe('aimPoint on a line that doubles back', () => {
  it('aims on along the pass the hiker is on, not an earlier pass close by', async () => {
    const { aimPoint } = await import('./trail-route');
    // East 1000 m, a step 10 m north, then back west: the return pass runs 10 m from the first.
    const line = [...eastLine(0, 1000), ...eastLine(0, 1000, 10).reverse()];
    const fix = ll(at(500, 10));
    // On the return pass, about 1510 m along.
    const a = aimPoint(line, fix, 150, 1500);
    expect(haversineM([a.lon, a.lat], [at(350, 10)[0], at(350, 10)[1]])).toBeLessThan(2);
  });
});
