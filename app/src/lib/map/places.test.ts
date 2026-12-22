import { placeCamera } from './places';
import { describe, it, expect } from 'vitest';
import { pickPlace, placeCard, placeHit, plainTap, checkedText, type PlaceEntry } from './places';

const entry = (p: Partial<PlaceEntry>): PlaceEntry => ({
  name: 'Kirstenbosch National Botanical Garden', kind: 'garden', about: 'A garden.',
  sources: [{ title: 'SANBI', url: 'https://www.sanbi.org/gardens/kirstenbosch/' }], checked: '2026-12-21', ...p
});

describe('pickPlace', () => {
  it('takes the smallest of nested places', () => {
    const hit = pickPlace([{ ha: 22000, name: 'Table Mountain National Park' }, { ha: 528, name: 'Kirstenbosch Botanical Gardens' }]);
    expect(hit?.name).toBe('Kirstenbosch Botanical Gardens');
  });
  it('is null for no hits', () => {
    expect(pickPlace([])).toBeNull();
  });
});

describe('placeHit', () => {
  it('reads an OSM place from the tiles and one of ours from places.geojson', () => {
    expect(placeHit({ name: 'Kirstenbosch', kind: 'garden', ha: 528, osm_id: 'r2034100' }))
      .toEqual({ name: 'Kirstenbosch', kind: 'garden', ha: 528, osmId: 'r2034100' });
    expect(placeHit({ name: 'Newlands Forest', kind: 'forest', ha: 400, id: 'newlands-forest' }))
      .toEqual({ name: 'Newlands Forest', kind: 'forest', ha: 400, id: 'newlands-forest' });
  });
  it('drops a feature with no name or a kind the map has no colour for', () => {
    expect(placeHit({ kind: 'garden', ha: 1, osm_id: 'w1' })).toBeNull();
    expect(placeHit({ name: 'X', kind: 'meadow', ha: 1, osm_id: 'w1' })).toBeNull();
  });
});

describe('placeCard', () => {
  it('fills the card from the entry with the same OSM id, its sections in order', () => {
    const e = entry({
      osmId: 'r2034100', managedBy: 'SANBI', gettingIn: 'Gate fee.', rules: 'No dogs.', safety: 'Walk in groups.',
      routes: ['table-mountain--skeleton-gorge']
    });
    const c = placeCard({ name: 'Kirstenbosch', kind: 'garden', osmId: 'r2034100' }, [entry({ osmId: 'w1', about: 'Not this one.' }), e],
      (id) => (id === 'table-mountain--skeleton-gorge' ? 'Skeleton Gorge' : undefined));
    expect(c.title).toBe('Kirstenbosch National Botanical Garden');
    expect(c.sub).toBe('Botanical garden · SANBI');
    expect(c.text).toBe('A garden.');
    expect(c.sections?.map((s) => s.heading)).toEqual(['Getting in', 'Rules', 'Safety']);
    expect(c.checked).toBe('2026-12-21');
    expect(c.routes).toEqual([{ id: 'table-mountain--skeleton-gorge', title: 'Skeleton Gorge' }]);
    expect(c.sources).toEqual([{ title: 'SANBI', host: 'sanbi.org', url: 'https://www.sanbi.org/gardens/kirstenbosch/' }]);
  });
  it('lists its gates by name after Getting in: what each is for is on its own card on the map', () => {
    const gates = [
      { name: "Gate 1 (Visitors' Centre)", note: 'Main.', osm: 'n1', lon: 18.43, lat: -33.98 },
      { name: 'Gate 3 (Rycroft Gate)', note: 'Dogs.', osm: 'n2', lon: 18.43, lat: -33.99 }
    ];
    const c = placeCard({ name: 'Kirstenbosch', kind: 'garden', osmId: 'r2034100' }, [entry({ osmId: 'r2034100', gettingIn: 'Fee.', rules: 'No dogs.', gates })]);
    expect(c.sections?.map((s) => s.heading)).toEqual(['Getting in', 'Gates', 'Rules']);
    expect(c.sections?.[1].body).toEqual({ type: 'list', items: ["Gate 1 (Visitors' Centre)", 'Gate 3 (Rycroft Gate)'] });
  });
  it('joins one of our own outlines by its id, and lists its trails', () => {
    const e = entry({ id: 'newlands-forest', name: 'Newlands Forest', kind: 'forest', facilities: 'Toilets.', trails: ['Contour Path', 'Woodcutters'] });
    const c = placeCard({ name: 'Newlands Forest', kind: 'forest', id: 'newlands-forest' }, [e]);
    expect(c.sub).toBe('Forest');
    expect(c.sections).toEqual([
      { heading: 'Facilities', body: { type: 'text', paragraphs: ['Toilets.'] } },
      { heading: 'Trails', body: { type: 'list', items: ['Contour Path', 'Woodcutters'] } }
    ]);
  });
  it('says only the name and kind of a place with no entry', () => {
    const c = placeCard({ name: 'Wynberg Park', kind: 'park', osmId: 'w9' }, [entry({ osmId: 'r2034100' })]);
    expect(c.title).toBe('Wynberg Park');
    expect(c.sub).toBe('Park');
    expect(c.text).toBeUndefined();
    expect(c.sections).toBeUndefined();
    expect(c.checked).toBeUndefined();
  });
  it("joins an OSM outline listed in an entry's alsoOsmIds: a smaller outline inside the place", () => {
    const e = entry({ osmId: 'w466197109', name: 'Lower Tokai (Tokai Forest)', kind: 'park', alsoOsmIds: ['w1564542316'] });
    const c = placeCard({ name: 'Tokai Forest', kind: 'forest', osmId: 'w1564542316' }, [entry({ osmId: 'w1' }), e]);
    expect(c.title).toBe('Lower Tokai (Tokai Forest)');
    expect(c.sub).toBe('Park');
    expect(c.text).toBe('A garden.');
  });
  it('does not join an OSM hit to an own entry that happens to share the id text', () => {
    const c = placeCard({ name: 'X', kind: 'forest', osmId: 'upper-tokai' }, [entry({ id: 'upper-tokai' })]);
    expect(c.text).toBeUndefined();
  });
});

describe('checkedText', () => {
  it('says the date the way a reader does', () => {
    expect(checkedText('2026-12-21')).toBe('Checked 21 Dec 2026');
    expect(checkedText('2027-01-05')).toBe('Checked 5 Jan 2027');
  });
});

describe('placeCamera', () => {
  it('frames our own outline by its bounds', () =>
    expect(placeCamera({ centre: [18.44, -33.97], lz: 11, bounds: [18.43, -33.98, 18.46, -33.96] }))
      .toEqual({ bounds: [18.43, -33.98, 18.46, -33.96] }));
  it("goes to any other place's centre, a level and a half past where its name first draws", () =>
    expect(placeCamera({ centre: [18.432, -33.988], lz: 12 })).toEqual({ center: [18.432, -33.988], zoom: 13.5 }));
  it('is nowhere for an entry with no centre', () => expect(placeCamera({})).toBeNull());
});

describe('plainTap', () => {
  const garden = { name: 'Kirstenbosch', kind: 'garden', ha: 528, osm_id: 'r2034100' };
  const park = { name: 'Table Mountain National Park', kind: 'national_park', ha: 22000, osm_id: 'r338191' };
  const path = { sourceLayer: 'paths', properties: { kind: 'path', name: 'Yellowwood Trail' } };
  // A fake map: what each layer has at the exact point and within the 8 px box.
  const query = (atPoint: Record<string, object[]>, inBox: Record<string, object[]>) =>
    (where: 'point' | 'box', layers: string[]) =>
      layers.flatMap((id) => ((where === 'point' ? atPoint : inBox)[id] ?? []) as { sourceLayer?: string; properties?: Record<string, unknown> }[]);
  const plain = ['paths', 'waterways'];

  it("answers with a place's name at the exact tap point before any path in the box", () => {
    const q = query({ 'parks-label': [{ properties: garden }] }, { paths: [path], 'parks-label': [{ properties: garden }] });
    expect(plainTap(q, plain)).toEqual({ place: { name: 'Kirstenbosch', kind: 'garden', ha: 528, osmId: 'r2034100' } });
  });

  it("takes the name at the point over a smaller place's outline nearby", () => {
    const q = query({ 'parks-label': [{ properties: park }] }, { 'parks-outline': [{ properties: garden }] });
    expect(plainTap(q, plain)).toMatchObject({ place: { name: 'Table Mountain National Park' } });
  });

  it("answers with a plain path in the box before a place's outline", () => {
    const q = query({}, { paths: [path], 'parks-outline': [{ properties: garden }] });
    expect(plainTap(q, plain)).toEqual({ feature: path });
  });

  it("does not let a name merely near the tap beat a path", () => {
    const q = query({}, { paths: [path], 'parks-label': [{ properties: garden }] });
    expect(plainTap(q, plain)).toEqual({ feature: path });
  });

  it('answers with the smallest outline in the box when nothing else is there', () => {
    const q = query({}, { 'parks-outline': [{ properties: park }], 'own-places-outline': [{ properties: { ...garden, osm_id: undefined, id: 'lower-tokai' } }] });
    expect(plainTap(q, plain)).toMatchObject({ place: { name: 'Kirstenbosch', id: 'lower-tokai' } });
  });

  it('is null on open ground', () => {
    expect(plainTap(query({}, {}), plain)).toBeNull();
  });
});
