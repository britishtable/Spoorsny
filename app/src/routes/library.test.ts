import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Page from './+page.svelte';
import { clearSelection } from '$lib/map/selection';
import { currentRegion, regionById } from '$lib/map/region';
import type { RouteContent, RouteIndexEntry } from '$lib/data/types';
import type { AreaDef } from '$lib/data/area-map';

// Real Table Mountain coordinates, not 0,0: the page only offers routes the
// shipped region covers (see entriesInRegion), and 0,0 is in the Gulf of Guinea.
const entries: RouteIndexEntry[] = [
  { id: 'tm-aw-blind-gully', title: 'Blind Gully', area: ['Table-Mountain', 'atlantic-west'],
    coords: { lat: -33.97, lon: 18.39, zoom: 15 }, coordsSource: 'crawl', coordsAccuracyM: null, coordsOsm: null,
    mentionedPaths: [],
    hasLine: false,
    grade: '3 ***', gradeSource: 'label', graded: true, time: null, heightGain: null, isFullEntry: true, source: 'mountain-meanders', difficulty: null }
];

// The page measures its map pane for the floating area card; jsdom has no
// ResizeObserver, and nothing here depends on a size.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const areas: AreaDef[] = [
  { id: 'table-mountain', name: 'Table Mountain', short: 'Table Mountain', parent: null, color: '#9c5b3c',
    overview: 'The mountain.', popular: [] },
  { id: 'table-mountain--atlantic-west', name: 'Atlantic (West)', short: 'Twelve Apostles', parent: 'table-mountain',
    color: '#d9822b', overview: 'The west.', popular: [] }
];

// The opening panel lists areas, not routes (the area map). A route outside every area is
// listed there under "Other routes", which is how these tests get a route row to act on.
const lone: RouteIndexEntry = { ...entries[0], id: 'osm-4', title: 'Sea Point Promenade Walk', area: ['cape-town'],
  coords: { lat: -33.91, lon: 18.39, zoom: 14 }, coordsSource: 'line', grade: null, graded: false, source: 'openstreetmap' };

describe('library page', () => {
  it("opens on the area list, with each area's route count", () => {
    render(Page, { data: { entries, areas, areaPages: [] } });
    expect(screen.getByRole('heading', { name: /Spoorsny/i })).toBeTruthy();
    // Top-level areas only: a side is reached through Table Mountain.
    expect(screen.getByRole('button', { name: 'Table Mountain, 1 route' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Twelve Apostles/ })).toBeNull();
    expect(screen.queryByTestId('route-link')).toBeNull();
  });

  it('has no search box in the panel, only the one-word filter', () => {
    render(Page, { data: { entries, areas, areaPages: [] } });
    expect(screen.queryByLabelText('Search routes')).toBeNull();
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
    expect(screen.queryByLabelText('Done status')).toBeNull();
  });

  it('offers only areas the shipped region covers', async () => {
    // The camera is clamped to the region and no basemap exists beyond it, so
    // listing Cape Country offered 51 routes that could never be reached.
    const capeCountry: RouteIndexEntry = {
      ...entries[0], id: 'cc-swartberg', title: 'Swartberg Gully', area: ['cape-country', 'cape-karoo'],
      coords: { lat: -33.35, lon: 22.05, zoom: 15 }
    };
    render(Page, { data: { entries: [...entries, capeCountry], areas, areaPages: [] } });
    expect(screen.getByRole('button', { name: 'Table Mountain, 1 route' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Swartberg/ })).toBeNull();
    expect(screen.queryByText('Cape Country')).toBeNull();
  });

  it('lists unlocated routes alongside located ones, since the map cannot show them', async () => {
    const unlocated = { ...lone, id: 'nowhere', title: 'Nowhere Gully', coords: null, coordsSource: null };
    render(Page, { data: { entries: [...entries, lone, unlocated], areas, areaPages: [] } });
    expect(screen.getByRole('link', { name: /Nowhere/ })).toBeTruthy();
    expect(screen.getAllByLabelText('no location').length).toBe(1);
  });
});

describe('library page selection', () => {
  const content: RouteContent = {
    ...entries[0],
    // The index's hike summary is not the content's whole hike; this route is no hike.
    multiDay: undefined,
    sections: { Overview: 'A long walk up a big hill.' },
    description: 'Overview:\nA long walk up a big hill.',
    related: [], attachments: [], photoCount: 0,
    sourceUrl: 'https://example.invalid/route',
    segments: [],
    lineStats: null
  };

  beforeEach(() => {
    clearSelection();
    vi.stubGlobal('fetch', async () => ({
      ok: true, status: 200, json: async () => ({ ...content, ...lone })
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearSelection();
  });

  it('shows the route tree and no preview when nothing is selected', async () => {
    render(Page, { data: { entries: [...entries, lone], areas, areaPages: [] } });
    expect(screen.getByTestId('route-link')).toBeTruthy();
    expect(screen.queryByLabelText('Route preview')).toBeNull();
  });

  it('swaps the panel to the preview when a route is selected', async () => {
    render(Page, { data: { entries: [...entries, lone], areas, areaPages: [] } });
    await fireEvent.click(screen.getByTestId('route-link'));

    await waitFor(() => expect(screen.getByTestId('preview-body')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'Sea Point Promenade Walk' })).toBeTruthy();
    // The list and the filter give way to the preview: leaving the filter
    // up would let the user filter the very route they are reading out of the list.
    expect(screen.queryByTestId('route-link')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull();
  });

  it('returns to the tree when the preview is closed', async () => {
    render(Page, { data: { entries: [...entries, lone], areas, areaPages: [] } });
    await fireEvent.click(screen.getByTestId('route-link'));
    await waitFor(() => expect(screen.getByTestId('preview-body')).toBeTruthy());

    await fireEvent.click(screen.getByRole('button', { name: /close/i }));

    await waitFor(() => expect(screen.getByTestId('route-link')).toBeTruthy());
    expect(screen.queryByLabelText('Route preview')).toBeNull();
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
  });

  it('lists a region without areas as plain routes', () => {
    currentRegion.set(regionById('hex-river'));
    const hexRoute: RouteIndexEntry = { ...entries[0], id: 'hex-river--pells-perry', title: 'Pells Hut → Perry Refuge',
      area: ['hex-river'], coords: { lat: -33.4, lon: 19.6, zoom: 14 }, coordsSource: 'line', grade: null, graded: false,
      source: 'kaapspoor' };
    const { unmount } = render(Page, { data: { entries: [hexRoute], areas, areaPages: [] } });
    try {
      expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
      expect(screen.getByRole('heading', { name: 'Routes' })).toBeTruthy();
      expect(screen.getByRole('link', { name: /Pells Hut → Perry Refuge/ })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Hiking areas' })).toBeNull();
    } finally {
      // Unmounted first: switching back with the map still mounted runs a real style switch,
      // which needs web workers jsdom does not have.
      unmount();
      currentRegion.set(regionById('cape-town'));
    }
  });

  it('lists routes outside every area under Other routes, after the areas', () => {
    const promenade: RouteIndexEntry = { ...entries[0], id: 'osm-4', title: 'Sea Point Promenade Walk', area: ['cape-town'],
      coords: { lat: -33.91, lon: 18.39, zoom: 14 }, coordsSource: 'line', grade: null, graded: false, source: 'openstreetmap' };
    render(Page, { data: { entries: [...entries, promenade], areas, areaPages: [] } });
    expect(screen.getByRole('button', { name: 'Table Mountain, 1 route' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Other routes' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Sea Point Promenade Walk/ })).toBeTruthy();
  });
});
