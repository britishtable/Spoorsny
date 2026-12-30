import { describe, expect, it, vi } from 'vitest';
import { LAYER_GROUPS, GROUP_LABELS, GROUP_INFO, applyVisibility, readStoredVisibility, ALL_ON, DEFAULT_VISIBILITY, VISIBILITY_VERSION, type GroupId } from './layer-groups';
import { buildStyle } from './style';
import { REGIONS } from './region';

describe('LAYER_GROUPS', () => {
  it.each(REGIONS.map((r) => [r.id, r] as const))('names only layers that exist in the %s style', (_, region) => {
    const ids = new Set(buildStyle('selfhosted', '', region).layers.map((l) => l.id));
    for (const [group, layers] of Object.entries(LAYER_GROUPS)) {
      if (group !== 'allRoutes') expect(layers.length, group).toBeGreaterThan(0);
      // The hiker's own lines are added by the page, not the style: tracks/layer.test.ts holds them to their group.
      if (group === 'myTracks') continue;
      // So is the trailheads' own layer (view/pin-layers).
      for (const id of layers) if (id !== 'trailheads') expect(ids.has(id), `${group}: ${id}`).toBe(true);
    }
  });

  it('has no network group and an allRoutes group that owns no style layers', () => {
    expect('network' in LAYER_GROUPS).toBe(false);
    expect(LAYER_GROUPS.allRoutes).toEqual([]);
  });

  it('has a toggle for my trip', () => {
    expect(LAYER_GROUPS.trip).toEqual(['trip-line', 'trip-badge', 'trip-label']);
  });

  it('has a toggle for named places', () => {
    expect(LAYER_GROUPS.places).toEqual(['landmark-places']);
  });

  it('shows park gates by default, apart from the farm gates a hiker turns on', () => {
    expect(LAYER_GROUPS.parkGates).toEqual(['landmark-gates']);
    expect(DEFAULT_VISIBILITY.parkGates).toBe(true);
    expect(DEFAULT_VISIBILITY.gates).toBe(false);
  });

  it('has toggles for cliffs and for kloof and ridge names', () => {
    expect(LAYER_GROUPS.cliffs).toEqual(['cliffs', 'cliffs-teeth']);
    expect(LAYER_GROUPS.terrainNames).toEqual(['terrain-names', 'terrain-names-point']);
    expect(LAYER_GROUPS.peaks).toContain('peaks-dot');
    expect(LAYER_GROUPS.peaks).toContain('peaks-dot-small');
  });

  it('shows each landmark kind in the legend by its icon', () => {
    const icons: Partial<Record<GroupId, string>> = {
      peaks: 'icon:peak', huts: 'icon:hut', passes: 'icon:pass', viewpoints: 'icon:viewpoint', water: 'icon:water',
      waterfalls: 'icon:waterfall', caves: 'icon:cave', camps: 'icon:camp', gates: 'icon:gate',
      trailheads: 'icon:trailhead', toilets: 'icon:toilets', beacons: 'icon:beacon', history: 'icon:history',
      picnic: 'icon:picnic', food: 'icon:food', info: 'icon:info', shelters: 'icon:shelter'
    };
    for (const [g, sw] of Object.entries(icons)) expect(GROUP_INFO[g as GroupId].swatch).toBe(sw);
  });

  it('explains every group and sorts it into a section', () => {
    for (const g of Object.keys(LAYER_GROUPS) as GroupId[]) {
      expect(GROUP_INFO[g].help.length, g).toBeGreaterThan(10);
      expect(['Landmarks', 'More landmarks', 'Lines', 'Ground'], g).toContain(GROUP_INFO[g].section);
    }
  });

  it.each([
    ['toilets', 'toilets'], ['beacons', 'beacon'], ['history', 'history'],
    ['picnic', 'picnic'], ['food', 'food'], ['info', 'info'], ['shelters', 'shelter']
  ])('gives %s its own toggle over the %s layers', (g, kind) => {
    expect(LAYER_GROUPS[g as GroupId]).toEqual([`pois-${kind}-dot`, `pois-${kind}`]);
  });

  it('turns our own trailheads off with the trailheads toggle', () => {
    expect(LAYER_GROUPS.trailheads).toEqual(['pois-trailhead-dot', 'pois-trailhead', 'trailheads']);
  });

  it('puts the extras that start off under More landmarks, and the essentials under Landmarks', () => {
    for (const g of ['picnic', 'food', 'info', 'shelters', 'gates'] as GroupId[]) expect(GROUP_INFO[g].section, g).toBe('More landmarks');
    for (const g of ['huts', 'water', 'trailheads', 'toilets', 'beacons', 'peaks', 'history'] as GroupId[]) expect(GROUP_INFO[g].section, g).toBe('Landmarks');
  });

  it('has a rivers toggle', () => {
    expect(LAYER_GROUPS.rivers).toEqual(['waterways', 'waterways-label']);
  });

  it('labels every group', () => {
    for (const g of Object.keys(LAYER_GROUPS)) expect(GROUP_LABELS[g as GroupId]).toBeTruthy();
  });
});

describe('applyVisibility', () => {
  it('hides every layer of a group that is off and shows the rest', () => {
    const set = vi.fn();
    const map = { getLayer: () => ({}), setLayoutProperty: set };
    applyVisibility(map, { ...ALL_ON, peaks: false });
    for (const id of LAYER_GROUPS.peaks) expect(set).toHaveBeenCalledWith(id, 'visibility', 'none');
    for (const id of LAYER_GROUPS.huts) expect(set).toHaveBeenCalledWith(id, 'visibility', 'visible');
  });

  it('skips a layer the current style lacks', () => {
    const set = vi.fn();
    applyVisibility({ getLayer: () => undefined, setLayoutProperty: set }, ALL_ON);
    expect(set).not.toHaveBeenCalled();
  });
});

describe('readStoredVisibility', () => {
  it('starts with the essentials on and the extras off', () => {
    const off = ['picnic', 'food', 'info', 'shelters', 'gates', 'allRoutes'];
    for (const [g, on] of Object.entries(DEFAULT_VISIBILITY)) expect(on, g).toBe(!off.includes(g));
    expect(readStoredVisibility(null)).toEqual(DEFAULT_VISIBILITY);
  });
  it('keeps what was stored and fills in groups added since', () => {
    expect(readStoredVisibility(`{"v":${VISIBILITY_VERSION},"peaks":false}`)).toEqual({ ...DEFAULT_VISIBILITY, peaks: false });
  });
  it('turns the extras off once for settings saved before they started off, keeping every other choice', () => {
    const got = readStoredVisibility('{"gates":true,"huts":false,"contours":false}');
    expect(got.gates).toBe(false);
    expect(got.picnic).toBe(false);
    expect(got.history).toBe(true);
    expect(got.huts).toBe(false);
    expect(got.contours).toBe(false);
  });
  it('turns history on once for settings saved while it started off, keeping every other choice', () => {
    const got = readStoredVisibility('{"v":2,"history":false,"gates":true,"huts":false}');
    expect(got.history).toBe(true);
    expect(got.gates).toBe(true);
    expect(got.huts).toBe(false);
  });
  it('keeps history off for someone who turned it off after that', () => {
    expect(readStoredVisibility(`{"v":${VISIBILITY_VERSION},"history":false}`).history).toBe(false);
  });
  it('keeps the extras a user turned on after that', () => {
    expect(readStoredVisibility(`{"v":${VISIBILITY_VERSION},"gates":true,"history":true}`)).toMatchObject({ gates: true, history: true });
  });
  it('starts with all routes off', () => expect(DEFAULT_VISIBILITY.allRoutes).toBe(false));
  it('reads a version 3 record that turned the network off without switching faint routes on', () => {
    const v = readStoredVisibility(JSON.stringify({ v: 3, network: false, peaks: false }));
    expect(v.allRoutes).toBe(false);
    expect(v.peaks).toBe(false);
    expect('network' in v).toBe(false);
  });
  it('keeps a version 4 choice to show all routes', () =>
    expect(readStoredVisibility(JSON.stringify({ v: 4, allRoutes: true })).allRoutes).toBe(true));
  it('is at version 4', () => expect(VISIBILITY_VERSION).toBe(4));
  it('survives garbage', () => {
    expect(readStoredVisibility('{nope')).toEqual(DEFAULT_VISIBILITY);
  });
});
