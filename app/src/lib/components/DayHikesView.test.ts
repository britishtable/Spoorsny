import { cleanup, render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import DayHikesView from './DayHikesView.svelte';
import { entry } from './area-fixtures.test-helpers';
import { FULL_LENGTH, FULL_RANGE, purposeRows, type PurposeState } from '../data/purposes';

const at = { coords: { lat: -33.95, lon: 18.41, zoom: 14 }, coordsSource: 'line' as const };
const ALL = [
  entry('pipe', ['Table-Mountain'], { ...at, title: 'Pipe Track', source: 'openstreetmap', hasLine: true, distanceM: 6240, difficulty: 'Hiking (SAC T1)' }),
  entry('platteklip', ['Table-Mountain'], { ...at, title: 'Platteklip Gorge', grade: '1*: Quick & easy.', gradeSource: 'label', hasLine: true, distanceM: 2067 }),
  entry('newlands', ['Table-Mountain'], { ...at, title: 'Newlands Forest', grade: '1', gradeSource: 'label' }),
  entry('india', ['Table-Mountain'], { ...at, title: 'India Venster', grade: '3 ***', gradeSource: 'label', hasLine: true, distanceM: 2500 }),
  // No grade from the guide: listed, but apart.
  entry('fountain', ['Table-Mountain'], { ...at, title: 'Fountain Ledges', hasLine: true, distanceM: 3100 }),
  // Rated hard by OpenStreetMap, and a line too long for a day: neither is a day hike.
  entry('ledge', ['Table-Mountain'], { ...at, title: 'Right Face', source: 'openstreetmap', hasLine: true, distanceM: 900, difficulty: 'Alpine hiking (SAC T4)' }),
  entry('far', ['Table-Mountain'], { ...at, title: 'Sentinel to Cathedral', source: 'openstreetmap', hasLine: true, distanceM: 54105 })
];
const every: PurposeState = { id: 'day-hikes', grades: FULL_RANGE, lengths: FULL_LENGTH };

const mount = (purpose: PurposeState = every, over: Record<string, unknown> = {}) => {
  const props = {
    purpose, routes: purposeRows(ALL, purpose), widest: purposeRows(ALL, every), places: [], centre: [0, 0] as [number, number],
    area: null, regionName: 'Cape Town', doneIds: new Set<string>(), stepUp: null, elsewhere: null,
    onchange: vi.fn(), onback: vi.fn(), onclear: vi.fn(), onplace: vi.fn(), onregion: vi.fn(), ...over
  };
  render(DayHikesView, { props });
  return props;
};
const rows = () => screen.getAllByTestId('route-link').map((r) => r.querySelector('.title')?.textContent?.replace(/\s+/g, ' ').trim());
const heads = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('DayHikesView', () => {
  it('lists the written guides, the mapped paths, then the guides with no grade, each under its heading; no scramble, hard path or over-long line', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Day hikes in Cape Town · 4' })).toBeTruthy();
    expect(heads()).toEqual(['Written guides', 'Mapped paths', 'Guides with no grade']);
    expect(rows()).toEqual(['Platteklip Gorge2.1 km', 'Newlands Forest', 'Pipe Track6.2 km', 'Fountain Ledges3.1 km']);
  });

  it('tells the reader, under the last heading only, to read the guide before choosing', () => {
    mount();
    const note = screen.getByText('The guide gives these no grade, so how hard they are is not known. Read the guide before choosing one.');
    expect(note.previousElementSibling?.textContent).toBe('Guides with no grade');
    expect(document.querySelectorAll('.group-note')).toHaveLength(1);
  });

  it('says nothing of ungraded guides where there are none', () => {
    mount(every, { routes: purposeRows(ALL.slice(0, 3), every) });
    expect(heads()).toEqual(['Written guides', 'Mapped paths']);
    expect(screen.queryByText(/no grade/)).toBeNull();
  });

  it('gives a group no heading when it has no rows', () => {
    mount(every, { routes: purposeRows(ALL.slice(0, 1), every) });
    expect(heads()).toEqual(['Mapped paths']);
  });

  it('says nothing of unmeasured routes while every length is shown', () => {
    mount();
    expect(screen.queryByText(/no measured length/)).toBeNull();
  });

  it('with the length narrowed, leaves out the route with no measured length and says how many', () => {
    mount({ ...every, lengths: { lo: 2, hi: 3 } });
    expect(rows()).toEqual(['Platteklip Gorge2.1 km', 'Pipe Track6.2 km', 'Fountain Ledges3.1 km']);
    expect(screen.getByText('1 route here has no measured length and is not shown.')).toBeTruthy();
  });

  it('a walk there and back is said to be so, and is filed by the whole of it', () => {
    // A 4 km line, walked both ways: the index holds the 8 km of the walk.
    const falls = [...ALL, entry('falls', ['Table-Mountain'], { ...at, title: 'High Falls', source: 'openstreetmap', hasLine: true, distanceM: 8000, shape: 'out-and-back' })];
    const between = (lo: number, hi: number) => purposeRows(falls, { ...every, lengths: { lo, hi } }).map((e) => e.id);
    expect(between(3, 3)).toContain('falls');
    expect(between(2, 2)).not.toContain('falls');
    mount(every, { routes: purposeRows(falls, every), widest: purposeRows(falls, every) });
    expect(rows()).toContain('High Falls8.0 km there and back');
  });

  it('a line drawn in pieces is said to be what is mapped; with gaps it is left out of a narrowed length, and that is said', () => {
    const gaps = [...ALL, entry('bisley', ['kzn-midlands'], { ...at, title: 'Bisley Hiking Trail', source: 'kaapspoor', basis: 'osm', hasLine: true, distanceM: 3507, pieces: 'apart' }),
      entry('apostles', ['Table-Mountain'], { ...at, title: 'Twelve Apostles', source: 'openstreetmap', hasLine: true, distanceM: 7590, pieces: 'joined' })];
    const narrowed = { ...every, lengths: { lo: 2, hi: 2 } };
    mount(every, { routes: purposeRows(gaps, every), widest: purposeRows(gaps, every) });
    expect(rows()).toContain('Bisley Hiking Trail3.5 km mapped');
    expect(rows()).toContain('Twelve Apostles7.6 km main line');
    expect(screen.queryByText(/mapped only in part/)).toBeNull();
    cleanup();
    mount(narrowed, { routes: purposeRows(gaps, narrowed), widest: purposeRows(gaps, every) });
    expect(rows().join()).not.toContain('Bisley');
    expect(screen.getByText('1 route here is mapped only in part, so its whole length is not known, and it is not shown.')).toBeTruthy();
  });

  it('counts several', () => {
    const more = [...ALL, entry('disa', ['Table-Mountain'], { ...at, title: 'Disa River Walk' })];
    const narrowed = { ...every, lengths: { lo: 3, hi: 3 } };
    mount(narrowed, { routes: purposeRows(more, narrowed), widest: purposeRows(more, every) });
    expect(screen.getByText('2 routes here have no measured length and are not shown.')).toBeTruthy();
  });

  it('a length button asks for the new range, keeping the purpose', async () => {
    const p = mount();
    await fireEvent.click(screen.getByRole('button', { name: '5–10 km' }));
    expect(p.onchange).toHaveBeenCalledWith({ ...every, lengths: { lo: 3, hi: 3 } });
  });

  it('with none at the length chosen, says so and keeps the buttons to widen it', () => {
    mount({ ...every, lengths: { lo: 4, hi: 4 } });
    expect(screen.getByText('No day hikes of this length in Cape Town.')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Line length' })).toBeTruthy();
  });

  it('with none in the region at all, offers the region that has some and no length buttons', async () => {
    const p = mount(every, { routes: [], widest: [], regionName: 'Nowhere', elsewhere: { regionId: 'cape-town', regionName: 'Cape Town', count: 124 } });
    expect(screen.getByText('No day hikes in Nowhere yet.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Line length' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'See the 124 in Cape Town' }));
    expect(p.onregion).toHaveBeenCalledWith('cape-town');
  });

  it('names the area entered', () => {
    mount(every, { area: { id: 'table-mountain', name: 'Table Mountain', short: 'Table Mountain', parent: null, color: '#000', overview: '', popular: [] } });
    expect(screen.getByRole('heading', { name: 'Day hikes in Table Mountain · 4' })).toBeTruthy();
  });
});
