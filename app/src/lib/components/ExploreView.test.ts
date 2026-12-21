import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import ExploreView from './ExploreView.svelte';
import PlaceRow from './PlaceRow.svelte';
import KindChips from './KindChips.svelte';
import { def } from './area-fixtures.test-helpers';
import { FULL_RANGE, type PurposeState } from '../data/purposes';
import type { Landmark } from '../map/landmarks';

const place = (name: string, kind: string, lon: number, text = `${name} has a story. And more.`): Landmark => ({
  name, kind, lon, lat: 0, text, sources: [{ title: 't', url: 'https://x.test/' }]
});
const PLACES = [
  place('Far Cave', 'cave', 0.2),
  place('Old Fort', 'history', 0.5),
  place('Near Cave', 'cave', 0.01),
  place('Big Peak', 'peak', 0.1)
];

const mount = (over: Record<string, unknown> = {}) => {
  const props = {
    purpose: { id: 'explore', grades: FULL_RANGE, hidden: [] } as PurposeState,
    routes: [], places: PLACES, centre: [0, 0] as [number, number], area: null, regionName: 'Cape Town',
    doneIds: new Set<string>(), stepUp: null,
    onchange: vi.fn(), onback: vi.fn(), onclear: vi.fn(), onplace: vi.fn(),
    ...over
  };
  render(ExploreView, { props });
  return props;
};

describe('ExploreView', () => {
  it('heads the list with the count, groups by kind with history first, nearest first within a kind', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Explore in Cape Town · 4' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['History', 'Caves', 'Peaks']);
    // The place rows are the buttons with a description; the kind chips have none.
    const rows = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-describedby'));
    expect(rows.map((r) => r.querySelector('[id$="-name"]')?.textContent)).toEqual(['Old Fort', 'Near Cave', 'Far Cave', 'Big Peak']);
  });

  it('lists the parks, forests and gardens first, counted with the rest, and hands one to onplace', async () => {
    const park = { ...place('Cecilia Forest', 'forest', 0.3), park: { name: 'Cecilia Forest' } };
    const { onplace } = mount({ parks: [park] });
    expect(screen.getByRole('heading', { name: 'Explore in Cape Town · 5' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Places', 'History', 'Caves', 'Peaks']);
    await fireEvent.click(screen.getByRole('button', { name: 'Cecilia Forest' }));
    expect(onplace).toHaveBeenCalledWith(park);
  });

  it('a row hands its place to onplace', async () => {
    const { onplace } = mount();
    await fireEvent.click(screen.getByRole('button', { name: 'Near Cave' }));
    expect(onplace).toHaveBeenCalledWith(PLACES[2]);
  });

  it('a kind turned off leaves the list and stays offered, pressed off', async () => {
    const { onchange } = mount({ purpose: { id: 'explore', grades: FULL_RANGE, hidden: ['cave'] } });
    expect(screen.getByRole('heading', { name: 'Explore in Cape Town · 2' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Near Cave' })).toBeNull();
    const caves = screen.getByRole('group', { name: 'Kinds' }).querySelectorAll('button');
    expect([...caves].map((b) => `${b.textContent?.trim()}:${b.getAttribute('aria-pressed')}`))
      .toEqual(['History:true', 'Caves:false', 'Peaks:true']);
    await fireEvent.click(screen.getByRole('button', { name: 'Peaks' }));
    expect(onchange).toHaveBeenCalledWith({ id: 'explore', grades: FULL_RANGE, hidden: ['cave', 'peak'] });
  });

  it('every kind turned off says so, and the kinds are still there to turn back on', () => {
    mount({ purpose: { id: 'explore', grades: FULL_RANGE, hidden: ['cave', 'history', 'peak'] } });
    expect(screen.getByText('No places of the kinds chosen in Cape Town.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Caves' })).toBeTruthy();
  });

  it('a region with none says so and offers to show everything', async () => {
    const { onclear } = mount({ places: [] });
    expect(screen.getByText('No places with a write-up in Cape Town.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Kinds' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(onclear).toHaveBeenCalledTimes(1);
  });

  it('in an area, names it and offers the way back', async () => {
    const { onback } = mount({ area: def('lh', "Lion's Head", null) });
    expect(screen.getByRole('heading', { name: "Explore in Lion's Head · 4" })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: '← All of Cape Town' }));
    expect(onback).toHaveBeenCalledTimes(1);
  });

  it('while the write-ups load, says so rather than showing an empty list', () => {
    mount({ places: null });
    expect(screen.getByRole('status').textContent).toBe('Reading the write-ups…');
    expect(screen.queryByText(/No places/)).toBeNull();
  });
});

describe('PlaceRow', () => {
  it('is named by the place, described by its first sentence', async () => {
    const onchoose = vi.fn();
    render(PlaceRow, { props: { place: PLACES[1], onchoose } });
    const row = screen.getByRole('button', { name: 'Old Fort' });
    expect(document.getElementById(row.getAttribute('aria-describedby')!)?.textContent).toBe('Old Fort has a story.');
    await fireEvent.click(row);
    expect(onchoose).toHaveBeenCalledWith(PLACES[1]);
  });
});

describe('KindChips', () => {
  it('is a group labelled Kinds whose pressed buttons are the kinds shown', async () => {
    const onchange = vi.fn();
    render(KindChips, { props: { kinds: ['history', 'cave'], hidden: ['cave'], onchange } });
    expect(screen.getByRole('button', { name: 'History' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Caves' }).getAttribute('aria-pressed')).toBe('false');
    await fireEvent.click(screen.getByRole('button', { name: 'Caves' }));
    expect(onchange).toHaveBeenCalledWith([]);
    await fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(onchange).toHaveBeenLastCalledWith(['cave', 'history']);
  });
});
