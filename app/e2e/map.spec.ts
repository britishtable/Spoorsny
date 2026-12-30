import { test, expect, type Page } from '@playwright/test';

const KASTEELSPOORT_ID = 'table-mountain--atlantic-west--kasteelspoort';
const KASTEELSPOORT_TITLE = 'Kasteelspoort path (KP)';
// A route with no drawn line: past the washes a pin stands in only for those (quiet map), so the
// pin tests need one. Kasteelspoort has a line, and there its line is what draws.
const PINNED_ID = 'table-mountain--atlantic-west--valken-ravine';
const PINNED_TITLE = 'Valken Ravine';
// One of the 31 area-approx routes, and one of the 7 stacked on the Table
// Mountain / Atlantic West centroid (r=3911 m) that the plan calls out as a
// known limitation. Its title is unique in the dataset, so the panel's search
// narrows to it alone.
const APPROX_TITLE = 'Slangolie Ravine';
// Both routes above are in this area. The opening map shows areas, not pins
// or route rows (the area map), so a test that needs either enters the area
// first, exactly as a reader does: choosing it puts its rows in the panel and
// its unlined routes on the map as dots.
const ATLANTIC = 'table-mountain--atlantic-west';

async function openArea(page: Page, areaId: string): Promise<void> {
  await page.goto(`?area=${areaId}`);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
    timeout: 30_000
  });
}

/** The area a route belongs to: its id's first two segments. */
const areaOf = (routeId: string) => routeId.split('--').slice(0, 2).join('--');

/**
 * Rendered feature count for a layer, or -1 if the style has no such layer --
 * the same distinction the of() helper inside the opening-view test draws, and
 * for the same reason: queryRenderedFeatures does not throw for an unknown
 * layer, it returns [], so "absent" and "drew nothing" are otherwise identical.
 */
async function renderedCount(page: Page, layer: string): Promise<number> {
  return page.evaluate(async (id) => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
      __maplibreMap?: import('maplibre-gl').Map;
    };
    const map = el.__maplibreMap!;
    // Settled is 'idle', or loaded and still on two looks a quarter second apart: waiting on
    // 'idle' alone hangs when the event never comes (measured in areas.spec's onMap, and here
    // on "deselecting clears the line", where each poll hung and the test timed out with the
    // line long gone).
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
    return map.getLayer(id) ? map.queryRenderedFeatures(undefined, { layers: [id] }).length : -1;
  }, layer);
}

/**
 * Selects a route by clicking its row in the current panel: after openArea,
 * the full, unfiltered list of that area's routes.
 *
 * Inside an area the pins are not clustered (each unlined route is its own
 * dot), so this path does NOT exercise a selection inside a cluster. That case
 * -- a selection framed on its uncertainty bounds sits below clusterMaxZoom,
 * so the selected point is inside a cluster, and the circle once drew nothing
 * in normal use while a single-pin test passed -- has its own test below,
 * selecting from a broad search at the top level where clusters are on.
 */
async function selectFromPanel(page: Page, title: string): Promise<void> {
  await page.getByTestId('route-link').filter({ hasText: title }).first().click();
  await expect(page.getByTestId('preview-body')).toBeVisible();
}

// MapView stashes the live MapLibre instance on the map container for tests
// only (see the __maplibreMap comment in MapView.svelte) — WebGL pixels are
// not queryable from Playwright, and it is the only way to assert on real
// MapLibre state such as feature ids and rendered/source feature counts.
// Pins cluster below zoom 13 (clusterMaxZoom), so tests that need an
// individual, un-clustered pin jump to a known route at zoom 15 first.
async function jumpToPin(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(async (id) => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
      __maplibreMap?: import('maplibre-gl').Map;
    };
    const map = el.__maplibreMap!;
    // Relative fetch: resolves under whichever project's base path the
    // current document was served from (see playwright.config.ts).
    const routes = (await (await fetch('data/routes-index.json')).json()) as Array<{
      id: string;
      coords: { lon: number; lat: number } | null;
    }>;
    const target = routes.find((r) => r.id === id);
    if (!target?.coords) throw new Error(`fixture route ${id} has no coords`);
    map.jumpTo({ center: [target.coords.lon, target.coords.lat], zoom: 15 });
    await new Promise<void>((resolve) => map.once('idle', () => resolve()));
    const point = map.project([target.coords.lon, target.coords.lat]);
    // Pins show at the opening level only once the reader zooms past the
    // washes (z12), and the page hears of the zoom after it ends; wait for
    // this route's pin to be drawn rather than assuming it already is.
    for (let i = 0; i < 100; i++) {
      const pins = map.queryRenderedFeatures([point.x, point.y], { layers: ['pins'] });
      if (pins.some((f) => f.properties?.id === id)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    return { x: point.x, y: point.y };
  }, PINNED_ID);
}

test.describe('map', () => {
  test('mounts a WebGL canvas', { tag: ['@core', '@subpath'] }, async ({ page }) => {
    await page.goto('');
    const canvas = page.locator('[data-testid="map"] canvas');
    await expect(canvas).toBeVisible();
  });

  test('adds the pin layer once the style has loaded', { tag: ['@core', '@subpath'] }, async ({ page }) => {
    await page.goto('');
    // MapView sets data-map-ready only after the style load event fired and the
    // pins layer was added, so this asserts the real thing rather than merely
    // that a canvas element exists.
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });
  });

  test('shows the OpenStreetMap attribution the licence requires', { tag: '@core' }, async ({ page }) => {
    await page.goto('');
    // The attribution is the sources': it exists once the style has loaded, which under load can
    // take longer than expect's default 5 s.
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap', { timeout: 15_000 });
    await expect(page.locator('.maplibregl-ctrl-attrib-inner')).toHaveText('© OpenStreetMap contributors, elevation data from Copernicus DEM');
  });

  test('the small map keeps its credit folded until its (i) is tapped, and names OpenStreetMap once', { tag: '@core' }, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('route/table-mountain--atlantic-west--kasteelspoort');
    const small = page.getByTestId('locator-map');
    const words = small.locator('.maplibregl-ctrl-attrib-inner');
    const button = small.locator('.maplibregl-ctrl-attrib-button');
    await expect(words).toHaveText('© OpenStreetMap contributors, elevation data from Copernicus DEM', { timeout: 30_000 });
    await expect(button).toBeVisible();
    await expect(words).toBeHidden();

    // 21 px from its middle is still the button: a finger has 44 px.
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.click(at.x - 21, at.y);
    await expect(words).toBeVisible();
    await button.click();
    await expect(words).toBeHidden();

    await button.focus();
    await page.keyboard.press('Enter');
    await expect(words).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(words).toBeHidden();
  });

  test('offers one locate button', async ({ page }) => {
    await page.goto('');
    await expect(page.getByRole('button', { name: 'Show where I am' })).toBeVisible();
    await expect(page.locator('.maplibregl-ctrl-geolocate')).toHaveCount(0);
  });

  test('the website has no record or mark buttons, and keeps locate', async ({ page }) => {
    // Nobody carries a computer on a hike: recording is the phone app's.
    await page.goto('');
    await expect(page.getByRole('button', { name: 'Show where I am' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record a hike' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Mark this spot' })).toHaveCount(0);
  });

  test('keeps a layer turned off across a region switch', async ({ page }) => {
    await page.goto('');
    const ready = page.locator('[data-testid="map"][data-map-ready="true"]');
    await expect(ready).toBeAttached({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Layers' }).click();
    await page.getByRole('switch', { name: 'Peaks' }).uncheck();
    await page.getByRole('button', { name: /Region: / }).click();
    await page.getByRole('menuitemradio', { name: 'Hex River' }).click();
    await expect(ready).toBeAttached({ timeout: 15_000 });
    const vis = await page.getByTestId('map').evaluate((el) => {
      const map = (el as HTMLElement & { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
      return [map.getLayoutProperty('peaks-headline', 'visibility'), map.getLayoutProperty('pois-hut', 'visibility')];
    });
    expect(vis).toEqual(['none', 'visible']);
  });

  test('switches to the Hex River map, with its own tiles and its huts', { tag: ['@core', '@subpath'] }, async ({ page }) => {
    await page.goto('');
    const ready = page.locator('[data-testid="map"][data-map-ready="true"]');
    await expect(ready).toBeAttached({ timeout: 15_000 });
    await page.getByRole('button', { name: /Region: / }).click();
    await page.getByRole('menuitemradio', { name: 'Hex River' }).click();
    await expect(ready).toBeAttached({ timeout: 15_000 });
    const state = await page.getByTestId('map').evaluate((el) => {
      const map = (el as HTMLElement & { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
      const src = map.getStyle().sources.trails as { url: string };
      const c = map.getCenter();
      return { url: src.url, lon: c.lng, lat: c.lat, pins: !!map.getLayer('pins') };
    });
    expect(state.url).toMatch(/trails-hex-river\.pmtiles$/);
    expect(state.lon).toBeGreaterThan(19.25);
    expect(state.lon).toBeLessThan(20.05);
    expect(state.lat).toBeGreaterThan(-33.7);
    expect(state.lat).toBeLessThan(-33.1);
    expect(state.pins).toBe(true);
  });

  test('hovering a panel row highlights it, proving the map/panel sync', async ({ page }) => {
    // Route rows are an area's: enter one (see openArea).
    await page.goto(`?area=${ATLANTIC}`);
    // Wait for the map before touching the panel. Not because this test needs
    // the map, but because it needs the page to have stopped moving: until the
    // style loads, the sidebar is still reflowing under the pointer.
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const row = page.getByTestId('route-link').first();
    // Hover rather than click: a click previews the route (Phase 4c), which
    // replaces the tree and would take the row out of the document before the
    // shared selection state could be observed. Assert the hovered class, not
    // aria-current — a transient hover deliberately does not claim to be the
    // current item.
    //
    // The hover is retried, not just the assertion. This failed once in CI at
    // the subpath config and passed on re-run; it could not be reproduced in
    // isolation, nor under a 20x CPU throttle, so the mechanism is not proven.
    // What is certain is that toHaveClass already auto-retries and still failed,
    // so the highlight never arrived at all -- meaning the pointer was no longer
    // over the row (a reflow moving it away fires mouseleave) or the listener
    // was not yet attached when the event fired. Both are one-shot misses that
    // re-asserting can never recover and re-hovering always can. If hover truly
    // stops highlighting, this still fails: toPass exhausts its timeout.
    await expect(async () => {
      await row.hover();
      await expect(row).toHaveClass(/hovered/, { timeout: 1000 });
    }).toPass({ timeout: 15_000 });

    await expect(row).not.toHaveAttribute('aria-current', 'true');
  });

  test('a located route page shows its locator map', { tag: ['@core', '@subpath'] }, async ({ page }) => {
    await page.goto('route/table-mountain--atlantic-west--kasteelspoort');
    await expect(page.getByTestId('locator-map')).toBeVisible();
  });

  test('promoteId binds real string feature ids, so setFeatureState can match them', async ({
    page
  }) => {
    // Regression proof for: MapLibre GeoJSON sources parseInt() a string
    // feature.id (routes-index.svelte-shared/maplibre-gl-shared-dev.mjs:
    // "if (typeof feature.id === 'string') this.id = parseInt(feature.id, 10)"),
    // which turns our slug ids ("table-mountain--...") into NaN. Without
    // `promoteId: 'id'` on the source, setFeatureState({id: '<slug>'}) would
    // never match a rendered feature and done/active pin styling would be
    // silently dead. This asserts the id MapLibre actually rendered with is
    // the real slug string, not NaN/undefined/a number.
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    await jumpToPin(page);

    const ids = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      const features = el.__maplibreMap!.queryRenderedFeatures(undefined, { layers: ['pins'] });
      return features.map((f) => f.id);
    });

    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect(typeof id).toBe('string');
      expect(id).not.toBe('NaN');
      expect((id as string).length).toBeGreaterThan(0);
    }
    expect(ids).toContain(PINNED_ID);
  });

  test('filtering the panel also filters the map pins, not just the list', async ({ page }) => {
    // +page.svelte passes the *filtered* entries into MapView. Before the fix,
    // MapView wrote the GeoJSON source once inside map.on('load') and never
    // again, so this would have stayed at the unfiltered count.
    //
    // Inside an area, where the pins are its routes without a line (the
    // opening map has none to filter). Filtering narrows the area's list and
    // its map together: nothing is done here, so "Done" leaves no pin, and
    // clearing the filter brings them back.
    await page.goto(`?area=${ATLANTIC}`);
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const pinCount = () =>
      page.evaluate(() => {
        const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
          __maplibreMap?: import('maplibre-gl').Map;
        };
        const source = el.__maplibreMap!.getSource('routes') as import('maplibre-gl').GeoJSONSource;
        // serialize().data is exactly what was last passed to setData — the
        // ground truth of what the map's been told to show, independent of
        // clustering/zoom/viewport, which querying rendered features is not.
        const data = source.serialize().data as GeoJSON.FeatureCollection;
        return data.features.length;
      });

    const before = await pinCount();
    expect(before).toBeGreaterThan(1);

    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Status', { exact: true }).selectOption('done');
    await expect(page.getByRole('button', { name: 'Filter: Done' })).toBeVisible();
    await expect.poll(pinCount).toBe(0);
    // The emptied list says it is the filter, and its one action clears it (audit F8).
    await expect(page.getByText('Your filter hides every route.')).toBeVisible();
    await page.locator('.ks-btn-primary', { hasText: 'Clear filter' }).click();
    await expect.poll(pinCount).toBe(before);
  });

  test('fills the viewport instead of stretching to the sidebar content height', async ({
    page
  }) => {
    // Regression test for a bug where body { min-height: 100dvh } (rather than
    // height) left main's flex-basis, and therefore .split's `height: 100%`,
    // resolving against content size instead of the viewport. With all 184
    // routes rendered inside always-open <details>, the sidebar's full content
    // height became the height every ancestor -- main, .split, and the map
    // pane -- stretched to match (measured at 7180px against a 720px
    // viewport), and the sidebar's own overflow-y: auto never engaged because
    // its box was unbounded. This asserts the map pane stays viewport-sized,
    // the home page itself does not scroll, and the sidebar scrolls
    // internally instead.
    //
    // Inside Atlantic (West), whose 37 routes overflow the sidebar: the
    // opening list of five areas would not, so could not prove it scrolls.
    await page.goto(`?area=${ATLANTIC}`);
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const viewport = page.viewportSize();
    if (!viewport) throw new Error('no viewport size');

    // The map page has no header bar (MapToolbar floats over the map), so it counts as 0.
    const headerHeight = (await page.locator('header').count())
      ? await page.locator('header').evaluate((el) => el.getBoundingClientRect().height)
      : 0;
    const expectedMapHeight = viewport.height - headerHeight;

    const mapHeight = await page
      .locator('[data-testid="map"]')
      .evaluate((el) => el.getBoundingClientRect().height);
    // Within 10% of the viewport-minus-header height -- nowhere close to the
    // ~10x-too-tall figure the bug produced.
    expect(mapHeight).toBeGreaterThan(expectedMapHeight * 0.9);
    expect(mapHeight).toBeLessThan(expectedMapHeight * 1.1);

    const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    // A small tolerance for scrollbars/subpixel rounding, not the ~10x
    // overflow the bug produced.
    expect(scrollHeight).toBeLessThan(viewport.height + 20);

    const sidebar = await page
      .locator('.split aside')
      .evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
    // All of the area's routes are rendered at once, so the sidebar's content
    // is guaranteed to overflow its box -- proving it scrolls internally
    // rather than growing the page.
    expect(sidebar.scrollHeight).toBeGreaterThan(sidebar.clientHeight);
  });

  test('clicking a pin opens the preview of its route, whose link navigates client-side', { tag: ['@core', '@subpath'] }, async ({ page }) => {
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const point = await jumpToPin(page);
    // The map pane can be far taller than the viewport (it stretches to the
    // full, always-expanded route-tree sidebar's content height rather than
    // being clipped to the viewport — a pre-existing layout characteristic,
    // not something this fix wave touches), so the projected pixel is
    // frequently well below the visible area. Scroll it into view before
    // measuring the container's on-screen position, or the click below lands
    // outside the viewport entirely.
    const unscrolledBox = await page.locator('[data-testid="map"]').boundingBox();
    if (!unscrolledBox) throw new Error('map container has no bounding box');
    const docY = unscrolledBox.y + point.y;
    await page.evaluate((y) => window.scrollTo(0, Math.max(0, y - window.innerHeight / 2)), docY);

    const box = await page.locator('[data-testid="map"]').boundingBox();
    if (!box) throw new Error('map container has no bounding box');
    await page.mouse.click(box.x + point.x, box.y + point.y);

    const link = page.getByRole('link', { name: 'Open full route' });
    await expect(link).toBeVisible();

    // A full page load tears down the JS realm and any global set on
    // `window`; a client-side SvelteKit navigation does not. This is the
    // most direct way to tell the two apart from outside the page.
    await page.evaluate(() => {
      (window as unknown as { __kaapspoorNoReload?: boolean }).__kaapspoorNoReload = true;
    });

    await link.click();

    await expect(page).toHaveURL(new RegExp(`route/${PINNED_ID}$`));
    expect(
      await page.evaluate(
        () => (window as unknown as { __kaapspoorNoReload?: boolean }).__kaapspoorNoReload
      )
    ).toBe(true);
  });

  test('the opening view is not buried under paths and minor peaks', async ({ page }) => {
    // fitBounds spans only the located routes inside BASEMAP_BOUNDS (now the
    // ~22x49 km Cape Town region, not the old province-wide box), so the
    // opening zoom sits far higher than the pre-recut z7-8 range -- this
    // measures the actual camera a visitor lands on rather than a hardcoded
    // value, so a framing regression fails here. The band has both a floor
    // (catches fitBounds widening back out to routes outside the region) and
    // a ceiling (catches bounds collapsing to a single point).
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const countsAt = async (zoom?: number, center?: [number, number]) =>
      page.evaluate(
        async ({ z, c }) => {
          const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
            __maplibreMap?: import('maplibre-gl').Map;
          };
          const map = el.__maplibreMap!;
          // Every call site either omits both zoom and center (measuring the
          // real opening camera) or passes both explicitly — there is no
          // camera this fell back to, so there is nothing to default.
          if (z !== undefined && c !== undefined) {
            map.jumpTo({ center: c, zoom: z });
          }
          // Only wait for 'idle' if the map isn't already settled -- it's only
          // guaranteed to fire again if something is still moving/loading, and
          // when z is omitted (measuring the real opening camera) the map may
          // already be idle by the time this runs.
          if (!map.loaded() || map.isMoving()) {
            await new Promise<void>((resolve) => map.once('idle', () => resolve()));
          }
          // queryRenderedFeatures does NOT throw for an unknown layer — it fires
          // an error event and returns []. So "layer absent" and "layer drew
          // nothing" are indistinguishable from its return value alone, and at
          // the opening view the expected count is 0 for exactly the layers most
          // worth protecting. Ask the style directly instead.
          const of = (id: string) =>
            map.getLayer(id) ? map.queryRenderedFeatures(undefined, { layers: [id] }).length : -1;
          return {
            zoom: map.getZoom(),
            paths: of('paths'),
            peaksMinor: of('peaks-minor'),
            peaksMajor: of('peaks-major'),
            roadsMajor: of('roads-major'),
            pins: of('pins') + of('pins-cluster'),
            washes: of('area-fill'),
            areaNames: of('area-label'),
            landcover: of('landcover'),
            placesSettlement: of('places-settlement'),
            placesSuburb: of('places-suburb'),
            peaksHeadline: of('peaks-headline')
          };
        },
        { z: zoom, c: center }
      );

    // No zoom argument: measure the camera fitBounds actually left the map on.
    const overview = await countsAt();
    console.log(`observed opening zoom: ${overview.zoom}`);
    // The assertion that catches a framing regression directly: if boundsOf
    // widens back out to include routes with no basemap under them, this is
    // what fails first.
    expect(overview.zoom).toBeGreaterThan(9);
    expect(overview.zoom).toBeLessThan(15);

    // -1 means the layer is missing from the style entirely — a rename or a
    // deletion, which must fail differently from "correctly scoped out".
    expect(overview.paths).not.toBe(-1);
    expect(overview.peaksMinor).not.toBe(-1);
    expect(overview.roadsMajor).not.toBe(-1);
    expect(overview.paths).toBe(0);
    expect(overview.peaksMinor).toBe(0);
    // The areas are the point of the opening map: at the zoom it opens on,
    // they must be the thing that renders, named. Before the area map this
    // asserted the pins rendered; the opening map now deliberately has none
    // (they show inside an area, or once zoomed past the washes), and pins
    // here would bury the areas exactly as paths and minor peaks would.
    expect(overview.washes).toBeGreaterThan(0);
    expect(overview.areaNames).toBe(5);
    expect(overview.pins).toBe(0);
    // Regression proof for the over-correction this fix addresses: hiding
    // roads entirely left the overview blank apart from background, water and
    // pins. Trunk/primary roads must still render at the opening view.
    expect(overview.roadsMajor).toBeGreaterThan(0);

    // Phase 4b: the opening view must now show what it was given. These were
    // all in the archive and drawn by nothing before this plan.
    expect(overview.landcover).toBeGreaterThan(0);
    expect(overview.placesSettlement).toBeGreaterThan(0);
    // peaksHeadline is deliberately NOT asserted > 0 here. It passed in
    // Playwright's viewport by luck and measured 0 in a real browser at
    // z10.37 (Chrome): confirmed by hiding pins-cluster-count, which took
    // headline peaks from 0 -> 2. MapLibre places later symbol layers first,
    // so the route cluster badges win the collision against peak labels —
    // correct behaviour for a route-discovery map, since the clusters are the
    // point, but it makes this assertion viewport-dependent and flaky. Town
    // labels (placesSettlement, asserted above, rendered 6 in the browser)
    // are what actually orient the overview; peak labels are asserted at the
    // close-in camera below, where clusters have broken apart. (Since the
    // area map the opening shows no clusters; the area names, drawn on top,
    // win those collisions instead, so the reasoning stands.)
    // Suburbs are 231 features against 14 settlements — they must NOT be here.
    expect(overview.placesSuburb).toBe(0);
    // Absent layers return -1; a rename must fail loudly, not silently pass.
    // peaksHeadline is checked for existence only (see above for why its
    // count is not asserted here).
    for (const v of [overview.landcover, overview.placesSettlement, overview.peaksHeadline]) {
      expect(v).not.toBe(-1);
    }

    // Raster layers are not returned by queryRenderedFeatures, so assert
    // hillshade's presence in the style directly rather than a feature count.
    const hasHillshade = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      return !!el.__maplibreMap!.getLayer('hillshade');
    });
    expect(hasHillshade).toBe(true);

    // No single close-in camera gives every asserted layer real headroom: the
    // 6-camera grid measured for this plan found placesSuburb topping out at
    // 1 feature everywhere at z14/z15 (one label collision away from
    // flaking), while a z13 camera over the same area has it at 7 -- suburb
    // labels are densest right at their own minzoom, before the viewport
    // narrows. peaks-minor cannot be checked at z13 though: that tier starts
    // at z14. So the close-in check is split across the camera where each
    // subject actually has margin, rather than forcing one camera to cover
    // both and accepting a count of 1.

    // Suburbs at z13, the zoom places-suburb starts at and where they are
    // densest before the viewport narrows: 7 features here against 1 at any
    // z14 camera measured, so this does not sit one collision away from
    // failing.
    const suburbView = await countsAt(13, [18.42, -33.96]);
    expect(suburbView.paths).toBeGreaterThan(0);
    expect(suburbView.placesSuburb).toBeGreaterThan(0);

    // Peaks at z14 over Hout Bay/Llandudno, not an arbitrary close-in view:
    // peaks-minor moved to minzoom 14 in a later task of this plan (headline
    // >= 1000m at z8, major 600-999m at z12, minor <600m at z14), so z13
    // renders zero minor peaks everywhere -- that trap is exactly why this is
    // a second camera rather than reusing suburbView. Measured directly: this
    // camera renders Little Lion's Head (437 m) and Houtbaainek by name in
    // peaks-minor. The Table Mountain plateau camera was rejected for this
    // reason -- its named peaks (Blinkwater Peak, Table Mountain itself,
    // etc.) are mostly 900 m+ and land in peaks-major, not here.
    const peakView = await countsAt(14, [18.36, -34.02]);
    expect(peakView.paths).toBeGreaterThan(0);
    expect(peakView.peaksMinor).toBeGreaterThan(0);
  });

  test('holds the camera to the country, so panning cannot wander off the map', async ({
    page
  }) => {
    // Each region is drawn on a sparse map of the whole country (map/backdrop.ts). The
    // camera is free across it and held to the box the backdrop is built for, so a visitor
    // never sees where the data ends. This reads the real MapLibre camera constraint back,
    // rather than just checking a prop was passed somewhere.
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const maxBounds = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      const b = el.__maplibreMap!.getMaxBounds();
      if (!b) return null;
      return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    });

    // BACKDROP_BOUNDS, the box tools/tiles/build-backdrop.sh builds.
    expect(maxBounds).toEqual({ west: 14, south: -37, east: 35.5, north: -20.5 });
  });
});

test.describe('selection and uncertainty', () => {
  test('clicking a pin previews that route without leaving the map', async ({ page }) => {
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const point = await jumpToPin(page);
    const unscrolledBox = await page.locator('[data-testid="map"]').boundingBox();
    if (!unscrolledBox) throw new Error('map container has no bounding box');
    await page.evaluate(
      (y) => window.scrollTo(0, Math.max(0, y - window.innerHeight / 2)),
      unscrolledBox.y + point.y
    );
    const box = await page.locator('[data-testid="map"]').boundingBox();
    if (!box) throw new Error('map container has no bounding box');
    await page.mouse.click(box.x + point.x, box.y + point.y);

    // Scoped to the panel: the pin popup shows the title too, so an unscoped
    // assertion would pass without the preview existing at all.
    const preview = page.locator('.preview');
    await expect(page.getByTestId('preview-body')).toBeVisible();
    // Scoped to the panel: the pin popup names the route too, so an unscoped
    // match would pass on the popup alone and prove nothing about the preview.
    await expect(preview.getByRole('heading', { name: PINNED_TITLE })).toBeVisible();
    // Still on the map, which is the whole point.
    await expect(page).toHaveURL(/\/$|\/KaapSpoor\/$/);
  });

  test('selecting an approximate route draws its uncertainty circle, from inside its area', async ({ page }) => {
    await page.goto(`?area=${ATLANTIC}`);
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    expect(await renderedCount(page, 'uncertainty')).toBe(0); // layer present, drawing nothing

    await selectFromPanel(page, APPROX_TITLE);

    expect(await renderedCount(page, 'uncertainty')).toBeGreaterThan(0);
  });

  test('selecting an approximate route draws its uncertainty circle when its pin is clustered', async ({
    page
  }) => {
    // The case the circle's own unclustered source exists for. A broad filter
    // at the opening level leaves many routes on the map, clustered; the
    // selection frames at z11-12, below clusterMaxZoom, so the selected point
    // sits inside a cluster. A filter that left one pin could never cluster,
    // which is how a passing test once hid a circle that drew nothing.
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Location').selectOption('mapped');
    await expect.poll(() => renderedCount(page, 'pins-cluster'), { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await renderedCount(page, 'uncertainty')).toBe(0);

    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill(APPROX_TITLE);
    await page.getByRole('option', { name: APPROX_TITLE }).first().click();
    await expect(page.getByTestId('preview-body')).toBeVisible();
    // Still clustered where the camera landed: the point is inside a cluster.
    expect(await renderedCount(page, 'pins-cluster')).toBeGreaterThan(0);
    expect(await renderedCount(page, 'uncertainty')).toBeGreaterThan(0);
  });

  test('selecting a surveyed route draws no uncertainty circle', async ({ page }) => {
    await page.goto(`?area=${ATLANTIC}`);
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    await selectFromPanel(page, KASTEELSPOORT_TITLE);

    // Zero, not -1: the layer must still exist. A renamed or dropped layer has
    // to fail differently from one correctly drawing nothing.
    expect(await renderedCount(page, 'uncertainty')).toBe(0);
  });

  test('the lifted gate puts approximate routes on the map', async ({ page }) => {
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });
    // Every route's pin shows once the reader zooms past the washes, as the
    // whole map did before areas; the opening map itself has none.
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      el.__maplibreMap!.zoomTo(13, { duration: 0 });
    });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
            __maplibreMap?: import('maplibre-gl').Map;
          };
          const source = el.__maplibreMap!.getSource('routes') as import('maplibre-gl').GeoJSONSource;
          return (source.serialize().data as GeoJSON.FeatureCollection).features.length;
        }),
        // The routes source is filled after the style and index load: under a full parallel run that
        // takes longer than the default 5 s.
        { timeout: 15_000 }
      )
      .toBeGreaterThan(0);

    const bySource = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      const source = el.__maplibreMap!.getSource('routes') as import('maplibre-gl').GeoJSONSource;
      const data = source.serialize().data as GeoJSON.FeatureCollection;
      const counts: Record<string, number> = {};
      for (const f of data.features) {
        const s = String(f.properties?.coordsSource);
        counts[s] = (counts[s] ?? 0) + 1;
      }
      return { counts, total: data.features.length };
    });

    // Deliberately not a hard-coded total, which drifts with every re-crawl.
    // Before the gate came off this count was exactly zero, and the total was
    // the surveyed count alone.
    const approx = bySource.counts['area-approx'] ?? 0;
    expect(approx).toBeGreaterThan(0);
    expect(bySource.total).toBeGreaterThan(bySource.total - approx);

    // Every approximate route must carry a radius, or its circle cannot be sized.
    const missingRadius = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      const source = el.__maplibreMap!.getSource('routes') as import('maplibre-gl').GeoJSONSource;
      const data = source.serialize().data as GeoJSON.FeatureCollection;
      return data.features.filter(
        (f) => f.properties?.coordsSource === 'area-approx' && !f.properties?.coordsAccuracyM
      ).length;
    });
    expect(missingRadius).toBe(0);
  });
});

test.describe('camera ownership', () => {
  test('panning is not undone by the selection, which owns the camera only once', async ({
    page
  }) => {
    // Slow, not stuck: the map draws in software here, and every move of the pointer waits for a frame.
    // It takes 18 to 19 s on a desk and went past the usual 30 s on GitHub's machines.
    test.setTimeout(90_000);
    // The camera responds to a CHANGE of selection. It used to re-issue its move
    // on every run of the effect that paints hover/selection state -- and that
    // effect depends on hoveredId, which the pins layer's own mouseenter fires
    // constantly while the pointer crosses pins. So panning away from a selected
    // route yanked you back the moment the cursor passed a pin. Measured before
    // the fix: two flyTo calls from pointer movement alone, returning the centre
    // to the selection exactly.
    await page.goto(`?area=${ATLANTIC}`);
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    await page.getByTestId('route-link').filter({ hasText: KASTEELSPOORT_TITLE }).first().click();
    await expect(page.getByTestId('preview-body')).toBeVisible();

    const centre = () =>
      page.evaluate(async () => {
        const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
          __maplibreMap?: import('maplibre-gl').Map;
        };
        const map = el.__maplibreMap!;
        if (map.isMoving()) await new Promise<void>((r) => map.once('idle', () => r()));
        const c = map.getCenter();
        return { lng: +c.lng.toFixed(5), lat: +c.lat.toFixed(5) };
      });

    const settled = await centre();

    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(cx - i * 60, cy + i * 18);
    await page.mouse.up();

    const panned = await centre();
    expect(panned).not.toEqual(settled);

    // Sweep the pointer across pins, which is what panning does incidentally.
    for (let i = 0; i < 30; i++) await page.mouse.move(box.x + 200 + i * 12, cy - 40, { steps: 1 });
    await page.waitForTimeout(1500);

    // The view the user panned to is still theirs.
    expect(await centre()).toEqual(panned);
  });

  test('selecting still takes the camera to the route, and again for the next one', async ({
    page
  }) => {
    // The other half of the contract above. Suppressing the camera on every
    // re-run must not suppress it on a real change of selection -- that failure
    // would look like "selection does nothing" and no other test would catch it.
    await page.goto(`?area=${ATLANTIC}`);
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const centre = () =>
      page.evaluate(async () => {
        const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
          __maplibreMap?: import('maplibre-gl').Map;
        };
        const map = el.__maplibreMap!;
        if (map.isMoving()) await new Promise<void>((r) => map.once('idle', () => r()));
        const c = map.getCenter();
        return { lng: +c.lng.toFixed(5), lat: +c.lat.toFixed(5) };
      });

    const opening = await centre();

    await selectFromPanel(page, KASTEELSPOORT_TITLE);
    const first = await centre();
    expect(first).not.toEqual(opening);

    // A second, different route must move it again rather than staying put.
    await page.getByRole('button', { name: /close/i }).click();
    await selectFromPanel(page, APPROX_TITLE);
    const second = await centre();
    expect(second).not.toEqual(first);
  });

});

test.describe('a tapped pin', () => {
  test('states the grade without its trailing prose', async ({ page }) => {
    // The grade field is "<level><stars>: <prose>", and the prose runs to 132
    // characters on this route: the preview shows the level and stars, not the paragraph.
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 15_000
    });

    const point = await page.evaluate(async () => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      const map = el.__maplibreMap!;
      const routes = (await (await fetch('data/routes-index.json')).json()) as Array<{
        id: string;
        coords: { lon: number; lat: number } | null;
      }>;
      const t = routes.find((r) => r.id === 'table-mountain--atlantic-west--hairpin-route')!;
      map.jumpTo({ center: [t.coords!.lon, t.coords!.lat], zoom: 16 });
      await new Promise<void>((r) => map.once('idle', () => r()));
      const p = map.project([t.coords!.lon, t.coords!.lat]);
      // Pins show at the opening level once zoomed past the washes; the page
      // hears of the zoom after it ends, so wait for this pin to be drawn.
      for (let i = 0; i < 100; i++) {
        const pins = map.queryRenderedFeatures([p.x, p.y], { layers: ['pins'] });
        if (pins.some((f) => f.properties?.id === t.id)) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      return { x: p.x, y: p.y };
    });

    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    await page.mouse.click(box.x + point.x, box.y + point.y);

    // The panel's preview answers; no card repeats it over the map.
    const preview = page.getByLabel('Route preview');
    await expect(preview.getByRole('link', { name: 'Open full route' })).toBeVisible();
    await expect(preview.locator('ul.chips')).toContainText('Grade 5');
    await expect(preview.locator('ul.chips')).not.toContainText('bundu-bashing');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test.describe('named paths', () => {
  test('labels named paths once you are close in', async ({ page }) => {
    await page.goto('.');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 30_000
    });

    // Deliberately no assertion at the opening view: label placement there
    // turns on viewport luck and route cluster badges win the collision, so
    // such a test would pass or fail on pane size rather than correctness.
    await page.evaluate(async () => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & {
        __maplibreMap?: import('maplibre-gl').Map;
      };
      const map = el.__maplibreMap!;
      // Table Mountain's upper contour path network, well inside the region.
      map.jumpTo({ center: [18.4028, -33.9575], zoom: 14 });
      await new Promise<void>((resolve) => map.once('idle', () => resolve()));
    });

    expect(await renderedCount(page, 'paths-named')).toBeGreaterThan(0);
  });
});

test.describe('route lines', () => {
  /** The first route in the committed build that has a line, or null. */
  async function withLine(page: Page): Promise<{ id: string; title: string } | null> {
    // Reads the committed data rather than hard-coding a title: which routes
    // have lines depends on the OSM extract, and pinning one here would make
    // this spec fail on a re-extract for a reason that is not a regression.
    return page.evaluate(async () => {
      const routes = (await (await fetch('data/routes-index.json')).json()) as Array<{
        id: string; title: string; hasLine: boolean;
      }>;
      // The panel is selected by substring, and several titles contain another
      // route's title whole — "Llandudno Buttress (Llandudno Ravine Right
      // Hand )" contains "Llandudno Ravine". Pick one that cannot be confused.
      const unique = (t: string) => routes.filter((r) => r.title.includes(t)).length === 1;
      const hit = routes.find((r) => r.hasLine && unique(r.title));
      return hit ? { id: hit.id, title: hit.title } : null;
    });
  }

  async function ready(page: Page): Promise<void> {
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
      timeout: 30_000
    });
  }

  test('selecting a route with a line draws it', { tag: '@core' }, async ({ page }) => {
    await ready(page);
    const target = await withLine(page);
    test.skip(!target, 'no route in this build has a line yet');

    await openArea(page, areaOf(target!.id));
    await selectFromPanel(page, target!.title);
    await expect
      .poll(() => renderedCount(page, 'route-line'), { timeout: 15_000 })
      .toBeGreaterThan(0);
  });

  test('deselecting clears the line', async ({ page }) => {
    await ready(page);
    const target = await withLine(page);
    test.skip(!target, 'no route in this build has a line yet');

    await openArea(page, areaOf(target!.id));
    await selectFromPanel(page, target!.title);
    await expect
      .poll(() => renderedCount(page, 'route-line'), { timeout: 15_000 })
      .toBeGreaterThan(0);

    await page.getByRole('button', { name: /close preview/i }).click();
    await expect.poll(() => renderedCount(page, 'route-line'), { timeout: 15_000 }).toBe(0);
  });

  test('a route with no line draws none, and still previews', async ({ page }) => {
    await ready(page);
    const hit = await page.evaluate(async () => {
      const routes = (await (await fetch('data/routes-index.json')).json()) as Array<{
        id: string; title: string; hasLine: boolean; coords: unknown;
      }>;
      const unique = (t: string) => routes.filter((r) => r.title.includes(t)).length === 1;
      return routes.find((r) => !r.hasLine && r.coords && unique(r.title)) ?? null;
    });
    await openArea(page, areaOf(hit!.id));
    await selectFromPanel(page, hit!.title);
    expect(await renderedCount(page, 'route-line')).toBe(0);
    await expect(page.getByTestId('preview-body')).toBeVisible();
  });

  test('an entry with alternatives draws them all, and lifts the plan chosen', async ({
    page
  }) => {
    // "Alternatives" now means several drawn segments sharing the same role
    // (e.g. two ways to approach) on the same route — the plan picker's
    // <select>, not the retired hover-list. Grouping by (routeId, role) is
    // the segment-schema equivalent of the old per-routeId variant count.
    await ready(page);
    const target = await page.evaluate(async () => {
      const lines = (await (await fetch('data/route-lines.geojson')).json()) as {
        features: { properties: { routeId: string; segmentId: string; role: string } }[];
      };
      const counts = new Map<string, number>();
      for (const f of lines.features) {
        const key = `${f.properties.routeId}\u0000${f.properties.role}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const hit = [...counts].find(([, n]) => n > 1);
      return hit ? hit[0].split('\u0000')[0] : null;
    });
    test.skip(!target, 'no entry in this build has alternatives drawn yet');

    await page.goto(`route/${target}`);
    await expect(page.getByTestId('locator-map')).toBeVisible();

    const activeCount = async () =>
      page.evaluate(async () => {
        const el = document.querySelector('[data-testid="locator-map"]') as HTMLElement & {
          __maplibreMap?: import('maplibre-gl').Map;
        };
        const map = el.__maplibreMap;
        if (!map) return 0;
        if (!map.loaded() || map.isMoving()) {
          await new Promise<void>((resolve) => map.once('idle', () => resolve()));
        }
        return map.queryRenderedFeatures(undefined, { layers: ['route-line-active'] }).length;
      });

    // The default plan is already chosen and lit — nothing to hover first.
    await expect.poll(activeCount, { timeout: 15_000 }).toBeGreaterThan(0);

    // Picking the other option for the role with alternatives re-lights the
    // active layer with the newly chosen segment.
    const select = page.locator('.plan select').first();
    const options = await select.locator('option').all();
    expect(options.length).toBeGreaterThan(1);
    const other = await options[1].getAttribute('value');
    await select.selectOption(other!);
    await expect.poll(activeCount, { timeout: 15_000 }).toBeGreaterThan(0);
  });

  test('the whole-name path highlight is gone', async ({ page }) => {
    // renderedCount returns -1 for a layer the style does not have, which is
    // exactly the assertion here: removed, not merely empty.
    await ready(page);
    expect(await renderedCount(page, 'paths-referenced')).toBe(-1);
    expect(await renderedCount(page, 'paths-referenced-label')).toBe(-1);
  });

  test('a route page with a line shows it on the locator map', async ({ page }) => {
    await ready(page);
    const target = await withLine(page);
    test.skip(!target, 'no route in this build has a line yet');

    await page.goto(`route/${target!.id}`);
    await expect(page.getByTestId('locator-map')).toBeVisible();
    // The locator map is a different container from the main map, so it needs
    // its own instance lookup rather than renderedCount's [data-testid="map"].
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const el = document.querySelector('[data-testid="locator-map"]') as HTMLElement & {
              __maplibreMap?: import('maplibre-gl').Map;
            };
            const map = el.__maplibreMap;
            if (!map) return 0;
            if (!map.loaded() || map.isMoving()) {
              await new Promise<void>((resolve) => map.once('idle', () => resolve()));
            }
            return map.queryRenderedFeatures(undefined, { layers: ['route-line'] }).length;
          }),
        { timeout: 20_000 }
      )
      .toBeGreaterThan(0);
  });

  test('a route page with heights shows its profile, and scrubbing moves the map marker', { tag: '@core' }, async ({
    page
  }) => {
    // Relative fetch() below needs a document to resolve against — the other
    // tests in this file get that for free from ready(page)/selectFromPanel;
    // this one queries the index before ever navigating, so it must do the
    // same explicitly.
    await ready(page);
    const target = await page.evaluate(async () => {
      const routes = (await (await fetch('data/routes-index.json')).json()) as Array<{
        id: string; hasLine: boolean;
      }>;
      const lines = (await (await fetch('data/route-lines.geojson')).json()) as {
        features: { properties: { routeId: string }; geometry: { coordinates: number[][] } }[];
      };
      const withHeights = lines.features.find((f) => f.geometry.coordinates[0]?.length === 3);
      const id = withHeights?.properties.routeId;
      return routes.find((r) => r.id === id && r.hasLine)?.id ?? null;
    });
    test.skip(!target, 'no drawn line in this build carries heights yet');

    await page.goto(`route/${target}`);
    const chart = page.locator('[data-testid="profile-line"]');
    await expect(chart).toBeVisible();

    const drawn = async () =>
      page.evaluate(async () => {
        const el = document.querySelector('[data-testid="locator-map"]') as HTMLElement & {
          __maplibreMap?: import('maplibre-gl').Map;
        };
        const map = el.__maplibreMap;
        if (!map) return 0;
        if (!map.loaded() || map.isMoving()) {
          await new Promise<void>((resolve) => map.once('idle', () => resolve()));
        }
        return map.queryRenderedFeatures(undefined, { layers: ['scrub'] }).length;
      });

    // The locator map has loaded its line and made the scrub layer: until then nothing could be drawn,
    // so a zero before it would prove nothing.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const el = document.querySelector('[data-testid="locator-map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
            return !!el?.__maplibreMap?.getLayer('scrub');
          }),
        { timeout: 30_000 }
      )
      .toBe(true);
    expect(await drawn()).toBe(0);
    // force: true — the path is a thin stroked line with no fill, so
    // Playwright's actionability check ("element receives pointer events at
    // this point") fails at the exact centre pixel most of the time even
    // though the element is genuinely visible and interactive. The pointer
    // handler lives on the parent <svg>, which does receive the hover
    // wherever inside its box the mouse lands, so this still exercises the
    // real listener rather than skipping the interaction.
    await chart.hover({ force: true });
    await expect.poll(drawn, { timeout: 10_000 }).toBeGreaterThan(0);
  });
});
