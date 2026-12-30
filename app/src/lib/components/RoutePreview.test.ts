import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import RoutePreview from './RoutePreview.svelte';
import type { RouteContent } from '../data/types';
import { forecastKey } from '../map/forecast';
import { resetRouteLinesForTests } from '../map/route-lines-data';

function content(id: string, title: string, over: Partial<RouteContent> = {}): RouteContent {
  return {
    id, title, area: ['table-mountain', 'atlantic-west'],
    coords: { lat: -33.95, lon: 18.4, zoom: 14 },
    coordsSource: 'crawl', coordsAccuracyM: null, coordsOsm: null,
    grade: '3 ***', gradeSource: 'label', graded: true, time: '5 hours', heightGain: '700 m',
    isFullEntry: true, source: 'mountain-meanders', difficulty: null,
    sections: { Overview: 'A long walk up a big hill.' },
    description: 'Overview:\nA long walk up a big hill.',
    related: [], attachments: [], photoCount: 0,
    sourceUrl: 'https://example.invalid/route',
    segments: [],
    lineStats: null,
    mentionedPaths: [],
    hasLine: false,
    ...over
  };
}

/**
 * Every fetch is held open until the test resolves it by id, so a test can
 * order two responses however it likes -- which is the only way to exercise the
 * stale-response guard.
 */
const pending = new Map<
  string,
  { ok: (c: RouteContent) => void; notFound: () => void; fail: () => void }
>();

function idOf(url: string): string {
  return url.split('/').pop()!.replace(/\.json$/, '');
}

/** The component touches only `ok`, `status` and `json()`; the rest of Response is noise here. */
function stubResponse(init: { ok: boolean; status: number; json: () => Promise<unknown> }): Response {
  return init as unknown as Response;
}

beforeEach(() => {
  pending.clear();
  vi.stubGlobal('fetch', (url: string) =>
    new Promise<Response>((resolve, reject) => {
      pending.set(idOf(String(url)), {
        ok: (c) => resolve(stubResponse({ ok: true, status: 200, json: async () => c })),
        notFound: () =>
          resolve(
            stubResponse({
              ok: false, status: 404,
              json: async () => { throw new SyntaxError('Unexpected token < in JSON'); }
            })
          ),
        fail: () => reject(new Error('network down'))
      });
    })
  );
});

afterEach(() => vi.unstubAllGlobals());

/** Effects are scheduled, so the request for an id may not exist on the same tick. */
async function requestFor(id: string) {
  await waitFor(() => expect(pending.has(id)).toBe(true));
  return pending.get(id)!;
}

describe('RoutePreview', () => {
  it("shows a network route's own facts and notes", async () => {
    render(RoutePreview, { routeId: 'osm-6305522' });
    (await requestFor('osm-6305522')).ok(content('osm-6305522', 'Pipe Track', {
      source: 'openstreetmap', grade: null, graded: false, time: null, heightGain: null, sections: {},
      trail: { osmRelation: 6305522, difficulty: 'Mountain hiking (SAC T2)', basis: 'osm', descentM: null, legs: [], sourceText: null,
      notes: [{ text: 'Starts at Kloof Nek.', sources: [{ title: 'A page', url: 'https://a.example/' }] }], links: [], lineFromOsm: false }
    }));
    await waitFor(() => expect(screen.getByText('Starts at Kloof Nek.')).toBeTruthy());
    expect(screen.getByText('From a named route in OpenStreetMap.')).toBeTruthy();
  });
  it('shows a loading state before the fetch settles', async () => {
    render(RoutePreview, { routeId: 'a' });
    expect(screen.getByTestId('preview-loading')).toBeTruthy();
    expect(screen.queryByTestId('preview-error')).toBeNull();
  });

  it('renders the title and stats once loaded', async () => {
    render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok(content('a', 'Blind Gully'));

    await waitFor(() => expect(screen.getByText('Blind Gully')).toBeTruthy());
    expect(screen.getByText('Grade').nextElementSibling?.textContent).toBe('3\u00a0★★★, three stars');
    expect(screen.getByText('5 hours')).toBeTruthy();
    expect(screen.getByText('700 m')).toBeTruthy();
    // The provenance note travels with the preview, in the same words as the route page.
    expect(screen.getByText('Location from the Mountain Meanders page.')).toBeTruthy();
    expect(screen.getByText('A long walk up a big hill.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /full route/i }).getAttribute('href')).toContain('/route/a');
    expect(screen.queryByTestId('preview-loading')).toBeNull();
  });

  it('gives one short summary, not the whole write-up: that is the route page', async () => {
    render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok({
      ...content('a', 'Blind Gully'),
      sections: { Location: 'Park at the top of the avenue.', Overview: 'A long walk up a big hill.', 'Route Description': 'Left at the cairn, then up.' }
    });
    await waitFor(() => expect(screen.getByText('A long walk up a big hill.')).toBeTruthy());
    expect(screen.queryByText('Park at the top of the avenue.')).toBeNull();
    expect(screen.queryByText('Left at the cairn, then up.')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Route Description' })).toBeNull();
  });

  it("says a closure from the published notices first, as a warning chip", async () => {
    // The bundled notices.json closes Lion's Head's 360 route (SANParks, from 2026-04-20).
    const id = 'table-mountain--lions-head--lions-head-360-route';
    const { container } = render(RoutePreview, { routeId: id });
    (await requestFor(id)).ok(content(id, "Lion's Head 360"));
    await waitFor(() => expect(container.querySelector('ul.chips li[data-tone="warn"]')).toBeTruthy());
    const first = container.querySelector('ul.chips li')!;
    expect(first.getAttribute('data-tone')).toBe('warn');
    expect(first.textContent!.replace(/\s+/g, ' ')).toMatch(/^\s*Closed Closure notice of /);
  });

  it('estimates a time where no source gives one, and says so', async () => {
    const { container } = render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok(content('a', 'Blind Gully', { time: null, publishedTime: false, hasLine: true, lineStats: { distanceM: 5000, ascentM: 600, descentM: 0 } }));
    await waitFor(() => expect(container.querySelector('ul.chips')).toBeTruthy());
    expect(container.querySelector('ul.chips')!.textContent!.replace(/\s+/g, ' ')).toContain('Time About 3 h 30 (estimate)');
  });

  it('says the figures as chips, the grade with stars rather than asterisks', async () => {
    const { container } = render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok(content('a', 'Blind Gully', { hasLine: true, lineStats: { distanceM: 2400, ascentM: 520 } }));
    await waitFor(() => expect(container.querySelector('ul.chips')).toBeTruthy());
    const chips = container.querySelector('ul.chips')!.textContent!.replace(/\s+/g, ' ');
    expect(chips).toContain('Distance 2.4 km');
    expect(chips).toContain('Climb 700 m');
    expect(chips).not.toContain('≈');
    expect(chips).toContain('Grade 3 ★★★');
    expect(chips).not.toContain('*');
  });

  it('says so when the fetch fails, rather than rendering an empty panel', async () => {
    render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).fail();

    await waitFor(() => expect(screen.getByTestId('preview-error')).toBeTruthy());
    expect(screen.queryByTestId('preview-loading')).toBeNull();
    expect(screen.queryByTestId('preview-body')).toBeNull();
  });

  it('treats a non-ok response as a failure', async () => {
    render(RoutePreview, { routeId: 'a' });
    // A 404 resolves rather than rejecting, so a panel that only caught
    // rejections would sail on and try to parse the error page as route JSON.
    (await requestFor('a')).notFound();
    await waitFor(() => expect(screen.getByTestId('preview-error')).toBeTruthy());
    expect(screen.queryByTestId('preview-body')).toBeNull();
  });

  it('replaces its content when routeId changes', async () => {
    const { rerender } = render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok(content('a', 'Blind Gully'));
    await waitFor(() => expect(screen.getByText('Blind Gully')).toBeTruthy());

    await rerender({ routeId: 'b' });
    (await requestFor('b')).ok(content('b', 'Skeleton Gorge'));

    await waitFor(() => expect(screen.getByText('Skeleton Gorge')).toBeTruthy());
    expect(screen.queryByText('Blind Gully')).toBeNull();
  });

  it('ignores a late response for a route that is no longer selected', async () => {
    const { rerender } = render(RoutePreview, { routeId: 'a' });
    const first = await requestFor('a'); // deliberately left in flight

    await rerender({ routeId: 'b' });
    (await requestFor('b')).ok(content('b', 'Skeleton Gorge'));
    await waitFor(() => expect(screen.getByText('Skeleton Gorge')).toBeTruthy());

    first.ok(content('a', 'Blind Gully'));
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.getByText('Skeleton Gorge')).toBeTruthy();
    expect(screen.queryByText('Blind Gully')).toBeNull();
  });

  it('does not let a late failure blank out the current route', async () => {
    const { rerender } = render(RoutePreview, { routeId: 'a' });
    const first = await requestFor('a');

    await rerender({ routeId: 'b' });
    (await requestFor('b')).ok(content('b', 'Skeleton Gorge'));
    await waitFor(() => expect(screen.getByText('Skeleton Gorge')).toBeTruthy());

    first.fail();
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.queryByTestId('preview-error')).toBeNull();
    expect(screen.getByText('Skeleton Gorge')).toBeTruthy();
  });

  it('calls onclose when the close control is used', async () => {
    const onclose = vi.fn();
    render(RoutePreview, { routeId: 'a', onclose });
    await fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onclose).toHaveBeenCalled();
  });

  it('lists the paths the description names, beside the provenance note', async () => {
    render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok(
      content('a', 'Blind Gully', { mentionedPaths: ['Contour Path', 'Blinkwater Ravine'] })
    );
    await waitFor(() => expect(screen.getByText('Paths this description names')).toBeTruthy());
    expect(screen.getByText('Contour Path')).toBeTruthy();
    expect(screen.getByText('Blinkwater Ravine')).toBeTruthy();
  });

  it('says a route names no mapped paths rather than leaving a gap', async () => {
    render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok(content('a', 'Blind Gully', { mentionedPaths: [] }));
    await waitFor(() =>
      expect(screen.getByText('No mapped paths are named in this description.')).toBeTruthy()
    );
  });
});

describe('RoutePreview conditions', () => {
  afterEach(() => localStorage.clear());

  it('says one line for the top of the route, credited', async () => {
    resetRouteLinesForTests();
    const key = forecastKey(-33.95, 18.41, 500);
    const sast = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
    // Noon today, windy and hot: two things to say, of which the preview says the first.
    const hours = [{ time: `${sast}T10:00:00Z`, tempC: 33, windKmh: 45, windFromDeg: 135 }];
    localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify({ key, fetchedAt: Date.now() - 2 * 3600_000, altitudeM: 500, hours, days: [] }));
    render(RoutePreview, { routeId: 'peak' });
    (await requestFor('peak')).ok(content('peak', 'Peak', { hasLine: true }));
    (await requestFor('route-lines.geojson')).ok({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { routeId: 'peak', segmentId: 'peak/main/main', role: 'main' },
        geometry: { type: 'LineString', coordinates: [[18.4, -33.95, 100], [18.41, -33.95, 500]] } }]
    } as unknown as RouteContent);
    expect(await screen.findByText('Today: Strong south-easter, 45 km/h at the top.')).toBeTruthy();
    expect(screen.getByText('from 2 h ago')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Weather data: MET Norway' })).toBeTruthy();
    expect(screen.queryByText(/Hot:/)).toBeNull();
  });
});

describe('RoutePreview map summary', () => {
  const mapSummary = { text: 'A loop, going over Top.', basis: 'From the map.' };
  it('shows the worked-out summary, headed and with its basis, where nothing is written', async () => {
    render(RoutePreview, { routeId: 'osm-1' });
    (await requestFor('osm-1')).ok(content('osm-1', 'Trail', { sections: {}, mapSummary }));
    expect(await screen.findByRole('heading', { name: 'Worked out from the map' })).toBeTruthy();
    expect(screen.getByText('A loop, going over Top.')).toBeTruthy();
    expect(screen.getByText('From the map.')).toBeTruthy();
  });
  it('keeps the written summary where there is one', async () => {
    render(RoutePreview, { routeId: 'a' });
    (await requestFor('a')).ok(content('a', 'Trail', { mapSummary }));
    await screen.findByText('A long walk up a big hill.');
    expect(screen.queryByText('A loop, going over Top.')).toBeNull();
  });
});
