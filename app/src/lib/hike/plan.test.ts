import { describe, expect, it } from 'vitest';
import { haversineM } from '../map/snap';
import { totalDistanceM, type Point3 } from '../map/profile';
import { JOIN_M, TOP_LINK_M, joinableRoutes, joinLines, planFor, planForLine, reversedPlan } from './plan';
import ravines from './fixtures/newlands-ravines.json';

// Every fifth point of the two drawn lines in data/route-lines.geojson. Both go UP from the Rycroft Gate.
const skeleton = ravines.skeletonGorge as Point3[];
const nursery = ravines.nurseryRavine as Point3[];
const skeletonTop = skeleton[skeleton.length - 1];

// Not real ground: Nursery Ravine with one straight step added across the top to Skeleton's end,
// for the case of a line that meets the first one.
const nurseryConnected: Point3[] = [...nursery, skeletonTop];

const metresBetween = (a: Point3, b: Point3) => haversineM([a[0], a[1]], [b[0], b[1]]);

// Not real ground: a line leaving Skeleton Gorge partway up and running 500 m east.
const branch: Point3[] = [skeleton[20], [skeleton[20][0] + 0.0054, skeleton[20][1]]];

const SKELETON = { id: 'skeleton', title: 'Skeleton Gorge' };
const NURSERY = { id: 'nursery', title: 'Nursery Ravine' };

/** A short west-east line `metres` north of the top of Skeleton Gorge. */
const northOfTop = (metres: number): Point3[] => {
  const lat = skeletonTop[1] + metres / 111_195;
  return [[skeletonTop[0], lat], [skeletonTop[0] - 0.003, lat]];
};

describe('joinableRoutes', () => {
  it('offers a line that meets the first one up the hill', () => {
    const [join, ...rest] = joinableRoutes(skeleton, [{ id: 'nursery', coords: nurseryConnected }], 'skeleton');
    expect(rest).toEqual([]);
    expect(join.id).toBe('nursery');
    expect(join.gapM).toBeLessThan(JOIN_M);
    expect(join.atM).toBeCloseTo(totalDistanceM(skeleton), 0);
  });

  it('offers the real Nursery Ravine as the way down: same trailhead, tops under TOP_LINK_M apart', () => {
    const [join] = joinableRoutes(skeleton, [{ id: 'nursery', coords: nursery }], 'skeleton');
    expect(join.id).toBe('nursery');
    expect(join.gapM).toBeGreaterThan(JOIN_M);
    expect(join.gapM).toBeLessThan(TOP_LINK_M);
    expect(join.atM).toBe(totalDistanceM(skeleton));
  });

  it('does not offer a line starting 300 m from the trailhead and nowhere near the first', () => {
    const [lon, lat] = skeleton[0];
    const elsewhere: Point3[] = [[lon, lat - 300 / 111_195], nursery[nursery.length - 1]];
    expect(joinableRoutes(skeleton, [{ id: 'elsewhere', coords: elsewhere }], 'skeleton')).toEqual([]);
  });

  it('does not offer a line 300 m away', () => {
    expect(joinableRoutes(skeleton, [{ id: 'far', coords: northOfTop(300) }], 'skeleton')).toEqual([]);
  });

  it('never offers the first route to itself, copied array or not', () => {
    expect(joinableRoutes(skeleton, [{ id: 'skeleton', coords: [...skeleton] }], 'skeleton')).toEqual([]);
  });

  it('offers a junction partway up, at the distance it is along the first line', () => {
    const [join] = joinableRoutes(skeleton, [{ id: 'branch', coords: branch }], 'skeleton');
    expect(join.gapM).toBeLessThan(1);
    expect(join.atM).toBeCloseTo(totalDistanceM(skeleton.slice(0, 21)), 0);
    expect(join.atM).toBeLessThan(totalDistanceM(skeleton));
  });

  it('does not offer a line from the same trailhead that ends over TOP_LINK_M from the top', () => {
    const [lon, lat] = skeletonTop;
    const away: Point3[] = [skeleton[0], [lon, lat - (TOP_LINK_M + 100) / 111_195]];
    expect(joinableRoutes(skeleton, [{ id: 'away', coords: away }], 'skeleton')).toEqual([]);
  });

  it('puts the nearest first and leaves out the first line itself', () => {
    const joins = joinableRoutes(skeleton, [
      { id: 'sixty', coords: northOfTop(60) },
      { id: 'skeleton', coords: skeleton },
      { id: 'twenty', coords: northOfTop(20) }
    ], 'skeleton');
    expect(joins.map((j) => j.id)).toEqual(['twenty', 'sixty']);
  });
});

describe('joinLines', () => {
  // About 111 m of latitude a step.
  const first: Point3[] = [[18, -34, 0], [18, -33.999, 100], [18, -33.998, 200]];
  const second: Point3[] = [[18.001, -34, 0], [18.001, -33.999, 50], [18, -33.999, 100]];

  it('walks the first up to the join, then the second from its nearer end', () => {
    const atM = totalDistanceM(first.slice(0, 2));
    const line = joinLines(first, second, atM);
    expect(line).toEqual([first[0], first[1], second[1], second[0]]);
  });

  it('keeps the second as drawn when its start is the nearer end', () => {
    const atM = totalDistanceM(first.slice(0, 2));
    expect(joinLines(first, [...second].reverse(), atM)).toEqual([first[0], first[1], second[1], second[0]]);
  });

  it('puts the connector between the two lines', () => {
    const top: Point3 = [18.0005, -33.998, 210];
    const seen: Point3[] = [];
    const down: Point3[] = [[18, -34, 0], [18.001, -33.998, 190]];
    const line = joinLines(first, down, totalDistanceM(first), (from, to) => {
      seen.push(from, to);
      return [top];
    });
    expect(seen).toEqual([first[2], down[1]]);
    expect(line).toEqual([...first, top, down[1], down[0]]);
  });

  it('walks a route from the same trailhead back down even when its start is nearer the top', () => {
    const short: Point3[] = [[18, -34, 0], [18.003, -33.998, 190]];
    expect(joinLines(first, short, totalDistanceM(first))).toEqual([...first, short[1], short[0]]);
  });

  it('cuts the first between two points, height included', () => {
    const line = joinLines(first, second, totalDistanceM(first) * 0.75);
    expect(line[2][1]).toBeCloseTo(-33.9985, 6);
    expect(line[2][2]).toBeCloseTo(150, 3);
    expect(line).toHaveLength(6);
  });
});

describe('planFor', () => {
  it('goes back the same way as an out-and-back', () => {
    expect(planFor(SKELETON, skeleton, 'back-same-way', 'cape-town')).toEqual({
      source: 'route',
      routeIds: ['skeleton'],
      label: 'Skeleton Gorge',
      shape: 'out-and-back',
      coords: skeleton,
      regionId: 'cape-town'
    });
  });

  it('carries how rough the ground is, from the guide\'s grade or OpenStreetMap\'s', () => {
    const of = (route: object) => planFor({ ...SKELETON, ...route }, skeleton, 'back-same-way', 'cape-town').rough;
    expect(of({ grade: '3 ***' })).toBe(3);
    expect(of({ difficulty: 'Mountain hiking (SAC T2)' })).toBe(1);
    expect(of({})).toBeUndefined();
  });

  it('takes the rougher of two routes joined, one of no known grade as middling', () => {
    const [join] = joinableRoutes(skeleton, [{ id: 'nursery', coords: nursery }], 'skeleton');
    const of = (up: object, down: object) =>
      planFor({ ...SKELETON, ...up }, skeleton, { joinRouteId: 'nursery' }, 'cape-town', { ...NURSERY, ...down, coords: nursery, atM: join.atM }).rough;
    expect(of({ grade: '1 *' }, { grade: '4 **' })).toBe(4);
    expect(of({ grade: '1 *' }, {})).toBe(3);
    expect(of({}, {})).toBeUndefined();
  });

  it('calls a line that closes on itself a loop', () => {
    const closed = [...skeleton, skeleton[0]];
    expect(planFor(SKELETON, closed, 'back-same-way', 'cape-town').shape).toBe('loop');
  });

  it('finishes elsewhere as one-way', () => {
    expect(planFor(SKELETON, skeleton, 'finish-elsewhere', 'cape-town').shape).toBe('one-way');
  });

  const upAndDown = (connect?: (from: Point3, to: Point3) => Point3[]) => {
    const [join] = joinableRoutes(skeleton, [{ id: 'nursery', coords: nursery }], 'skeleton');
    return planFor(SKELETON, skeleton, { joinRouteId: 'nursery' }, 'cape-town', {
      ...NURSERY,
      coords: nursery,
      atM: join.atM,
      connect
    });
  };

  it('joins up one route and down another as a loop', () => {
    const plan = upAndDown();
    expect(plan.source).toBe('joined');
    expect(plan.shape).toBe('loop');
    expect(plan.label).toBe('Up Skeleton Gorge, down Nursery Ravine');
    expect(plan.routeIds).toEqual(['skeleton', 'nursery']);
    expect(plan.coords).toEqual([...skeleton, ...[...nursery].reverse()]);
    expect(metresBetween(plan.coords[plan.coords.length - 1], skeleton[0])).toBeLessThan(JOIN_M);
  });

  it('is one-way when the way down ends away from the start', () => {
    const [join] = joinableRoutes(skeleton, [{ id: 'branch', coords: branch }], 'skeleton');
    const plan = planFor(SKELETON, skeleton, { joinRouteId: 'branch' }, 'cape-town', {
      id: 'branch', title: 'Branch', coords: branch, atM: join.atM
    });
    expect(plan.source).toBe('joined');
    expect(plan.shape).toBe('one-way');
  });

  it('refuses a join choice without the route it names', () => {
    const choice = { joinRouteId: 'nursery' };
    expect(() => planFor(SKELETON, skeleton, choice, 'cape-town')).toThrow(/nursery/);
    expect(() =>
      planFor(SKELETON, skeleton, choice, 'cape-town', { id: 'other', title: 'Other', coords: nursery, atM: 500 })
    ).toThrow(/nursery/);
  });

  it('passes the connector through to the line', () => {
    const across: Point3 = [18.416, -33.981, 740];
    const plan = upAndDown(() => [across]);
    expect(plan.coords[skeleton.length]).toEqual(across);
    expect(plan.coords).toHaveLength(skeleton.length + 1 + nursery.length);
  });
});

describe('planForLine', () => {
  it('walks a day one way, even one that comes back', () => {
    const line: Point3[] = [skeleton[0], skeleton[5], skeleton[0]];
    expect(planForLine('day', 'Day 1', line, 'cape-town')).toEqual(
      { source: 'day', routeIds: [], label: 'Day 1', shape: 'one-way', coords: line, regionId: 'cape-town' }
    );
  });

  it('makes a track a loop only when it closes', () => {
    expect(planForLine('track', 'a', [skeleton[0], skeleton[30], skeleton[0]], 'cape-town').shape).toBe('loop');
    expect(planForLine('track', 'b', skeleton, 'cape-town').shape).toBe('one-way');
  });
});

describe('reversedPlan', () => {
  it('turns the line round, and an up-one-down-the-other label with it', () => {
    const joined = planFor(SKELETON, skeleton, { joinRouteId: 'nursery' }, 'cape', { ...NURSERY, coords: nursery, atM: totalDistanceM(skeleton) });
    const back = reversedPlan(joined);
    expect(back.coords[0]).toEqual(joined.coords[joined.coords.length - 1]);
    expect(back.label).toBe('Up Nursery Ravine, down Skeleton Gorge');
    expect(reversedPlan(planFor(SKELETON, skeleton, 'back-same-way', 'cape')).label).toBe('Skeleton Gorge');
  });
});
