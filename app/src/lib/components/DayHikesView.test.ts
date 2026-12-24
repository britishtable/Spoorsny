import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import DayHikesView from './DayHikesView.svelte';
import { entry } from './area-fixtures.test-helpers';
import { FULL_LENGTH, FULL_RANGE, purposeRows, type PurposeState } from '../data/purposes';

const at = { coords: { lat: -33.95, lon: 18.41, zoom: 14 }, coordsSource: 'line' as const };
const ALL = [
  entry('pipe', ['Table-Mountain'], { ...at, title: 'Pipe Track', source: 'openstreetmap', hasLine: true, distanceM: 6240, difficulty: 'Hiking (SAC T1)' }),
  entry('platteklip', ['Table-Mountain'], { ...at, title: 'Platteklip Gorge', grade: '1*: Quick & easy.', hasLine: true, distanceM: 2067 }),
  entry('newlands', ['Table-Mountain'], { ...at, title: 'Newlands Forest', grade: '1' }),
  entry('india', ['Table-Mountain'], { ...at, title: 'India Venster', grade: '3 ***', hasLine: true, distanceM: 2500 })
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
  it('lists the written guides, then the mapped paths, each group under its heading, and no scramble', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Day hikes in Cape Town · 3' })).toBeTruthy();
    expect(heads()).toEqual(['Written guides', 'Mapped paths']);
    expect(rows()).toEqual(['Platteklip Gorge2.1 km', 'Newlands Forest', 'Pipe Track6.2 km']);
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
    expect(rows()).toEqual(['Platteklip Gorge2.1 km', 'Pipe Track6.2 km']);
    expect(screen.getByText('1 route here has no measured length and is not shown.')).toBeTruthy();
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
    expect(screen.getByRole('heading', { name: 'Day hikes in Table Mountain · 3' })).toBeTruthy();
  });
});
