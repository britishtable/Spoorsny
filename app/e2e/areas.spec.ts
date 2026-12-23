import { test, expect, type Page } from '@playwright/test';
// MapLibre's own expression engine, run here in Node on the paint the live
// layer carries, so an opacity is the renderer's answer and not a guess.
import { createPropertyExpression, latest, type StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec';
import { AREA_WASH_MAX_ZOOM, SIDES_WASH_MAX_ZOOM } from '../src/lib/map/area-style';

// The area map on the home page. Every navigation here is relative ('', '?area=…')
// so it resolves under whichever config's base path is running (see
// playwright.config.ts): the same spec runs at '/' and at '/KaapSpoor/'.

const ATLANTIC = 'table-mountain--atlantic-west';
const KASTEELSPOORT_ID = 'table-mountain--atlantic-west--kasteelspoort';
const KASTEELSPOORT_TITLE = 'Kasteelspoort path (KP)';
const TABLE_MOUNTAIN = 'table-mountain';
const SIDES = [
  'table-mountain--atlantic-west', 'table-mountain--devils-peak', 'table-mountain--front-face-north',
  'table-mountain--lions-head', 'table-mountain--newlands-east', 'table-mountain--orange-kloof'
];
/** The cap the page puts on a fit to each level (area-style's areaFitMaxZoom). */
const fitCap = (areaId: string | null) =>
  areaId === null ? AREA_WASH_MAX_ZOOM - 0.5 : areaId === TABLE_MOUNTAIN ? SIDES_WASH_MAX_ZOOM - 0.5 : undefined;

// The map polls below allow 30 s each under load, so a test needs more than the default 30 s.
test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

/** Waits for the map to settle, then runs `fn` against it in the page. */
async function onMap<T, A>(page: Page, fn: (map: MapHandle, arg: A) => T | Promise<T>, arg?: A): Promise<T> {
  return page.evaluate(
    async ({ src, a }) => {
      const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle })
        .__maplibreMap;
      // Settled is 'idle', or loaded and still on two looks a quarter second apart. Waiting on
      // 'idle' alone hung reads in CI: each time, the map was found loaded and still afterwards,
      // the event simply never came (locally it settles in about a second, 1.3 s at 6x CPU
      // throttle). Nothing is read before the map is loaded.
      if (!map.loaded() || map.isMoving()) {
        await new Promise<void>((resolve) => {
          let still = 0;
          const look = setInterval(() => {
            still = map.loaded() && !map.isMoving() ? still + 1 : 0;
            if (still >= 2) done();
          }, 250);
          const done = () => {
            clearInterval(look);
            resolve();
          };
          map.once('idle', done);
        });
      }
      // eslint-disable-next-line no-new-func
      return new Function('map', 'arg', `return (${src})(map, arg);`)(map, a);
    },
    { src: fn.toString(), a: arg }
  );
}

/** Whether the journal in IndexedDB has this route stored as done. */
async function markDone(page: Page, routeId: string): Promise<void> {
  // Since release 1 a route is done when a hike is logged against it (doneRouteIds
  // is derived from the hike log). Log a past hike with no date, the same way
  // hikes.spec does, and wait for the settled UI that says it was stored.
  await page.goto(`route/${routeId}`);
  await expect(async () => {
    // Open the form only when it is not open: the button toggles, so a retry that clicked it
    // again under load closed the form it had just opened.
    const noDate = page.getByLabel("I don't remember the date");
    if (!(await noDate.isVisible())) await page.getByRole('button', { name: 'Log a past hike' }).click();
    await noDate.check({ timeout: 2_000 });
    await page.getByRole('button', { name: 'Save hike' }).click();
    await expect(page.getByText('Date not recorded')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/** Rendered features in a layer; -1 when the style has no such layer. */
const renderedCount = (page: Page, layer: string) =>
  onMap(page, (map, id: string) => (map.getLayer(id) ? map.queryRenderedFeatures(undefined, { layers: [id] }).length : -1), layer);

/** The distinct areas whose washes are drawn on screen. */
const washesDrawn = (page: Page) =>
  onMap(page, (map) =>
    [...new Set(map.queryRenderedFeatures(undefined, { layers: ['area-fill'] }).map((f) => f.properties.areaId))].sort()
  );

/** The areas the entered-area layers draw, fill and outline. */
const entered = (page: Page) =>
  onMap(page, (map) => {
    const ids = (layer: string) =>
      [...new Set(map.queryRenderedFeatures(undefined, { layers: [layer] }).map((f) => f.properties.areaId))].sort();
    return { fill: ids('area-entered-fill'), line: ids('area-entered-line') };
  });

const areaHovered = (page: Page, id: string) =>
  onMap(page, (map, areaId: string) => !!map.getFeatureState({ source: 'areas', id: areaId }).hovered, id);

const lifted = (page: Page, id: string) =>
  onMap(page, (map, routeId: string) => !!map.getFeatureState({ source: 'route-lines', id: routeId }).lifted, id);

/**
 * The camera fitBounds would choose for an area's shape, against the one the
 * map is on: equal means the map was framed on that area.
 */
async function framedOnArea(page: Page, areaId: string): Promise<{ zoom: number; want: number; dLng: number; dLat: number }> {
  return onMap(
    page,
    async (map, arg: { id: string; maxZoom: number | undefined }) => {
      const id = arg.id;
      const shapes = (await (await fetch('data/areas.geojson')).json()) as GeoJSON.FeatureCollection<GeoJSON.Polygon>;
      const ring = shapes.features.find((f) => f.properties!.areaId === id)!.geometry.coordinates[0];
      const lons = ring.map((p) => p[0]);
      const lats = ring.map((p) => p[1]);
      const cam = map.cameraForBounds(
        [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        // An explicit maxZoom: undefined makes MapLibre 6 answer NaN.
        arg.maxZoom === undefined ? { padding: 32 } : { padding: 32, maxZoom: arg.maxZoom }
      )!;
      const c = map.getCenter();
      const want = cam.center as { lng: number; lat: number };
      return { zoom: map.getZoom(), want: cam.zoom!, dLng: Math.abs(c.lng - want.lng), dLat: Math.abs(c.lat - want.lat) };
    },
    { id: areaId, maxZoom: fitCap(areaId) }
  );
}

function expectFramed(f: { zoom: number; want: number; dLng: number; dLat: number }) {
  expect(f.zoom).toBeCloseTo(f.want, 1);
  expect(f.dLng).toBeLessThan(0.002);
  expect(f.dLat).toBeLessThan(0.002);
}

test.describe('the opening map', () => {
  test('draws the five top-level washes and no pins', { tag: '@core' }, async ({ page }) => {
    await ready(page);
    expect(await washesDrawn(page)).toEqual([
      'peninsula--chapmans-peak-drive-noordhoek', 'peninsula--hout-bay', 'peninsula--silvermine',
      'peninsula--simonstown', 'table-mountain'
    ]);
    expect(await renderedCount(page, 'pins')).toBe(0);
    expect(await renderedCount(page, 'pins-cluster')).toBe(0);
    // Nothing is entered yet, so no area is marked as entered.
    expect(await entered(page)).toEqual({ fill: [], line: [] });
    // The names are drawn too: a wash without its name is a coloured blob.
    expect(await renderedCount(page, 'area-label')).toBe(5);
    // And the panel lists the same five, in the same order as the file.
    const rows = page.locator('.areas .name');
    await expect(rows).toHaveText(['Table Mountain', 'Hout Bay', "Chapman's Peak", 'Silvermine', "Simon's Town"]);
  });

  test('hovering the Silvermine row raises its wash and shows its card', async ({ page }) => {
    await ready(page);
    await expect(async () => {
      await page.getByRole('button', { name: /^Silvermine/ }).hover();
      expect(await areaHovered(page, 'peninsula--silvermine')).toBe(true);
    }).toPass({ timeout: 30_000 });
    const card = page.getByTestId('floating-card');
    await expect(card.getByRole('heading', { name: 'Silvermine' })).toBeVisible();
    await expect(card.getByTestId('area-summary')).toHaveText(/^\d+ routes · grades \d+–\d+$/);
    // A computer goes in by clicking; the card has no Explore button.
    await expect(card.getByRole('button')).toHaveCount(0);
  });

  test('a row pointed at before the area shapes have arrived shows its card once they do', async ({ page }) => {
    // The shapes are held back until the row is under the pointer: the card's place is the area's
    // box, which needs them, and the pointer does not move again to ask a second time.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/data/areas.geojson', async (route) => {
      await held;
      await route.continue();
    });
    await ready(page);
    await page.getByRole('button', { name: /^Silvermine/ }).hover();
    await expect.poll(() => areaHovered(page, 'peninsula--silvermine'), { timeout: 30_000 }).toBe(true);
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
    release();
    await expect(page.getByTestId('floating-card').getByRole('heading', { name: 'Silvermine' })).toBeVisible({ timeout: 30_000 });
  });

  test('every area can be reached from the keyboard', async ({ page }) => {
    await ready(page);
    const row = page.getByRole('button', { name: /^Silvermine/ });
    await row.focus();
    // Focus points at the area as hover does.
    await expect.poll(() => areaHovered(page, 'peninsula--silvermine'), { timeout: 30_000 }).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\?area=peninsula--silvermine$/);
    await expect(page.getByRole('heading', { name: 'Silvermine' })).toBeVisible();
  });

  test('?area=nonsense opens the top level', async ({ page }) => {
    await ready(page, '?area=nonsense');
    await expect(page.locator('.areas .name')).toHaveCount(5);
    expect((await washesDrawn(page)).length).toBe(5);
  });

  test("an area link opens that area's region, whichever region was last browsed", async ({ page }) => {
    await page.goto('');
    await page.evaluate(() => localStorage.setItem('kaapspoor.region', 'cederberg'));
    await ready(page, `?area=${ATLANTIC}`);
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toBeVisible();
    // The region switched, the list is the area's own, and the camera ended on the area, not on
    // the region frame the switch drew first.
    await expect(page.getByRole('button', { name: /^Region: Cape Town/ })).toBeVisible();
    await expect(page.getByTestId('area-summary')).toHaveText(/^[1-9]\d* routes/);
    await expect(page.getByRole('region', { name: 'All routes' }).getByTestId('route-link').first()).toBeVisible();
    await expect.poll(async () => (await framedOnArea(page, ATLANTIC)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
    expectFramed(await framedOnArea(page, ATLANTIC));
    await expect(page).toHaveURL(new RegExp(`\\?area=${ATLANTIC}$`));
  });
});

test('an area in two regions keeps the region on screen: Du Toit\'s Kloof from Cape Winelands', async ({ page }) => {
  await page.goto('');
  await page.evaluate(() => localStorage.setItem('kaapspoor.region', 'cape-winelands'));
  await ready(page, '?area=cape-country--winelands--du-toits-kloof-klein-drakenstein');
  await expect(page.getByTestId('area-summary')).toHaveText(/^[1-9]\d* routes?/);
  await expect(page.getByRole('button', { name: /^Region: Cape Winelands/ })).toBeVisible();
});

test.describe('going in', () => {
  test('Table Mountain shows six sides; Atlantic (West) sets ?area=, fits the area and draws its trails', { tag: '@core' }, async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: /^Table Mountain/ }).click();
    await expect(page).toHaveURL(/\?area=table-mountain$/);
    await expect.poll(async () => (await washesDrawn(page)).length, { timeout: 30_000 }).toBe(6);
    await expect(page.getByRole('heading', { name: 'Table Mountain' })).toBeVisible();

    await page.getByRole('button', { name: /^Twelve Apostles/ }).click();
    await expect(page).toHaveURL(new RegExp(`\\?area=${ATLANTIC}$`));
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toBeVisible();
    await expect(page.getByRole('button', { name: '← All areas · Table Mountain' })).toBeVisible();
    await expect.poll(async () => (await framedOnArea(page, ATLANTIC)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
    expectFramed(await framedOnArea(page, ATLANTIC));

    // Every lined route in the area draws. Read from the committed index rather
    // than hard-coded, so a new drawing must not fail this. The fit lands past
    // the washes, so the neighbouring areas' routes in view draw too (quiet map).
    const lined = await page.evaluate(async (area) => {
      // By the area a route is filed in, not its id: an OSM route in the area has an osm- id.
      const routes = (await (await fetch('data/routes-index.json')).json()) as { id: string; area: string[]; hasLine: boolean }[];
      return routes.filter((r) => r.area.slice(0, 2).join('--').toLowerCase() === area && r.hasLine).map((r) => r.id);
    }, ATLANTIC);
    expect(lined.length).toBeGreaterThan(0);
    await expect
      .poll(
        () =>
          onMap(page, (map, want: string[]) => {
            const drawn = new Set(map.queryRenderedFeatures(undefined, { layers: ['area-trails'] }).map((f) => f.properties.routeId));
            return want.filter((id) => !drawn.has(id));
          }, lined),
        { timeout: 30_000 }
      )
      .toEqual([]);
    // Inside an area no other area's wash draws, and the unlined routes are
    // single open dots, not clustered count badges.
    expect(await washesDrawn(page)).toEqual([]);
    // The area gone into is marked by its own faint, dashed outline (spec:
    // "its wash fades to a faint tint with a dashed outline").
    expect(await entered(page)).toEqual({ fill: [ATLANTIC], line: [ATLANTIC] });
    expect(await renderedCount(page, 'pins')).toBeGreaterThan(0);
    expect(await renderedCount(page, 'pins-cluster')).toBe(0);
  });

  test("hovering Kasteelspoort's row lifts its line and names it", async ({ page }) => {
    await ready(page, `?area=${ATLANTIC}`);
    await expect.poll(() => renderedCount(page, 'area-trails'), { timeout: 30_000 }).toBeGreaterThan(0);
    const row = page.getByTestId('route-link').filter({ hasText: KASTEELSPOORT_TITLE }).first();
    await expect(async () => {
      await row.hover();
      expect(await lifted(page, KASTEELSPOORT_ID)).toBe(true);
    }).toPass({ timeout: 30_000 });
    await expect.poll(() => renderedCount(page, 'area-trail-label'), { timeout: 30_000 }).toBe(1);
    await page.mouse.move(0, 0);
    await expect.poll(() => lifted(page, KASTEELSPOORT_ID), { timeout: 30_000 }).toBe(false);
  });

  test('opening Kasteelspoort and closing the preview returns to Atlantic (West)', async ({ page }) => {
    await ready(page, `?area=${ATLANTIC}`);
    await expect.poll(async () => (await framedOnArea(page, ATLANTIC)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
    await page.getByTestId('route-link').filter({ hasText: KASTEELSPOORT_TITLE }).first().click();
    await expect(page.getByTestId('preview-body')).toBeVisible();
    await expect.poll(async () => (await framedOnArea(page, ATLANTIC)).dLat, { timeout: 30_000 }).toBeGreaterThan(0.002);

    await page.getByRole('button', { name: 'Close preview' }).click();
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`\\?area=${ATLANTIC}$`));
    await expect.poll(async () => (await framedOnArea(page, ATLANTIC)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
    expectFramed(await framedOnArea(page, ATLANTIC));
  });

  test("the browser's back button returns to Table Mountain, then to the top", async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: /^Table Mountain/ }).click();
    await expect(page).toHaveURL(/\?area=table-mountain$/);
    await page.getByRole('button', { name: /^Twelve Apostles/ }).click();
    await expect(page).toHaveURL(new RegExp(`\\?area=${ATLANTIC}$`));

    await page.goBack();
    await expect(page).toHaveURL(/\?area=table-mountain$/);
    await expect(page.getByRole('button', { name: /^Twelve Apostles/ })).toBeVisible();
    await expect.poll(async () => (await washesDrawn(page)).length, { timeout: 30_000 }).toBe(6);

    await page.goBack();
    await expect(page).not.toHaveURL(/\?area=/);
    await expect(page.locator('.areas .name')).toHaveCount(5);
    await expect.poll(async () => (await washesDrawn(page)).length, { timeout: 30_000 }).toBe(5);
  });

  test("the panel's back link steps back through history, so Back keeps walking out", async ({ page }) => {
    // Pushing a new entry for the back link left the area just left one Back
    // press away: Atlantic -> back link -> Table Mountain, then Back went into
    // Atlantic again. The spec has Back walk out one level at a time.
    await ready(page);
    const camera = () =>
      onMap(page, (map) => ({ zoom: map.getZoom(), lng: map.getCenter().lng, lat: map.getCenter().lat }));
    // Read without waiting for 'idle': the polls below are the wait. Under parallel load a late
    // idle held one read past the whole poll though the camera was back in 1.1 s (measured).
    const cameraNow = () =>
      page.evaluate(() => {
        const m = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
        return { zoom: m.getZoom(), lng: m.getCenter().lng, lat: m.getCenter().lat };
      });
    const opening = await camera();

    await page.getByRole('button', { name: /^Table Mountain/ }).click();
    await expect(page).toHaveURL(/\?area=table-mountain$/);
    await page.getByRole('button', { name: /^Twelve Apostles/ }).click();
    await expect(page).toHaveURL(new RegExp(`\\?area=${ATLANTIC}$`));
    await expect.poll(async () => (await framedOnArea(page, ATLANTIC)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);

    await page.getByRole('button', { name: '← All areas · Table Mountain' }).click();
    await expect(page).toHaveURL(/\?area=table-mountain$/);
    // The camera returns to the parent level as well.
    await expect.poll(async () => (await framedOnArea(page, 'table-mountain')).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
    expectFramed(await framedOnArea(page, 'table-mountain'));

    await page.goBack();
    await expect(page).not.toHaveURL(/\?area=/);
    await expect(page.locator('.areas .name')).toHaveCount(5);
    // And back to the opening view.
    await expect.poll(async () => Math.abs((await cameraNow()).lat - opening.lat), { timeout: 30_000 }).toBeLessThan(0.002);
    const back = await camera();
    expect(back.zoom).toBeCloseTo(opening.zoom, 1);
    expect(Math.abs(back.lng - opening.lng)).toBeLessThan(0.002);
  });

  test('a done route keeps its done styling on the trails', async ({ page }) => {
    await markDone(page, KASTEELSPOORT_ID);

    await ready(page, `?area=${ATLANTIC}`);
    const trailState = () =>
      onMap(page, (map, id: string) => {
        const f = map.queryRenderedFeatures(undefined, { layers: ['area-trails'] }).filter((x) => x.properties.routeId === id);
        return { drawn: f.length, done: f.length > 0 && f.every((x) => x.state.done === true) };
      }, KASTEELSPOORT_ID);
    await expect.poll(async () => (await trailState()).done, { timeout: 30_000 }).toBe(true);
    // And the live layer turns that state into the done green. WebGL pixels
    // are not readable here; area-style.test.ts evaluates this expression with
    // MapLibre's own engine for done, lifted and both.
    const colour = await onMap(page, (map) => JSON.stringify(map.getPaintProperty('area-trails', 'line-color')));
    expect(colour).toContain('["feature-state","done"]');
    expect(colour.toLowerCase()).toContain('#4a6741');
    // A to-do neighbour is not done.
    const other = await onMap(page, (map, id: string) =>
      map.queryRenderedFeatures(undefined, { layers: ['area-trails'] }).filter((x) => x.properties.routeId !== id).some((x) => x.state.done === true),
      KASTEELSPOORT_ID);
    expect(other).toBe(false);
  });

  test('searching "Skeleton" inside Atlantic (West) finds Skeleton Gorge, and choosing it previews it', async ({ page }) => {
    await ready(page, `?area=${ATLANTIC}`);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('Skeleton');
    // A longer OSM route and the gorge itself match too; the guide's graded route is the one wanted.
    const hit = page.getByRole('option', { name: /^Skeleton Gorge .*· grade 1$/ });
    await expect(hit).toHaveCount(1);
    await hit.click();
    await expect(page.locator('.preview').getByRole('heading', { name: 'Skeleton Gorge', exact: true })).toBeVisible();
    // Its line draws, though it is in another area.
    await expect.poll(() => renderedCount(page, 'route-line'), { timeout: 30_000 }).toBeGreaterThan(0);
  });
});

test.describe('MapView fixes found by wiring the page', () => {
  test('a route picked while the trails are still loading frames its line, not its pin', async ({ page }) => {
    // Fix (a). Entering an area starts the route-lines fetch for its trails; a
    // selection made while that fetch is in flight used to get an
    // already-resolved promise with no lines, and flew to the pin instead.
    // The delay makes the window certain rather than a race.
    let delayed = false;
    await page.route('**/data/route-lines.geojson', async (route) => {
      if (!delayed) {
        delayed = true;
        await new Promise((r) => setTimeout(r, 2500));
      }
      await route.continue();
    });
    await ready(page, `?area=${ATLANTIC}`);
    await page.getByTestId('route-link').filter({ hasText: KASTEELSPOORT_TITLE }).first().click();
    await expect(page.getByTestId('preview-body')).toBeVisible();
    await expect.poll(() => renderedCount(page, 'route-line'), { timeout: 20_000 }).toBeGreaterThan(0);

    const framing = await onMap(
      page,
      async (map, id: string) => {
        const lines = (await (await fetch('data/route-lines.geojson')).json()) as GeoJSON.FeatureCollection<GeoJSON.LineString | GeoJSON.MultiLineString>;
        // The feature MapView frames: the route's first.
        const g = lines.features.find((f) => f.properties!.routeId === id)!.geometry;
        const pts = (g.type === 'LineString' ? [g.coordinates] : g.coordinates).flat();
        const lons = pts.map((p) => p[0]);
        const lats = pts.map((p) => p[1]);
        const cam = map.cameraForBounds(
          [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
          { padding: 64, maxZoom: 15 }
        )!;
        const c = map.getCenter();
        const want = cam.center as { lng: number; lat: number };
        return { zoom: map.getZoom(), want: cam.zoom!, dLng: Math.abs(c.lng - want.lng), dLat: Math.abs(c.lat - want.lat) };
      },
      KASTEELSPOORT_ID
    );
    expectFramed(framing);
  });

  test('a failed route-lines fetch is tried again by the next caller', async ({ page }) => {
    // The fetch was memoised: one failure, and no line drew for the session.
    let requests = 0;
    await page.route('**/data/route-lines.geojson', async (route) => {
      requests++;
      if (requests === 1) await route.fulfill({ status: 503, body: 'down' });
      else await route.continue();
    });
    await ready(page, `?area=${ATLANTIC}`);
    // Entering the area asked for the lines, and that one fetch failed.
    await expect.poll(() => requests, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    // The next real change asks again: the fit settling past the washes changes which
    // routes draw, or failing that the route chosen here. Either way the lines draw.
    await page.getByTestId('route-link').filter({ hasText: KASTEELSPOORT_TITLE }).first().click();
    await expect(page.getByTestId('preview-body')).toBeVisible();
    await expect.poll(() => renderedCount(page, 'route-line'), { timeout: 20_000 }).toBeGreaterThan(0);
    expect(requests).toBeGreaterThanOrEqual(2);
  });

  test('a dot over a trail owns the hover, so hover and click agree', async ({ page }) => {
    // Fix (b). The trails' mousemove now has the click's guard: a pointer on a
    // dot that sits on a trail must not lift the trail under it.
    await ready(page, `?area=${ATLANTIC}`);
    await expect.poll(() => renderedCount(page, 'area-trails'), { timeout: 30_000 }).toBeGreaterThan(0);
    // A dot with a pixel that is on a trail and one that is not, found in the
    // page rather than hard-coded, so a redrawn line cannot silently void it.
    const spot = await onMap(page, (map) => {
      for (const p of map.queryRenderedFeatures(undefined, { layers: ['pins'] })) {
        const c = map.project((p.geometry as GeoJSON.Point).coordinates as [number, number]);
        // A dot alone at its spot, so the click below has one route to select.
        if (map.queryRenderedFeatures([c.x, c.y], { layers: ['pins'] }).length !== 1) continue;
        // Pixels well inside the dot that are also well inside a trail, and one
        // well inside the dot that is off every trail. "Well inside" means its
        // neighbours hit too, so rounding the pointer to whole pixels cannot
        // slip it across an edge.
        const hits = (x: number, y: number, layer: string) => map.queryRenderedFeatures([x, y], { layers: [layer] }).length > 0;
        const around = (x: number, y: number, layer: string) =>
          [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([ox, oy]) => hits(x + ox, y + oy, layer));
        const on: { x: number; y: number; trail: string }[] = [];
        let off: [number, number] | null = null;
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const x = c.x + dx;
            const y = c.y + dy;
            if (!around(x, y, 'pins')) continue;
            if (around(x, y, 'area-trails')) on.push({ x, y, trail: map.queryRenderedFeatures([x, y], { layers: ['area-trails'] })[0].properties.routeId });
            else if (!off && [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([ox, oy]) => !hits(x + ox, y + oy, 'area-trails'))) off = [x, y];
          }
        }
        if (on.length && off) return { pin: String(p.properties.id), on, off };
      }
      return null;
    });
    expect(spot, 'no dot over a trail in this build').not.toBeNull();
    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    // Onto the dot where no trail is: the dot is hovered, as it should be.
    await page.mouse.move(box.x + spot!.off[0], box.y + spot!.off[1]);
    await expect.poll(() => onMap(page, (map, id: string) => !!map.getFeatureState({ source: 'routes', id }).active, spot!.pin), { timeout: 30_000 }).toBe(true);
    // Every on-trail pixel of the dot in turn: before the fix, the first move
    // that landed on the trail lifted it, while the dot stayed the click target.
    for (const { x, y, trail } of spot!.on) {
      await page.mouse.move(box.x + x, box.y + y);
      await page.waitForTimeout(50);
      expect(await lifted(page, trail)).toBe(false);
    }
    expect(await onMap(page, (map, id: string) => !!map.getFeatureState({ source: 'routes', id }).active, spot!.pin)).toBe(true);
    // And the click there selects that same dot.
    const last = spot!.on[spot!.on.length - 1];
    await page.mouse.click(box.x + last.x, box.y + last.y);
    await expect(page.getByTestId('preview-body')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open full route' })).toHaveAttribute('href', new RegExp(`route/${spot!.pin}$`));
  });

  /** A point a few pixels inside an area's wash, found by scanning the map. */
  const pointIn = (page: Page, id: string) =>
    onMap(page, (map, areaId: string) => {
      const c = map.getCanvas();
      const at = (x: number, y: number) => map.queryRenderedFeatures([x, y], { layers: ['area-fill'] })[0]?.properties.areaId;
      for (let y = 0; y < c.clientHeight; y += 6) {
        for (let x = 0; x < c.clientWidth; x += 6) {
          if (at(x, y) === areaId && at(x + 8, y + 8) === areaId) return { x: x + 8, y: y + 8 };
        }
      }
      return null;
    }, id);

  test('a wash under the pointer is lowered, and its card goes, when a zoom passes the washes', async ({ page }) => {
    // Fix (c), zoom. Past z12 the wash layer is gone, so no mouseleave ever
    // came, and the wash and its card stayed up.
    await ready(page);
    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    const silvermine = (await pointIn(page, 'peninsula--silvermine'))!;
    await page.mouse.move(box.x + silvermine.x, box.y + silvermine.y);
    await expect.poll(() => areaHovered(page, 'peninsula--silvermine'), { timeout: 30_000 }).toBe(true);
    await expect(page.getByTestId('floating-card')).toBeVisible();
    // The card is set beside the area it describes, never over the pointer on it.
    const card = (await page.getByTestId('floating-card').boundingBox())!;
    const px = box.x + silvermine.x;
    const py = box.y + silvermine.y;
    expect(px >= card.x && px <= card.x + card.width && py >= card.y && py <= card.y + card.height).toBe(false);

    await page.evaluate(() => {
      const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
      map.zoomTo(13, { around: map.getCenter(), duration: 0 });
    });
    await expect.poll(() => areaHovered(page, 'peninsula--silvermine'), { timeout: 30_000 }).toBe(false);
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
  });

  test('a wash clicked into is lowered when the washes change', async ({ page }) => {
    // Fix (c), washes. Going in changes which washes draw; the one the
    // pointer was on got no mouseleave and stayed raised under the new ones.
    await ready(page);
    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    const tm = (await pointIn(page, 'table-mountain'))!;
    await page.mouse.move(box.x + tm.x, box.y + tm.y);
    await expect.poll(() => areaHovered(page, 'table-mountain'), { timeout: 30_000 }).toBe(true);
    await page.mouse.click(box.x + tm.x, box.y + tm.y);
    await expect(page).toHaveURL(/\?area=table-mountain$/);
    await expect.poll(async () => (await washesDrawn(page)).length, { timeout: 30_000 }).toBe(6);
    expect(await areaHovered(page, 'table-mountain')).toBe(false);
  });
});

/**
 * What the wash layer draws at the camera's zoom: its paint evaluated by
 * MapLibre's engine at map.getZoom(), for a resting (unhovered) wash, and
 * whether the zoom is inside the layer's zoom range at all.
 */
async function washStrength(page: Page): Promise<{ zoom: number; maxzoom: number; opacity: number }> {
  const live = await onMap(page, (map) => ({
    zoom: map.getZoom(),
    maxzoom: map.getLayer('area-fill')!.maxzoom as number,
    paint: map.getPaintProperty('area-fill', 'fill-opacity')
  }));
  const spec = (latest as unknown as Record<string, Record<string, StylePropertySpecification>>).paint_fill['fill-opacity'];
  const parsed = createPropertyExpression(live.paint, 'fill-opacity', spec);
  if (parsed.result !== 'success') throw new Error('fill-opacity did not parse');
  const feature = { type: 'Polygon', properties: { areaId: TABLE_MOUNTAIN }, geometry: [] } as never;
  const opacity = live.zoom < live.maxzoom ? (parsed.value.evaluate({ zoom: live.zoom }, feature, { hovered: false }) as number) : 0;
  return { zoom: live.zoom, maxzoom: live.maxzoom, opacity };
}

for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }]) {
  test.describe(`Table Mountain at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('its six sides draw at full strength, and no pins or clusters', async ({ page }) => {
      // The fit lands at z11.9 (1280x720) to z12.6 (1920x1080). With the top
      // level's z12 threshold the sides drew at 0.05 or not at all, and every
      // route's pin turned on.
      await ready(page);
      await page.getByRole('button', { name: /^Table Mountain/ }).click();
      await expect(page).toHaveURL(/\?area=table-mountain$/);
      await expect.poll(async () => (await framedOnArea(page, TABLE_MOUNTAIN)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
      expectFramed(await framedOnArea(page, TABLE_MOUNTAIN));
      expect(await washesDrawn(page)).toEqual(SIDES);
      const w = await washStrength(page);
      test.info().annotations.push({ type: 'zoom', description: `TM fit z${w.zoom.toFixed(2)}, wash maxzoom ${w.maxzoom}` });
      expect(w.maxzoom).toBe(SIDES_WASH_MAX_ZOOM);
      expect(w.opacity).toBeCloseTo(0.22, 6);
      expect(await renderedCount(page, 'pins')).toBe(0);
      expect(await renderedCount(page, 'pins-cluster')).toBe(0);
    });

    test('closing a popular pick returns to the Table Mountain fit, six washes showing', async ({ page }) => {
      await ready(page, `?area=${TABLE_MOUNTAIN}`);
      await expect.poll(async () => (await framedOnArea(page, TABLE_MOUNTAIN)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
      // The first of Table Mountain's popular picks, in its card.
      await page.locator('.card').getByTestId('route-link').first().click();
      await expect(page.getByTestId('preview-body')).toBeVisible();
      await expect.poll(async () => (await framedOnArea(page, TABLE_MOUNTAIN)).dLat, { timeout: 30_000 }).toBeGreaterThan(0.002);

      await page.getByRole('button', { name: 'Close preview' }).click();
      await expect(page).toHaveURL(/\?area=table-mountain$/);
      await expect.poll(async () => (await framedOnArea(page, TABLE_MOUNTAIN)).dLat, { timeout: 30_000 }).toBeLessThan(0.002);
      expectFramed(await framedOnArea(page, TABLE_MOUNTAIN));
      expect(await washesDrawn(page)).toEqual(SIDES);
      expect((await washStrength(page)).opacity).toBeCloseTo(0.22, 6);
    });
  });
}

test.describe('filters at the opening level', () => {
  /** Route ids drawn as pins, and the number of clusters. */
  const drawn = (page: Page) =>
    onMap(page, (map) => ({
      pins: [...new Set(map.queryRenderedFeatures(undefined, { layers: ['pins'] }).map((f) => String(f.properties.id)))].sort(),
      clusters: map.queryRenderedFeatures(undefined, { layers: ['pins-cluster'] }).length
    }));

  test('choosing "Done" pins the done routes, as on the live site; the area counts stay facts', async ({ page }) => {
    await markDone(page, KASTEELSPOORT_ID);

    await ready(page);
    const tmRow = page.getByRole('button', { name: /^Table Mountain, \d+ routes$/ });
    const before = await tmRow.getAttribute('aria-label');
    expect(await drawn(page)).toEqual({ pins: [], clusters: 0 });

    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Status', { exact: true }).selectOption('done');
    // Closed or open, the control says what is filtered.
    await expect(page.getByRole('button', { name: 'Filter: Done' })).toBeVisible();
    await expect.poll(() => drawn(page), { timeout: 30_000 }).toEqual({ pins: [KASTEELSPOORT_ID], clusters: 0 });
    // The rows are facts about the areas, not about the filter.
    expect(await tmRow.getAttribute('aria-label')).toBe(before);

    // And "To do" pins the rest: something draws, and not the done route.
    await page.getByLabel('Status', { exact: true }).selectOption('todo');
    await expect.poll(async () => { const d = await drawn(page); return d.pins.length + d.clusters; }, { timeout: 30_000 }).toBeGreaterThan(0);
    expect((await drawn(page)).pins).not.toContain(KASTEELSPOORT_ID);

    // Back to "All": the opening map is washes again, with no pins.
    await page.getByLabel('Status', { exact: true }).selectOption('all');
    await expect.poll(() => drawn(page), { timeout: 30_000 }).toEqual({ pins: [], clusters: 0 });
  });

  test('choosing "Mapped" pins every located route', async ({ page }) => {
    // "Unmapped" routes have no coordinates, so they never pin; "Mapped" is
    // the location filter that shows on the map.
    await ready(page);
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Location', { exact: true }).selectOption('mapped');
    await expect.poll(async () => { const d = await drawn(page); return d.pins.length + d.clusters; }, { timeout: 30_000 }).toBeGreaterThan(0);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('tapping the Silvermine row shows its card with Explore, and Explore goes in', { tag: '@core' }, async ({ page }) => {
    await ready(page);
    // The phone's list starts folded to one bar.
    await page.getByRole('button', { name: 'Show Hiking areas' }).tap();
    await page.getByRole('button', { name: /^Silvermine/ }).tap();
    const explore = page.getByRole('button', { name: 'Explore Silvermine' });
    await expect(explore).toBeVisible();
    await expect(page.getByTestId('area-summary')).toHaveText(/^\d+ routes · grades \d+–\d+$/);
    // The card stands in for the list, and its wash is the one raised.
    await expect(page.locator('.areas')).toHaveCount(0);
    await expect.poll(() => areaHovered(page, 'peninsula--silvermine'), { timeout: 30_000 }).toBe(true);
    // Touch targets are thumb-sized.
    expect((await explore.boundingBox())!.height).toBeGreaterThanOrEqual(48);

    await explore.tap();
    await expect(page).toHaveURL(/\?area=peninsula--silvermine$/);
    await expect(page.getByRole('heading', { name: 'Silvermine' })).toBeVisible();
    await expect(page.getByRole('button', { name: '← All areas' })).toBeVisible();
  });

  test('a tap on empty map clears the card', async ({ page }) => {
    await ready(page);
    // The phone's list starts folded to one bar.
    await page.getByRole('button', { name: 'Show Hiking areas' }).tap();
    await page.getByRole('button', { name: /^Silvermine/ }).tap();
    await expect(page.getByRole('button', { name: 'Explore Silvermine' })).toBeVisible();
    const blank = await onMap(page, (map) => {
      const c = map.getCanvas();
      const r = c.getBoundingClientRect();
      // Nothing a tap answers for within its reach (MapView looks up to 12 px around the
      // finger): a wash or pin, and equally a landmark, path, stream or cliff, each of which
      // opens a card of its own. Which spot comes first depends on how the machine lays the
      // page out, and in CI it was one beside such a feature.
      const quiet = /^(area-|pins|waypoints|landmark|peaks|pois|paths$|waterways$|cliffs|trip-line)/;
      const layers = map.getStyle().layers.map((l) => l.id).filter((id) => quiet.test(id));
      for (let y = 40; y < c.clientHeight - 60; y += 10) {
        for (let x = 10; x < c.clientWidth - 60; x += 10) {
          // Blank map, and the map is what a finger there would touch: the toolbar and the
          // map's own buttons sit over its corners.
          if (document.elementFromPoint(r.left + x, r.top + y) !== c) continue;
          if (map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers }).length === 0) return { x, y };
        }
      }
      return null;
    });
    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    await page.touchscreen.tap(box.x + blank!.x, box.y + blank!.y);
    await expect(page.getByRole('button', { name: 'Explore Silvermine' })).toHaveCount(0);
    await expect(page.locator('.areas .name')).toHaveCount(5);
  });
});

// The quiet map (docs/superpowers/specs/2026-12-15-quiet-map-design.md): no route lines until the
// zoom, an entered area or "All routes, faintly" asks, and the same lines whatever a route's source.
test.describe('the quiet map', () => {
  const LINES = ['area-trails', 'area-trails-approx', 'area-trails-faint', 'area-trails-faint-approx'];
  const LIONS_HEAD = { center: [18.3895, -33.9352] as [number, number], zoom: 14 };
  /** Features drawn on any of the layers, anywhere on the canvas. */
  const drawnOn = (page: Page, layers: string[]) =>
    onMap(page, (map, ls: string[]) => map.queryRenderedFeatures(undefined, { layers: ls.filter((l) => map.getLayer(l)) }).length, layers);
  const lookAt = (page: Page, cam: { center: [number, number]; zoom: number }) =>
    onMap(page, (map, c: { center: [number, number]; zoom: number }) => { map.jumpTo(c); }, cam);

  test('the opening map draws no route lines', async ({ page }) => {
    await ready(page);
    await expect.poll(() => renderedCount(page, 'area-fill'), { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await drawnOn(page, LINES)).toBe(0);
  });

  test('zooming in by hand draws the routes in view, of every source, and enters no area', async ({ page }) => {
    await ready(page);
    await lookAt(page, LIONS_HEAD);
    await expect.poll(() => drawnOn(page, ['area-trails']), { timeout: 30_000 }).toBeGreaterThan(0);
    const ids = await onMap(page, (map) => [...new Set(map.queryRenderedFeatures(undefined, { layers: ['area-trails'] }).map((f) => String(f.properties.routeId)))]);
    // A guide route and an OpenStreetMap route, on the one layer.
    expect(ids.some((id) => id.startsWith('table-mountain--lions-head--'))).toBe(true);
    expect(ids.some((id) => id.startsWith('osm-'))).toBe(true);
    expect(new URL(page.url()).searchParams.get('area')).toBeNull();
  });

  test('zoomed in by hand, the panel offers the area in one row, and the row goes in', async ({ page }) => {
    await ready(page);
    await lookAt(page, LIONS_HEAD);
    const row = page.getByRole('button', { name: /^Lion's Head · \d+ routes/ });
    await expect(row).toBeVisible({ timeout: 30_000 });
    // The list under it has not followed the camera.
    await expect(page.getByRole('heading', { name: 'Hiking areas' })).toBeVisible();
    await row.click();
    await expect(page).toHaveURL(/area=table-mountain--lions-head/);
  });

  test('the row goes when the map zooms back out', async ({ page }) => {
    await ready(page);
    await lookAt(page, LIONS_HEAD);
    const row = page.getByRole('button', { name: /^Lion's Head · \d+ routes/ });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await lookAt(page, { center: LIONS_HEAD.center, zoom: 10.5 });
    await expect(row).toBeHidden();
    await expect.poll(() => drawnOn(page, LINES), { timeout: 30_000 }).toBe(0);
  });

  test('no row over the sea', async ({ page }) => {
    await ready(page);
    await lookAt(page, { center: [18.3, -33.95], zoom: 14 });
    // Each look waits for the map to settle, which alone can take more than the default 5 s when busy.
    await expect.poll(() => onMap(page, (map) => map.getZoom()), { timeout: 30_000 }).toBe(14);
    await expect(page.getByRole('button', { name: /· \d+ routes ›/ })).toHaveCount(0);
  });

  test('a route picked among the washes still shows its own line, and no others', async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('Kasteelspoort path');
    await page.getByRole('option', { name: KASTEELSPOORT_TITLE }).first().click();
    await expect(page.getByLabel('Route preview')).toBeVisible();
    await expect.poll(() => drawnOn(page, ['route-line']), { timeout: 30_000 }).toBeGreaterThan(0);
  });

  test('"All routes, faintly" draws lines on the opening map', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('kaapspoor.layers', JSON.stringify({ v: 4, allRoutes: true })));
    await ready(page);
    await expect.poll(() => drawnOn(page, ['area-trails-faint']), { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await drawnOn(page, ['area-trails'])).toBe(0);
  });

  test('a saved choice to hide the old route network loads, with faint routes off', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('kaapspoor.layers', JSON.stringify({ v: 3, network: false })));
    await ready(page);
    await expect.poll(() => renderedCount(page, 'area-fill'), { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await drawnOn(page, LINES)).toBe(0);
  });

  test('the Hex opens with its routes drawn, dashed where approximate', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'hex-river'));
    await ready(page);
    await expect.poll(() => drawnOn(page, ['area-trails']), { timeout: 30_000 }).toBeGreaterThan(0);
    await expect.poll(() => drawnOn(page, ['area-trails-approx']), { timeout: 30_000 }).toBeGreaterThan(0);
    const dash = await onMap(page, (map) => map.getPaintProperty('area-trails-approx', 'line-dasharray'));
    expect(dash).toEqual([2, 2]);
  });
});

test.describe('a landmark on a trail or a wash', () => {
  /**
   * A base-map landmark's dot or label, found by scanning the map, at a point where `over` is drawn too
   * and nothing that owns the pointer (a pin, cluster or open hike's mark or line) is: held a pixel round
   * it, so the click's whole-pixel rounding cannot slip it off. Map coordinates.
   */
  const landmarkOver = (page: Page, over: string[]) =>
    onMap(page, (map, layersOver: string[]) => {
      const style = map.getStyle().layers.map((l) => l.id);
      const base = style.filter((id) => /^(pois-|peaks|landmark-places)/.test(id));
      const owners = style.filter((id) => /^(pins|pins-cluster|explore-places|waypoints-dot)$/.test(id) || /^hike-/.test(id));
      const under = layersOver.filter((id) => map.getLayer(id));
      const c = map.getCanvas();
      const hit = (q: [number, number], layers: string[]) => layers.length > 0 && map.queryRenderedFeatures(q, { layers }).length > 0;
      for (const f of map.queryRenderedFeatures(undefined, { layers: base })) {
        if (f.geometry.type !== 'Point') continue;
        const p = map.project(f.geometry.coordinates as [number, number]);
        if (p.x < 60 || p.y < 60 || p.x > c.clientWidth - 60 || p.y > c.clientHeight - 60) continue;
        for (let dy = -6; dy <= 6; dy += 2) {
          for (let dx = -6; dx <= 6; dx += 2) {
            const x = Math.round(p.x + dx), y = Math.round(p.y + dy);
            const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([ox, oy]) => [x + ox, y + oy] as [number, number]);
            if (around.every((q) => hit(q, base) && hit(q, under) && !hit(q, owners))) return { x, y };
          }
        }
      }
      return null;
    }, over);

  test('a landmark sitting on a trail opens its card, and the trail is not selected as well', async ({ page }) => {
    await ready(page, `?area=${ATLANTIC}`);
    await expect.poll(() => renderedCount(page, 'area-trails'), { timeout: 30_000 }).toBeGreaterThan(0);
    // Close enough that the area's labels and dots are drawn over its trails.
    await onMap(page, (map) => map.jumpTo({ zoom: Math.max(map.getZoom(), 14.5) }));
    let spot: { x: number; y: number } | null = null;
    await expect.poll(async () => (spot = await landmarkOver(page, ['area-trails', 'area-trails-approx'])), { timeout: 30_000 }).not.toBeNull();
    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    await page.mouse.click(box.x + spot!.x, box.y + spot!.y);
    const card = page.getByRole('dialog');
    await expect(card).toHaveCount(1, { timeout: 10_000 });
    await expect(card.getByRole('button', { name: 'Navigate here' })).toBeVisible();
    // One answer: no route selected under it, so no preview, and the one card still the landmark's.
    await page.waitForTimeout(1000);
    await expect(page.getByTestId('preview-body')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(card.getByRole('button', { name: 'Navigate here' })).toBeVisible();
  });

  test('a landmark over an area wash on the opening map opens its card, and the area is not entered', async ({ page }) => {
    await ready(page);
    // Still the opening level and under its washes, but close enough that peaks are drawn.
    await onMap(page, (map, z: number) => map.jumpTo({ zoom: z }), AREA_WASH_MAX_ZOOM - 0.7);
    await expect.poll(() => renderedCount(page, 'area-fill'), { timeout: 30_000 }).toBeGreaterThan(0);
    let spot: { x: number; y: number } | null = null;
    await expect.poll(async () => (spot = await landmarkOver(page, ['area-fill'])), { timeout: 30_000 }).not.toBeNull();
    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    await page.mouse.click(box.x + spot!.x, box.y + spot!.y);
    const card = page.getByRole('dialog');
    await expect(card).toHaveCount(1, { timeout: 10_000 });
    await expect(card.getByRole('button', { name: 'Navigate here' })).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(page).not.toHaveURL(/[?&]area=/);
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });
});
