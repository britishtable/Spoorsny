import { describe, expect, it } from 'vitest';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import { FoldedCredit } from './credit';
import { imagerySource } from './imagery';
import { regionById } from './region';
import { buildStyle, terrainSource } from './style';

type Sources = Record<string, { attribution?: string }>;

/** MapLibre's own credit control over the sources a map has in use, told of them as the map tells it. */
function credit(sources: Sources) {
  const heard: Record<string, (e: unknown) => void> = {};
  const style = { stylesheet: {}, tileManagers: {} as Record<string, unknown> };
  const map = {
    style,
    on: (type: string, fn: (e: unknown) => void) => { heard[type] = fn; },
    off: () => {},
    _getUIString: () => 'Toggle attribution',
    getCanvasContainer: () => ({ offsetWidth: 320 })
  };
  const el = new FoldedCredit().onAdd(map as unknown as MapLibreMap);
  for (const [id, source] of Object.entries(sources)) style.tileManagers[id] = { used: true, getSource: () => source };
  heard.styledata({ type: 'styledata', dataType: 'style' });
  return el;
}
const said = (sources: Sources) => credit(sources).querySelector('.maplibregl-ctrl-attrib-inner')?.textContent;
const only = (sources: Sources, ids: string[]) => Object.fromEntries(ids.map((id) => [id, sources[id]]));

describe('the map credit', () => {
  const hex = regionById('hex-river');
  const region = buildStyle('selfhosted', '', hex).sources as StyleSpecification['sources'] as Sources;
  const REGION = '© OpenStreetMap contributors, elevation data from Copernicus DEM';

  it('says each party once with a region on the country backdrop', () => {
    expect(said(region)).toBe(REGION);
  });

  it('still credits OpenStreetMap where only the country backdrop shows', () => {
    const country = only(region, ['backdrop', 'backdrop-relief']);
    expect(said(country)).toBe('© OpenStreetMap contributors');
    expect(said({ ...country, terrain: terrainSource('', hex) as { attribution?: string } })).toBe(REGION);
  });

  it('says each party once on OpenTopoMap', () => {
    expect(said(buildStyle('opentopo', '').sources as Sources)).toBe('© OpenStreetMap contributors, © OpenTopoMap (CC-BY-SA)');
  });

  it('adds the satellite line to the credit of the map over it', () => {
    const offline = said({ ...region, imagery: imagerySource('sat-offline', '', hex)! });
    expect(offline?.split(' | ').sort()).toEqual([expect.stringMatching(/^Contains modified Copernicus Sentinel data \d{4}$/), REGION]);
    const online = said({ ...region, imagery: imagerySource('sat-online', '', hex)! });
    expect(online?.match(/OpenStreetMap/g)).toHaveLength(1);
    expect(online).toContain('Imagery © Esri');
  });

  it("links to OpenStreetMap's copyright page", () => {
    expect(credit(region).querySelector('a')?.getAttribute('href')).toBe('https://www.openstreetmap.org/copyright');
  });

  it('starts folded to its (i), and a tap opens it and folds it again', () => {
    const el = credit(region);
    const open = () => el.classList.contains('maplibregl-compact-show');
    expect(el.classList.contains('maplibregl-compact')).toBe(true);
    expect(el.classList.contains('maplibregl-attrib-empty')).toBe(false);
    expect([open(), el.hasAttribute('open')]).toEqual([false, false]);
    const button = el.querySelector('summary')!;
    button.click();
    expect(open()).toBe(true);
    button.click();
    expect(open()).toBe(false);
  });
});
