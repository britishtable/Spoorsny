import { fireEvent, render, screen } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { goto } from '$app/navigation';
import { describe, expect, it, vi } from 'vitest';
import { placeRequest } from '$lib/map/place-request';
import type { PlaceEntry } from '$lib/map/places';
import Trailhead from './Trailhead.svelte';
import type { TrailheadEntry } from '$lib/data/trailheads';

const entry: TrailheadEntry = {
  id: 'neck', name: 'Constantia Nek', lon: 18.40548, lat: -34.01143, parking: 'Main car park', routes: [],
  sources: [{ title: 'MM', url: 'https://sites.google.com/x' }], checked: '2026-12-22'
};

vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => {}) }));

const forest: PlaceEntry = {
  id: 'cecilia-forest', name: 'Cecilia Forest', kind: 'forest', about: 'A forest.', fee: { chip: 'Free' },
  centre: [18.42, -34.0], sources: [{ title: 't', url: 'https://example.org/' }], checked: '2026-12-22'
};

describe('Trailhead', () => {
  it("opens its place's card on the map from the Gates and fees line", async () => {
    render(Trailhead, { entry: { ...entry, placeId: forest.id }, place: forest });
    expect(screen.queryByText('Gates and fees: see Cecilia Forest.')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Gates and fees: see Cecilia Forest' }));
    expect(get(placeRequest)).toEqual({
      name: 'Cecilia Forest', kind: 'forest', lon: 18.42, lat: -34.0, regionId: 'cape-town', park: forest
    });
    expect(goto).toHaveBeenCalledWith('/');
  });

  it('draws the card and a primary Navigate here that drives there in the maps app', () => {
    const { container } = render(Trailhead, { entry, now: new Date(2026, 11, 22) });
    expect(container.querySelector('ul.chips')?.textContent).toContain('Main car park');
    const go = screen.getByRole('link', { name: 'Navigate here' });
    expect(go.getAttribute('href')).toBe('https://www.google.com/maps/dir/?api=1&destination=-34.01143,18.40548&travelmode=driving');
    expect(go.classList.contains('ks-btn-primary')).toBe(true);
  });
});
