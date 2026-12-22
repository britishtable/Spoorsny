import { describe, it, expect } from 'vitest';
import { currentRouteId, FORMER_IDS, formerIdProblems } from './former-ids';

describe('former route ids', () => {
  it("reads OSM's retired Nursery Ravine as the guide's Nursery Ravine", () => {
    expect(currentRouteId('osm-7057849')).toBe('table-mountain--newlands-east--nursery-ravine');
  });
  it('leaves every other id as it is', () => {
    expect(currentRouteId('table-mountain--newlands-east--skeleton-gorge')).toBe('table-mountain--newlands-east--skeleton-gorge');
  });
  it('is fine when every former id is gone and every new one is listed', () => {
    expect(formerIdProblems(new Set(Object.values(FORMER_IDS)))).toEqual([]);
  });
  it('says so when a former id is back in the list, or its new id is not there', () => {
    expect(formerIdProblems(new Set(['osm-7057849']))).toEqual([
      'osm-7057849 is listed again: drop it from FORMER_IDS',
      'osm-7057849 now opens table-mountain--newlands-east--nursery-ravine, which is not in the route list'
    ]);
  });
});
