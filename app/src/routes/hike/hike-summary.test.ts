import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const nav = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);
vi.mock('$lib/hike/share-image', () => ({ renderShareCard: vi.fn(), shareHike: vi.fn() }));
const terrain = vi.hoisted(() => ({ read: async (): Promise<{ size: number; data: Uint8ClampedArray } | null> => null }));
vi.mock('$lib/tracks/terrain-reader', () => ({ terrainReader: () => () => terrain.read() }));
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {}; add() {} }, PMTiles: class {} }));
vi.mock('$lib/hike/summary', async (real) => {
  const mod = await real<typeof import('$lib/hike/summary')>();
  return { ...mod, buildSummary: vi.fn(mod.buildSummary) };
});

import Page from './+page.svelte';
import { renderShareCard, shareHike } from '$lib/hike/share-image';
import { syntheticWalk } from '$lib/hike/fixtures/synthetic-walk';
import { buildSummary, type MeasuredSummary } from '$lib/hike/summary';
import { configureSession, restoreSession } from '$lib/account/session';
import { applyServerHike, hikes, journalLoaded, journalUnreadable, logHike, setSummary, viewer } from '$lib/journal/store';
import { measuredSummary, withSummary } from '$lib/library/figures';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { failMove, movedAgain } from '$lib/library/failed-move-fixture';
import { asLine } from '$lib/library/move';
import { clearLibrary } from '$lib/library/seed-fixtures';
import { followPoints } from '$lib/library/points';
import type { Hike } from '$lib/data/types';
import { min, point, trimmed, twelve } from '$lib/hike/fixtures/twelve';
import type { ParsedTrack } from '$lib/tracks/gpx';
import { newLine } from '$lib/tracks/measure';
import { loadTracks, trackRecords } from '$lib/tracks/store';
import { resetRouteLinesForTests } from '$lib/map/route-lines-data';

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const at = (hh: number, mm: number) => new Date(2026, 11, 21, hh, mm).getTime();

const summary = (over: Partial<MeasuredSummary> = {}): MeasuredSummary => ({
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

const change = (id: string, over: Partial<Hike>) => hikes.update((m) => new Map(m).set(id, { ...m.get(id)!, ...over }));
/** A hike with this summary, the figures in it the hike's own, and with a recorded line where one is given. */
async function hikeWith(over: Partial<Parameters<typeof logHike>[0]> = {}, s?: MeasuredSummary, line?: ParsedTrack) {
  const id = crypto.randomUUID();
  const hk = await logHike({ id, routeId: null, date: '2026-12-21', notes: '', title: 'Table Mountain', ...over }, line && newLine(id, line, 'recorded'));
  if (s) {
    const { distanceM, ascentM, movingS } = s.actual;
    change(id, { ...withSummary(get(hikes).get(id)!, s), distanceM, ascentM, movingS, measuredOn: s.actual.terrain });
  }
  return hk;
}
/** A line on the account whose points are not here. */
const AWAY = (() => { const { line, visible } = asLine(trackOf({ id: 't1', uploaded: true, needsFile: true, segments: [] })); return { line, visible }; })();
const summaryNow = (id: string) => measuredSummary(get(hikes).get(id)!);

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
  terrain.read = async () => null;
  vi.mocked(buildSummary).mockClear();
  vi.mocked(renderShareCard).mockReset().mockResolvedValue(new Blob());
  vi.mocked(shareHike).mockReset().mockResolvedValue();
  resetRouteLinesForTests();
  routesIndex([]);
  await loadTracks();
  viewer.set(null);
  journalLoaded.set(true);
  await clearLibrary();
});

describe('The hike summary page', () => {
  it("reads the figures from the whole recording, whatever was kept, with the ends hidden", async () => {
    const w = syntheticWalk();
    const elapsedS = w.truth.elapsedS;
    // As an older build kept them: the phone's own heights summed, and the zigzags taken for a stop.
    const hk = await hikeWith({ hideEnds: true }, summary({
      planned: { distanceM: 8300, ascentM: 1002, naismithS: 11988 },
      actual: { distanceM: 6305, ascentM: 19452, elapsedS, movingS: 4030, stoppedS: 1100 }, pace: 0.07
    }), { name: 'Walk', segments: w.segments, marks: [] });
    const { container } = open(hk.id);
    const chips = () => Object.fromEntries([...container.querySelectorAll('.chips li')].map((li) => {
      const [, label, value] = /^(\S+) (.*)$/.exec(norm(li.textContent))!;
      return [label, value];
    }));
    await waitFor(() => expect(chips().Distance).toBe('8.3 km of 8.3 km planned'));
    const climb = Number(/^(\d+) m of 1002 m planned$/.exec(chips().Climb)![1]);
    expect(Math.abs(climb - w.truth.ascentM)).toBeLessThan(100);
    expect(chips().Time).toBe('3 h 04');
    expect(chips().Moving).toMatch(/^2 h 3\d · 2\d min stopped$/);
    expect(chips().Pace).toBe('Faster than a steady walking pace by about 20%');
    // The profile is the whole walk's too, and says the same climb.
    expect(norm(container.querySelector('figcaption')!.textContent)).toBe(`8.3 km · ≈ ${climb} m of climb`);
  });

  it('writes nothing when opened, whatever order the account gave the kept figures back in', async () => {
    const w = syntheticWalk();
    const { actual, ...rest } = summary({ pace: 0.07 });
    const kept = { ...rest, actual: Object.fromEntries(Object.entries(actual).reverse()) as unknown as MeasuredSummary['actual'] };
    const hk = await hikeWith({}, kept, { name: 'Walk', segments: w.segments, marks: [] });
    followPoints(hk.id, { id: hk.id, segments: w.segments, marks: [], mapHeights: w.ground });
    change(hk.id, { line: { ...get(hikes).get(hk.id)!.line!, heightsFrom: 'map' }, pending: false });
    const lineNow = () => get(trackRecords).find((x) => x.id === hk.id);
    const before = [get(hikes).get(hk.id), lineNow()];
    const { container } = open(hk.id);
    await waitFor(() => expect(norm(container.querySelector('.chips')?.textContent)).toContain('8.3 km of'));
    await new Promise((r) => setTimeout(r, 100));
    expect([get(hikes).get(hk.id), lineNow()]).toEqual(before);
    expect(get(hikes).get(hk.id)).toBe(before[0]);
  });

  it("reads the map's heights for a recording without them, and leaves the hike as it was", async () => {
    const w = syntheticWalk();
    // The map's ground here is level, at 250 m.
    terrain.read = async () => {
      const v = (250 + 10000) * 10;
      return { size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) };
    };
    const hk = await hikeWith({}, summary(), { name: 'Walk', segments: w.segments, marks: [] });
    const before = get(hikes).get(hk.id);
    const { container } = open(hk.id);
    await waitFor(() => expect(norm(container.querySelector('.chips')?.textContent)).toContain('Climb 0 m of'));
    expect(get(hikes).get(hk.id)).toBe(before);
  });

  it('shows the figures as chips', async () => {
    const hk = await hikeWith({}, summary());
    const { container } = open(hk.id);
    await waitFor(() => expect(container.querySelector('.chips')).toBeTruthy());
    expect([...container.querySelectorAll('.chips li')].map((li) => norm(li.textContent))).toEqual([
      'Distance 5.2 km of 5.6 km planned',
      'Climb 320 m of 350 m planned',
      'Time 2 h',
      'Moving 1 h 40 · 20 min stopped',
      'Pace Slower than a steady walking pace by about 10%'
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

  it('a hike trimmed since its summary was made shows nothing of the old one outside its part', async () => {
    const whole = () => buildSummary({ plan: null, track: twelve(), passes: [{ id: 'hut', name: 'Hut', kind: 'hut', at: min(10), alongM: 1000 }], startedAt: min(0), finishedAt: min(11), hideEnds: false });
    const shapes = () => h.calls.filter((c) => c.name === 'addSource' && c.args[0] === 'summary-track')
      .map((c) => (c.args[1] as { data: { geometry: { coordinates: number[][][] } } }).data.geometry.coordinates.flat());
    const hk = await hikeWith({}, whole(), twelve());
    change(hk.id, trimmed(get(hikes).get(hk.id)!, { from: null, to: min(7), movedAt: 1 }));
    const { container, unmount } = open(hk.id);
    await waitFor(() => expect(shapes()).toHaveLength(1));
    expect(Math.max(...shapes()[0].map((p) => p[1]))).toBeCloseTo(point(7)[1], 4);
    expect(norm(container.textContent)).not.toContain('Hut');
    expect(norm(container.querySelector('.chips')!.textContent)).toContain('Time 7 min');
    unmount();
    // Nor where its points are not here: then there is no line to draw.
    followPoints(hk.id, null);
    const away = open(hk.id);
    await waitFor(() => expect(away.container.querySelector('.chips')).toBeTruthy());
    expect(shapes()).toHaveLength(1);
    expect(screen.queryByTestId('profile-line')).toBeNull();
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

  it("has the hike's photos, with a way to add some, and none of it for a day still to come", async () => {
    const { unmount } = open((await hikeWith({ date: '2020-01-02' }, summary())).id);
    expect(await screen.findByRole('heading', { name: 'Photos' })).toBeTruthy();
    unmount();
    const { container } = open((await hikeWith({ date: '2999-01-01' }, summary())).id);
    await waitFor(() => expect(container.querySelector('.chips')).toBeTruthy());
    expect(screen.queryByText(/photos/i)).toBeNull();
  });

  it('says so for a hike that is not on this device, or was deleted', async () => {
    open('nope');
    expect(await screen.findByText("This hike isn't on this device.")).toBeTruthy();
  });

  it('says so for a link with no hike in it', async () => {
    open(null);
    expect(await screen.findByText("This hike isn't on this device.")).toBeTruthy();
  });

  it('the pages say the update could not be finished, and offer Try again and Export everything', async () => {
    await failMove([hikeOf({ id: 'h1', title: 'Old walk', trackId: 't1' })], [trackOf({ id: 't1' })]);
    open('h1');
    expect(await screen.findByRole('heading', { name: 'The update could not be finished' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export everything' })).toBeTruthy();
    expect(screen.queryByText(/isn't on this device/)).toBeNull();
    await movedAgain(() => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(await screen.findByRole('heading', { level: 1, name: 'Old walk' })).toBeTruthy();
    // With its line, which a summary can be made of.
    expect(await screen.findByRole('button', { name: 'Make a summary' })).toBeTruthy();
  });

  it('does not say a hike is missing where the hikes could not be read', async () => {
    journalLoaded.set(false);
    journalUnreadable.set(true);
    open('nope');
    expect((await screen.findByRole('alert')).textContent).toBe("The hikes here couldn't be read. Close Spoorsny and open it again.");
    expect(screen.queryByText("This hike isn't on this device.")).toBeNull();
    journalUnreadable.set(false);
  });

  it('waits for the journal before saying a hike is missing', async () => {
    journalLoaded.set(false);
    open('nope');
    expect(screen.queryByText("This hike isn't on this device.")).toBeNull();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('a hike with a line and no summary offers Make a summary, which builds and keeps one', async () => {
    const line: ParsedTrack = {
      name: 'Walk', marks: [],
      segments: [Array.from({ length: 21 }, (_, i) => [18.4, -33.95 + i * 0.00125, 100 + i * 5, at(8, 0) + i * 90_000] as [number, number, number, number])]
    };
    const hk = await hikeWith({ hideEnds: true }, undefined, line);
    const { container } = open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Make a summary' }));
    await waitFor(() => expect(get(hikes).get(hk.id)!.summary).toBeTruthy());
    expect(buildSummary).toHaveBeenCalledOnce();
    expect(vi.mocked(buildSummary).mock.calls[0][0]).toMatchObject({ plan: null, passes: [], hideEnds: true });
    expect(summaryNow(hk.id)!.actual.distanceM).toBeGreaterThan(2000);
    await waitFor(() => expect(container.querySelector('.chips')).toBeTruthy());
  });

  it('a hike on a route whose line cannot be had still makes a summary, without a plan', async () => {
    const hk = await hikeWith({ routeId: 'gone', title: '' }, undefined, { name: 'Walk', marks: [], segments: [[[18.4, -33.95, 100, 1_000], [18.4, -33.94, 200, 900_000]]] });
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Make a summary' }));
    await waitFor(() => expect(get(hikes).get(hk.id)!.summary).toBeTruthy());
    expect(get(hikes).get(hk.id)!.summary!.planned).toBeNull();
  });

  it('a hike with no line and no summary offers nothing to make', async () => {
    const hk = await hikeWith();
    open(hk.id);
    expect(await screen.findByText('This hike has no summary.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make a summary' })).toBeNull();
  });

  it('shares an image of the title, day, figures and the summary shape, busy while it is made', async () => {
    const hk = await hikeWith({ hideEnds: false }, summary());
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
      // As others are shown it: from start to finish.
      time: '2 h',
      shape: summary().shape
    });
    const blob = new Blob(['x']);
    done(blob);
    await waitFor(() => expect(shareHike).toHaveBeenCalledWith(blob, 'Table Mountain'));
    expect(await screen.findByRole('button', { name: 'Share' })).toBeTruthy();
  });

  describe('the picture of a hike that hides its ends', () => {
    const cut = { line: [[[18.41, -33.94], [18.42, -33.93]]], distanceM: 3400, ascentM: 210, durationS: 3900 };
    const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
    let asked: string[];
    /** Signs in, with the server's answer for the hike without its ends. */
    function account(answer: () => Response | Promise<Response>) {
      const stored = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), refreshToken: 'r', user };
      configureSession({
        baseUrl: 'https://api.test',
        storage: { load: () => stored, save: () => {}, clear: () => {} } as never,
        fetch: (async (r: Request | string) => {
          const url = typeof r === 'string' ? r : r.url;
          if (!url.endsWith('/without-ends')) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
          asked.push(new URL(url).pathname);
          return answer();
        }) as typeof fetch
      });
      restoreSession();
      viewer.set('u1');
    }
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    async function hidden(over: { pending?: boolean; hideEnds?: boolean } = {}) {
      const hk = await hikeWith({ hideEnds: over.hideEnds ?? true }, summary());
      change(hk.id, { ...AWAY, pending: over.pending ?? false });
      return hk;
    }
    const card = () => vi.mocked(renderShareCard).mock.calls.at(-1)![0];
    const tap = async () => {
      await fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
      await waitFor(() => expect(shareHike).toHaveBeenCalled());
    };
    const nothing = { title: 'Table Mountain', date: '21 Dec 2026', distance: '', climb: '', time: '', shape: [] };

    beforeEach(() => (asked = []));
    afterEach(() => { configureSession({ baseUrl: null }); restoreSession(); });

    it("is the server's line and figures, never the phone's", async () => {
      account(() => json(cut));
      const hk = await hidden();
      const { container } = open(hk.id);
      expect(await screen.findByText('The picture leaves out the start and end, and its distance and climb are for the part it shows. The time is for the whole hike.')).toBeTruthy();
      await tap();
      expect(asked).toEqual([`/api/v1/hikes/${hk.id}/without-ends`]);
      expect(card()).toMatchObject({ distance: '3.4 km', climb: '210 m', time: '1 h 05', shape: cut.line, note: 'Start and end not shown' });
      // The hiker's own figures on the page stay as they were.
      expect(norm(container.querySelector('.chips li')!.textContent)).toBe('Distance 5.2 km of 5.6 km planned');
    });

    it('waits for the server when Share is tapped first', async () => {
      let answer!: (r: Response) => void;
      account(() => new Promise((r) => (answer = r)));
      open((await hidden()).id);
      await fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
      expect(renderShareCard).not.toHaveBeenCalled();
      answer(json(cut));
      await waitFor(() => expect(shareHike).toHaveBeenCalled());
      expect(card()).toMatchObject({ distance: '3.4 km', shape: cut.line });
    });

    it('signed out: the name and day only, and says why', async () => {
      open((await hidden()).id);
      expect(await screen.findByText("The picture shows only the name and day, because its line without the start and end comes from your account and you're not signed in.")).toBeTruthy();
      await tap();
      expect(card()).toMatchObject(nothing);
    });

    it('no signal: the name and day only, and says why; a tap tries again', async () => {
      let up = false;
      account(() => { if (!up) throw new TypeError('no signal'); return json(cut); });
      open((await hidden()).id);
      expect(await screen.findByText("The picture shows only the name and day, because its line without the start and end comes from your account and we can't reach it right now.")).toBeTruthy();
      await tap();
      expect(card()).toMatchObject(nothing);
      up = true;
      vi.mocked(shareHike).mockClear();
      await tap();
      expect(card()).toMatchObject({ distance: '3.4 km', shape: cut.line });
    });

    it('not synced yet: the name and day only, and says why', async () => {
      const says = "The picture shows only the name and day, because its line without the start and end comes from your account and this hike isn't there yet.";
      account(() => json({ detail: 'no' }, 404));
      const { unmount } = open((await hidden()).id);
      expect(await screen.findByText(says)).toBeTruthy();
      await tap();
      expect(card()).toMatchObject(nothing);
      unmount();
      // One with a change still to send is not asked about.
      asked = [];
      open((await hidden({ pending: true })).id);
      expect(await screen.findByText(says)).toBeTruthy();
      expect(asked).toEqual([]);
    });

    it('a walk wholly inside the hidden area: the name and day only, and says why', async () => {
      account(() => json({ line: null, distanceM: null, ascentM: null, durationS: null }));
      open((await hidden()).id);
      expect(await screen.findByText('The picture shows only the name and day, because the whole walk is close to where it starts or ends.')).toBeTruthy();
      await tap();
      expect(card()).toMatchObject(nothing);
    });

    it('with hiding off, the whole line and figures, with the server not asked and nothing to explain', async () => {
      account(() => json(cut));
      open((await hidden({ hideEnds: false })).id);
      await tap();
      expect(asked).toEqual([]);
      expect(card()).toMatchObject({ distance: '5.2 km of 5.6 km planned', shape: summary().shape, note: '' });
      expect(screen.queryByText(/The picture/)).toBeNull();
    });

    it('with no recording there is no end to hide: the plan and the time, but not the length of a line of their own', async () => {
      const none = summary({ actual: { distanceM: null, ascentM: null, elapsedS: 7200, movingS: null, stoppedS: null }, pace: null, shape: [], profile: null });
      const onRoute = await hikeWith({ routeId: 'r1', title: '', hideEnds: true }, none);
      const { unmount } = open(onRoute.id);
      await tap();
      expect(card()).toMatchObject({ distance: '5.6 km planned', climb: '350 m planned', time: '2 h', shape: [] });
      expect(screen.queryByText(/The picture/)).toBeNull();
      unmount();
      vi.mocked(shareHike).mockClear();
      open((await hikeWith({ hideEnds: true }, none)).id);
      await tap();
      expect(card()).toMatchObject({ distance: '', climb: '', time: '2 h', shape: [] });
    });
  });

  it('says so when the image cannot be shared', async () => {
    const hk = await hikeWith({}, summary());
    vi.mocked(shareHike).mockRejectedValue(new Error('no'));
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(norm((await screen.findByRole('alert')).textContent)).toBe("Couldn't share the image. Try again.");
  });
});

describe('With your friends', () => {
  let calls: string[] = [];
  function signIn() {
    calls = [];
    const saved = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
      user: { id: 'u1', displayName: 'Thandi Nkosi', initials: 'TN', role: 'USER' as const } };
    configureSession({
      storage: { load: () => saved, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
      fetch: (async (r: Request) => {
        const p = new URL(r.url).pathname;
        calls.push(`${r.method} ${p}`);
        const body = p.endsWith('/reactions') ? { count: 0, mine: false, people: [] } : p.endsWith('/comments') ? [] : null;
        return body ? new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }) : new Response(null, { status: 204 });
      }) as typeof fetch
    });
    restoreSession();
  }
  afterEach(() => configureSession({ baseUrl: null }));

  const onAccount = async (over: Partial<Hike> = {}, line?: ParsedTrack) => {
    const hk = await hikeWith({}, summary(), line);
    change(hk.id, { owner: 'u1', pending: false, visibility: 'FRIENDS', startedAt: '2026-12-21T06:00:00Z', finishedAt: '2026-12-21T10:00:00Z', ...over });
    return hk;
  };

  it('says who it is shared with and leads to it as friends see it, without counting as a look at what is new', async () => {
    signIn();
    const hk = await onAccount();
    open(hk.id);
    expect(await screen.findByRole('heading', { name: 'With your friends' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Shared with Friends' }).getAttribute('href')).toBe(`/friends/hike?id=${hk.id}`);
    expect(screen.getByRole('link', { name: 'See it as your friends do' }).getAttribute('href')).toBe(`/friends/hike?id=${hk.id}`);
    expect(calls.some((c) => c.includes('/activity/seen'))).toBe(false);
  });

  it('changing who sees it is one tap from here', async () => {
    signIn();
    const hk = await onAccount();
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Change who sees it' }));
    expect((screen.getByRole('radio', { name: 'Friends' }) as HTMLInputElement).checked).toBe(true);
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Only you can see this hike.')).toBeTruthy();
    expect(get(hikes).get(hk.id)).toMatchObject({ visibility: 'PRIVATE', pending: true });
    expect(await screen.findByRole('button', { name: 'Share this hike' })).toBeTruthy();
  });

  it('a hike that hides its ends shows them again with one switch, where who sees it is chosen, its summary with it', async () => {
    signIn();
    const line: ParsedTrack = { name: 'Walk', marks: [], segments: [Array.from({ length: 41 }, (_, i): [number, number, number, number] => [18.4, -33.95 + i / 1000, 100, 1_000 + i * 90_000])] };
    const hk = await onAccount({ hideEnds: true }, line);
    await setSummary(hk.id, { ...summary(), shape: [] });
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Change who sees it' }));
    const hide = screen.getByRole('switch', { name: 'Hide where it starts and ends' }) as HTMLInputElement;
    expect(hide.checked).toBe(true);
    await fireEvent.click(hide);
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(get(hikes).get(hk.id)).toMatchObject({ hideEnds: false, visibility: 'FRIENDS', pending: true }));
    await waitFor(() => expect(get(hikes).get(hk.id)!.summary!.shape.flat()).toContainEqual([18.4, -33.95]));
  });

  it('ends hidden on another phone while who sees it is being chosen stay hidden', async () => {
    signIn();
    const hk = await onAccount(AWAY);
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Change who sees it' }));
    const hide = () => screen.getByRole('switch', { name: 'Hide where it starts and ends' }) as HTMLInputElement;
    expect(hide().checked).toBe(false);
    await applyServerHike({ ...get(hikes).get(hk.id)!, hideEnds: true });
    await waitFor(() => expect(hide().checked).toBe(true));
    await fireEvent.click(screen.getByRole('radio', { name: 'Everyone' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(get(hikes).get(hk.id)).toMatchObject({ visibility: 'PUBLIC', hideEnds: true }));
  });

  it('where who sees it is chosen, a hike with a line can show the route first; one without cannot', async () => {
    signIn();
    const hk = await onAccount(AWAY);
    const page = open(hk.id);
    const choose = async () => fireEvent.click(await screen.findByRole('button', { name: 'Change who sees it' }));
    const lead = () => screen.queryByRole('switch', { name: 'Show the route first' }) as HTMLInputElement | null;
    await choose();
    expect(lead()!.checked).toBe(false);
    const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(save().disabled).toBe(true);
    await fireEvent.click(lead()!);
    await fireEvent.click(save());
    await waitFor(() => expect(get(hikes).get(hk.id)).toMatchObject({ routeFirst: true, visibility: 'FRIENDS', pending: true }));
    await choose();
    expect(lead()!.checked).toBe(true);
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    expect(lead()).toBeNull();
    page.unmount();
    open((await onAccount()).id);
    await choose();
    expect(lead()).toBeNull();
  });

  it('is deleted from its own page, which says so until Hikes is up', async () => {
    signIn();
    const hk = await onAccount();
    open(hk.id);
    await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('heading', { name: 'Hike deleted' })).toBeTruthy();
    expect(screen.getByText('It leaves your account, and anyone you shared it with, as soon as you have signal.')).toBeTruthy();
    expect(nav.goto).toHaveBeenCalledWith('/hikes', { replaceState: true });
    expect(get(hikes).get(hk.id)).toMatchObject({ deleted: true, pending: true });
  });

  it('says a Just me hike is only yours, and where to share it', async () => {
    signIn();
    const hk = await onAccount({ visibility: 'PRIVATE' });
    open(hk.id);
    expect(await screen.findByText('Only you can see this hike.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Share this hike' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'See it as your friends do' })).toBeNull();
  });

  it('a hike logged by hand before those were shown is only yours until you choose, whatever it was shared with', async () => {
    signIn();
    const first = open((await onAccount({ startedAt: null, finishedAt: null, shareConfirmed: undefined })).id);
    expect(await screen.findByText('Only you can see this hike until you share it.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Share this hike' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'See it as your friends do' })).toBeNull();
    first.unmount();
    open((await onAccount({ startedAt: null, finishedAt: null, shareConfirmed: true })).id);
    expect(await screen.findByRole('link', { name: 'See it as your friends do' })).toBeTruthy();
  });

  it.each([['not finished', { finishedAt: null }], ['another account’s', { owner: 'u2' }]])(
    'is not there for a hike that is %s', async (_, over) => {
      signIn();
      const hk = await onAccount(over);
      open(hk.id);
      await waitFor(() => expect(document.querySelector('.ks-page h1')).toBeTruthy());
      expect(screen.queryByText('With your friends')).toBeNull();
    });

  it('is not there signed out', async () => {
    configureSession({ baseUrl: null });
    open((await onAccount()).id);
    await screen.findByRole('button', { name: 'Share' });
    expect(screen.queryByText('With your friends')).toBeNull();
  });
});
