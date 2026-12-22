import { describe, expect, it } from 'vitest';
import { haversineM } from '../map/snap';
import { totalDistanceM, type Point3 } from '../map/profile';
import { JOIN_M, joinableRoutes, joinLines, planFor } from './plan';
import ravines from './fixtures/newlands-ravines.json';

// Every fifth point of the two drawn lines in data/route-lines.geojson. Both go UP from the Rycroft Gate.
const skeleton = ravines.skeletonGorge as Point3[];
const nursery = ravines.nurseryRavine as Point3[];
const skeletonTop = skeleton[skeleton.length - 1];

// Not real ground: Nursery Ravine with one straight step added across the top to Skeleton's end.
// The drawn lines stop 332 m apart up there, so nothing real exercises a join between them.
const nurseryConnected: Point3[] = [...nursery, skeletonTop];

const SKELETON = { id: 'skeleton', title: 'Skeleton Gorge' };
const NURSERY = { id: 'nursery', title: 'Nursery Ravine' };

/** A short west-east line `metres` north of the top of Skeleton Gorge. */
const northOfTop = (metres: number): Point3[] => {
  const lat = skeletonTop[1] + metres / 111_195;
  return [[skeletonTop[0], lat], [skeletonTop[0] - 0.003, lat]];
};

describe('joinableRoutes', () => {
  it('offers a line that meets the first one up the hill', () => {
    const [join, ...rest] = joinableRoutes(skeleton, [{ id: 'nursery', coords: nurseryConnected }]);
    expect(rest).toEqual([]);
    expect(join.id).toBe('nursery');
    expect(join.gapM).toBeLessThan(JOIN_M);
    expect(join.atM).toBeCloseTo(totalDistanceM(skeleton), 0);
  });

  it('does not offer the real Nursery Ravine: its top is over 100 m away and a shared trailhead is no join', () => {
    expect(joinableRoutes(skeleton, [{ id: 'nursery', coords: nursery }])).toEqual([]);
  });

  it('does not offer a line 300 m away', () => {
    expect(joinableRoutes(skeleton, [{ id: 'far', coords: northOfTop(300) }])).toEqual([]);
  });

  it('puts the nearest first and leaves out the first line itself', () => {
    const joins = joinableRoutes(skeleton, [
      { id: 'sixty', coords: northOfTop(60) },
      { id: 'self', coords: skeleton },
      { id: 'twenty', coords: northOfTop(20) }
    ]);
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

  it('calls a line that closes on itself a loop', () => {
    const closed = [...skeleton, skeleton[0]];
    expect(planFor(SKELETON, closed, 'back-same-way', 'cape-town').shape).toBe('loop');
  });

  it('finishes elsewhere as one-way', () => {
    expect(planFor(SKELETON, skeleton, 'finish-elsewhere', 'cape-town').shape).toBe('one-way');
  });

  it('joins up one route and down another as a loop', () => {
    const [join] = joinableRoutes(skeleton, [{ id: 'nursery', coords: nurseryConnected }]);
    const plan = planFor(SKELETON, skeleton, { joinRouteId: 'nursery' }, 'cape-town', {
      ...NURSERY,
      coords: nurseryConnected,
      atM: join.atM
    });
    expect(plan.source).toBe('joined');
    expect(plan.shape).toBe('loop');
    expect(plan.label).toBe('Up Skeleton Gorge, down Nursery Ravine');
    expect(plan.routeIds).toEqual(['skeleton', 'nursery']);
    const end = plan.coords[plan.coords.length - 1];
    expect(haversineM([end[0], end[1]], [skeleton[0][0], skeleton[0][1]])).toBeLessThan(1);
  });
});
