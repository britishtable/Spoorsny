import { describe, expect, it } from 'vitest';
import { trailheadCard, trailheadPlace, trailheadFeatures, type TrailheadEntry } from './trailheads';
import type { PlaceEntry } from '../map/places';

const now = new Date(2026, 11, 22);

const garden: PlaceEntry = {
  osmId: 'r2034100', name: 'Kirstenbosch', kind: 'garden', about: 'A garden.',
  fee: { chip: 'R110 SA adults' },
  hours: [{ months: [9, 3], open: '08:00', close: '19:00' }, { months: [4, 8], open: '08:00', close: '18:00' }],
  gates: [1, 2, 3].map((n) => ({ name: `Gate ${n}`, note: 'n', osm: 'n1', lon: 18.4, lat: -33.9 })),
  sources: [{ title: 'SANBI', url: 'https://www.sanbi.org/' }], checked: '2026-12-22'
};

const gate1: TrailheadEntry = {
  id: 'kirstenbosch-gate-1', name: 'Kirstenbosch Gate 1', lon: 18.43384, lat: -33.98952,
  parking: 'Free', gate: 'Gate 1', fee: 'R1', placeId: 'r2034100', howToGetThere: 'Take the M3.',
  routes: ['a'], sources: [{ title: 'SANBI', url: 'https://www.sanbi.org/x' }], checked: '2026-12-22'
};

const chips = (c: ReturnType<typeof trailheadCard>) => (c.chips ?? []).map((x) => `${x.label}: ${x.value}`);
const bare: TrailheadEntry = { ...gate1, placeId: undefined, parking: undefined, gate: undefined, fee: undefined, howToGetThere: undefined };

describe('trailheadCard', () => {
  it("takes Fee and Hours from the place, without repeating its gate list", () => {
    const card = trailheadCard(gate1, garden, now);
    expect(card.title).toBe('Kirstenbosch Gate 1');
    expect(chips(card)).toEqual(['Parking: Free', 'Gate: Gate 1', 'Hours: 08:00–19:00 today', 'Fee: R110 SA adults']);
    expect(card.summary).toBe('Gates and fees: see Kirstenbosch.');
    expect(JSON.stringify(card)).not.toContain('Gate 2');
    expect(card.sections).toEqual([{ heading: 'How to get there', body: { type: 'text', paragraphs: ['Take the M3.'] } }]);
    expect(card.sources).toEqual([{ title: 'SANBI', url: 'https://www.sanbi.org/x', host: 'sanbi.org' }]);
    expect(card.checked).toBe('2026-12-22');
  });

  it('uses its own facts with no place', () => {
    const card = trailheadCard(
      { ...gate1, placeId: undefined, hours: [{ months: [1, 12], open: '07:00', close: '17:00' }] }, null, now);
    expect(chips(card)).toEqual(['Parking: Free', 'Gate: Gate 1', 'Hours: 07:00–17:00 today', 'Fee: R1']);
    expect(card.summary).toBeUndefined();
  });

  it('says nothing about a fact it has not got, and does not send the reader to a place without gates or fees', () => {
    const card = trailheadCard(bare, { ...garden, fee: undefined, hours: undefined, gates: undefined }, now);
    expect(card.chips).toBeUndefined();
    expect(card.summary).toBeUndefined();
    expect(card.sections).toBeUndefined();
  });

  const warnings = (safety: TrailheadEntry['safety']) => {
    const sec = trailheadCard({ ...bare, safety }, null, now).sections![0];
    return { sec, items: sec.body.type === 'list' ? sec.body.items : [] };
  };

  it('marks a warning older than 180 days, or undated, "may have changed"', () => {
    const { sec, items } = warnings([
      { text: 'Break-ins here.', date: '2026-03-01', by: 'SAPS' },
      { text: 'Lock up.', date: '', by: 'SANParks' }
    ]);
    expect(sec.heading).toBe('Parking safety');
    expect(sec.firstLine).toBeUndefined();
    expect(items).toEqual([
      'Break-ins here. (SAPS, 1 Mar 2026; may have changed)',
      'Lock up. (SANParks, undated; may have changed)'
    ]);
  });

  it('shows a current warning first, seen while the section is shut', () => {
    const { sec, items } = warnings([
      { text: 'Old.', date: '2019-06-20', by: 'A' },
      { text: 'New.', date: '2026-12-01', by: 'B' }
    ]);
    expect(sec.firstLine).toBe('New. (B, 1 Dec 2026)');
    expect(items).toEqual(['Old. (A, 20 Jun 2019; may have changed)']);
  });
});

describe('trailheadPlace and trailheadFeatures', () => {
  it('finds the place by either id', () => {
    expect(trailheadPlace(gate1, [garden])).toBe(garden);
    expect(trailheadPlace({ ...gate1, placeId: 'own' }, [{ ...garden, osmId: undefined, id: 'own' }])?.id).toBe('own');
    expect(trailheadPlace(bare, [garden])).toBeNull();
  });

  it('makes a point for the map, carrying the landmark name it merges with', () => {
    const fc = trailheadFeatures([{ ...gate1, landmark: 'Gate 1' }]);
    expect(fc.features[0]).toEqual({
      type: 'Feature', geometry: { type: 'Point', coordinates: [18.43384, -33.98952] },
      properties: { id: 'kirstenbosch-gate-1', name: 'Kirstenbosch Gate 1', landmark: 'Gate 1' }
    });
  });
});
