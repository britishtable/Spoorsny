import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({ calls: [] as { name: string; args: unknown[] }[] }));

// The small map constructs a maplibre-gl Map: mocked as the route page's tests do.
vi.mock('maplibre-gl', () => {
  class Map {
    addControl() { return this; }
    on(event: string, cb: () => void) { if (event === 'load') cb(); return this; }
    addSource(...args: unknown[]) { h.calls.push({ name: 'addSource', args }); return this; }
    addLayer(...args: unknown[]) { h.calls.push({ name: 'addLayer', args }); return this; }
    setFilter() { return this; }
    hasImage() { return false; }
    addImage() { return this; }
    getSource() { return { setData: () => {} }; }
    fitBounds(...args: unknown[]) { h.calls.push({ name: 'fitBounds', args }); return this; }
    remove() {}
  }
  class Marker {
    constructor() { h.calls.push({ name: 'marker', args: [] }); }
    setLngLat() { return this; }
    addTo() { return this; }
    remove() {}
  }
  class AttributionControl {}
  return { Map, Marker, AttributionControl, addProtocol: () => {}, removeProtocol: () => {}, setWorkerUrl: () => {} };
});
vi.mock('$lib/hike/share-image', () => ({ renderShareCard: vi.fn(), shareHike: vi.fn() }));
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {}; add() {} }, PMTiles: class {} }));
vi.mock('$lib/hike/summary', async (real) => {
  const mod = await real<typeof import('$lib/hike/summary')>();
  return { ...mod, buildSummary: vi.fn(mod.buildSummary) };
});

import Page from './+page.svelte';
import { renderShareCard, shareHike } from '$lib/hike/share-image';
import { buildSummary, type HikeSummary } from '$lib/hike/summary';
import { hikes, journalLoaded, logHike, viewer } from '$lib/journal/store';
import { addTracks, applyServerTrack, loadTracks, trackRecords } from '$lib/tracks/store';
import { resetRouteLinesForTests } from '$lib/map/route-lines-data';

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const at = (hh: number, mm: number) => new Date(2026, 11, 21, hh, mm).getTime();

const summary = (over: Partial<HikeSummary> = {}): HikeSummary => ({
  version: 1,
  planned: { distanceM: 5600, ascentM: 350, naismithS: 6132 },
  actual: { distanceM: 5200, ascentM: 320, elapsedS: 7200, movingS: 6000, stoppedS: 1200 },
  pace: 1.08,
  passed: [
    { name: 'Breakfast Rock', kind: 'peak', at: at(9, 42) },
    { name: 'Nursery Ravine', kind: 'path', at: null }
  ],
  shape: [[[18.4, -33.95], [18.4, -33.94]], [[18.4, -33.93], [18.4, -33.92]]],
  routeLine: [[18.4, -33.96], [18.4, -33.91]],
  profile: [{ distanceM: 0, elevationM: 100 }, { distanceM: 2000, elevationM: 400 }, { distanceM: 3000, elevationM: 300 }],
  ...over
});

async function hikeWith(over: Partial<Parameters<typeof logHike>[0]> = {}, s?: HikeSummary) {
  const hk = await logHike({ routeId: null, date: '2026-12-21', notes: '', title: 'Table Mountain', trackId: null, ...over });
  if (s) hikes.update((m) => new Map(m).set(hk.id, { ...m.get(hk.id)!, summary: s }));
  return hk;
}

/** The page as a link opens it: /hike?id=<id>. */
function open(id: string | null) {
  history.replaceState(null, '', id === null ? '/hike' : `/hike?id=${encodeURIComponent(id)}`);
  return render(Page);
}

function routesIndex(entries: { id: string; title: string }[]) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    String(url).endsWith('routes-index.json')
      ? new Response(JSON.stringify(entries))
      : String(url).endsWith('route-lines.geojson')
        ? new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }))
        : new Response('', { status: 404 })
  ));
}

beforeEach(async () => {
  h.calls.length = 0;
  vi.mocked(buildSummary).mockClear();
  vi.mocked(renderShareCard).mockReset().mockResolvedValue(new Blob());
  vi.mocked(shareHike).mockReset().mockResolvedValue();
  resetRouteLinesForTests();
  routesIndex([]);
  await loadTracks();
  viewer.set(null);
  hikes.set(new Map());
  journalLoaded.set(true);
  for (const t of get(trackRecords)) await applyServerTrack(t.id, () => null);
});

describe('The hike summary page', () => {
  it('shows the figures as chips', async () => {
    const hk = await hikeWith({}, summary());
    const { container } = open(hk.id);
    await waitFor(() => expect(container.querySelector('.chips')).toBeTruthy());
    expect([...container.querySelectorAll('.chips li')].map((li) => norm(li.textContent))).toEqual([
      'Distance 5.2 km of 5.6 km planned',
      'Climb 320 m of 350 m planned',
      'Time 1 h 40 moving · 20 min stopped',
      'Pace 1.1× Naismith'
    ]);
  });

  it("is titled by the hike's own name with no route, and dated", async () => {
    const hk = await hikeWith({}, summary());
    open(hk.id);
    expect(norm((await screen.findByRole('heading', { level: 1 })).textContent)).toBe('Table Mountain');
    expect(screen.getByText('21 Dec 2026')).toBeTruthy();
  });

  it("is titled by the route's name when the hike is on one", async () => {
    routesIndex([{ id: 'platteklip', title: 'Platteklip Gorge' }]);
    const hk = await hikeWith({ routeId: 'platteklip', title: '' }, summary());
    open(hk.id);
    await waitFor(() => expect(norm(screen.getByRole('heading', { level: 1 }).textContent)).toBe('Platteklip Gorge'));
  });

  it('lists the landmarks passed with their times, and only the name where the time is hidden', async () => {
    const hk = await hikeWith({}, summary());
    const { container } = open(hk.id);
    await waitFor(() => expect(container.querySelector('.passed')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'Landmarks passed' })).toBeTruthy();
    expect([...container.querySelectorAll('.passed li')].map((li) => norm(li.textContent))).toEqual([
      'Breakfast Rock 09:42',
      'Nursery Ravine'
    ]);
  });

  it('draws the track over the route line on the small map, each run its own line, with no pin', async () => {
    const hk = await hikeWith({}, summary());
    open(hk.id);
    await waitFor(() => expect(h.calls.some((c) => c.name === 'addSource' && c.args[0] === 'summary-track')).toBe(true));
    const source = (id: string) => h.calls.find((c) => c.name === 'addSource' && c.args[0] === id)!.args[1] as { data: unknown };
    expect(source('summary-track').data).toMatchObject({ geometry: { type: 'MultiLineString', coordinates: summary().shape } });
    expect(source('summary-route').data).toMatchObject({ geometry: { type: 'LineString', coordinates: summary().routeLine } });
    const layers = h.calls.filter((c) => c.name === 'addLayer').map((c) => (c.args[0] as { id: string }).id);
    expect(layers.indexOf('summary-track')).toBeGreaterThan(layers.indexOf('summary-route'));
    expect(h.calls.some((c) => c.name === 'marker')).toBe(false);
    // No position to copy: the map is the walk's, not a place's.
    expect(screen.queryByRole('button', { name: 'Copy position' })).toBeNull();
    expect(screen.getByTestId('profile-line')).toBeTruthy();
  });

  it('with no recording: the plan, the time taken, and no track on the map', async () => {
    const hk = await hikeWith({}, summary({
      actual: { distanceM: null, ascentM: null, elapsedS: 7200, movingS: null, stoppedS: null },
      pace: null, shape: [], profile: null, routeLine: null
    }));
    const { container } = open(hk.id);
    await waitFor(() => expect(container.querySelector('.chips')).toBeTruthy());
    expect([...container.querySelectorAll('.chips li')].map((li) => norm(li.textContent))).toEqual([
      'Distance 5.6 km planned', 'Climb 350 m planned', 'Time 2 h'
    ]);
    expect(screen.queryByTestId('locator-map')).toBeNull();
    expect(screen.queryByTestId('profile-line')).toBeNull();
  });

  it('has no photos section when the hike has none', async () => {
    const hk = await hikeWith({}, summary());
    const { container } = open(hk.id);
    await waitFor(() => expect(container.querySelector('.chips')).toBeTruthy());
    expect(screen.queryByText(/photos/i)).toBeNull();
    expect(container.querySelector('.photos')).toBeNull();
  });

  it('says so for a hike that is not on this device, or was deleted', async () => {
    open('nope');
    expect(await screen.findByText("This hike isn't on this device.")).toBeTruthy();
  });

  it('says so for a link with no hike in it', async () => {
    open(null);
    expect(await screen.findByText("This hike isn't on this device.")).toBeTruthy();
  });

  it('waits for the journal before saying a hike is missing', async () => {
    journalLoaded.set(false);
    open('nope');
    expect(screen.queryByText("This hike isn't on this device.")).toBeNull();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('a hike with a track and no summary offers Make a summary, which builds and keeps one', async () => {
    const [t] = await addTracks([{
      name: 'Walk', marks: [],
      segments: [Array.from({ length: 21 }, (_, i) => [18.4, -33.95 + i * 0.00125, 100 + i * 5, at(8, 0) + i * 90_000] as [number, number, number, number])]
    }], 'recorded');
    const hk = await hikeWith({ trackId: t.id, hideEnds: true });
    const { container } = open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Make a summary' }));
    await waitFor(() => expect(get(hikes).get(hk.id)!.summary).toBeTruthy());
    expect(buildSummary).toHaveBeenCalledOnce();
    expect(vi.mocked(buildSummary).mock.calls[0][0]).toMatchObject({ plan: null, passes: [], hideEnds: true });
    expect(get(hikes).get(hk.id)!.summary!.actual.distanceM).toBeGreaterThan(2000);
    await waitFor(() => expect(container.querySelector('.chips')).toBeTruthy());
  });

  it('a hike on a route whose line cannot be had still makes a summary, without a plan', async () => {
    const [t] = await addTracks([{ name: 'Walk', marks: [], segments: [[[18.4, -33.95, 100, 1_000], [18.4, -33.94, 200, 900_000]]] }], 'recorded');
    const hk = await hikeWith({ trackId: t.id, routeId: 'gone', title: '' });
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Make a summary' }));
    await waitFor(() => expect(get(hikes).get(hk.id)!.summary).toBeTruthy());
    expect(get(hikes).get(hk.id)!.summary!.planned).toBeNull();
  });

  it('a hike with no track and no summary offers nothing to make', async () => {
    const hk = await hikeWith();
    open(hk.id);
    expect(await screen.findByText('This hike has no summary.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make a summary' })).toBeNull();
  });

  it('shares an image of the title, day, figures and the summary shape, busy while it is made', async () => {
    const hk = await hikeWith({}, summary());
    open(hk.id);
    let done!: (b: Blob) => void;
    vi.mocked(renderShareCard).mockReturnValue(new Promise((r) => (done = r)));
    await fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect((screen.getByRole('button', { name: 'Making image…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(vi.mocked(renderShareCard).mock.calls[0][0]).toMatchObject({
      title: 'Table Mountain',
      date: '21 Dec 2026',
      distance: '5.2 km of 5.6 km planned',
      climb: '320 m of 350 m planned',
      time: '1 h 40 moving · 20 min stopped',
      shape: summary().shape
    });
    const blob = new Blob(['x']);
    done(blob);
    await waitFor(() => expect(shareHike).toHaveBeenCalledWith(blob, 'Table Mountain'));
    expect(await screen.findByRole('button', { name: 'Share' })).toBeTruthy();
  });

  it('says so when the image cannot be shared', async () => {
    const hk = await hikeWith({}, summary());
    vi.mocked(shareHike).mockRejectedValue(new Error('no'));
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(norm((await screen.findByRole('alert')).textContent)).toBe("Couldn't share the image. Try again.");
  });
});
