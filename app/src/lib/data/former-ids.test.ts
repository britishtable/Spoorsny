import { describe, it, expect } from 'vitest';
import { currentRouteId, FORMER_IDS, formerIdProblems, GONE_ROUTES, goneRouteProblems } from './former-ids';

describe('former route ids', () => {
  it("reads OSM's retired Nursery Ravine as the guide's Nursery Ravine", () => {
    expect(currentRouteId('osm-7057849')).toBe('table-mountain--newlands-east--nursery-ravine');
  });
  it("reads a multi-day hike's folded OSM day as the hike", () => {
    expect(currentRouteId('osm-22110375')).toBe('cape-country--garden-route-little-karoo--otter-trail');
    expect(currentRouteId('osm-21444266')).toBe('west-coast--strandveld');
  });
  it('leaves every other id as it is', () => {
    expect(currentRouteId('table-mountain--newlands-east--skeleton-gorge')).toBe('table-mountain--newlands-east--skeleton-gorge');
  });
  it('is fine when every former id is gone and every new one is listed', () => {
    expect(formerIdProblems(new Set(Object.values(FORMER_IDS)))).toEqual([]);
  });
  it('says so when a former id is back in the list, or its new id is not there', () => {
    const listed = new Set(['osm-7057849', ...Object.entries(FORMER_IDS).filter(([k]) => k !== 'osm-7057849').map(([, v]) => v)]);
    expect(formerIdProblems(listed)).toEqual([
      'osm-7057849 is listed again: drop it from FORMER_IDS',
      'osm-7057849 now opens table-mountain--newlands-east--nursery-ravine, which is not in the route list'
    ]);
  });
});

describe('goneRouteProblems', () => {
  const areas = new Set(Object.values(GONE_ROUTES));

  it('accepts the committed list against the routes the build drops', () => {
    expect(goneRouteProblems(Object.keys(GONE_ROUTES).filter((a) => a.startsWith('osm-')), new Set(), areas)).toEqual([]);
  });

  it('reports a dropped route whose old address would be a dead link, one that is back, and an area with no page', () => {
    expect(goneRouteProblems(['osm-way-1'], new Set(), areas)[0]).toContain('osm-way-1');
    expect(goneRouteProblems([], new Set(['parkrun-parkrun']), areas)[0]).toContain('parkrun-parkrun');
    expect(goneRouteProblems([], new Set(), new Set(['overberg', 'garden-route']))[0]).toContain('magaliesberg');
  });
});
