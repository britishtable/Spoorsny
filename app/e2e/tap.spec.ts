import { expect, test, type Page } from '@playwright/test';

/**
 * One tap, one answer (tap-pick.ts): the one thing under the finger opens, several open "What's
 * here?", and open ground opens nothing. On a phone, in Cape Town, at the zoom bands' own zooms.
 */

type MapEl = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };

test.use({ viewport: { width: 390, height: 844 } });
// Each test opens the map and moves it, waiting up to 30 s each time for its tiles: more than the
// default 30 s for the whole test when the machine is busy, as the multi-day specs allow.
test.describe.configure({ timeout: 90_000 });

// Kirstenbosch's lawns, below the Yellowwood Trail.
const KIRSTENBOSCH = [18.4305, -33.9875] as const;
// The Back Table, above Kirstenbosch: open ground inside the national park, away from its paths.
const BACK_TABLE = [18.405, -33.975] as const;
// Open ground inside the national park with nothing tappable within 28 px, checked on 2026-12-23 over
// three settles of the map: at z13 on a phone opened over the Back Table, and at z15 on a phone and on
// a desktop. Fixed points, not searched for: a spot found under a time limit could sit beside a peak
// whose name was placed a moment after the search (Blinkwater Peak opened instead of nothing).
const MID_GROUND = [18.3975, -33.9875] as const;
const CLOSE_GROUND = [18.405, -33.9725] as const;

/** Opens Cape Town at [lon, lat], zoom z. */
async function openAt(page: Page, at: readonly [number, number], z: number) {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
  await page.goto('', { waitUntil: 'networkidle' });
  await moveTo(page, at, z);
}

/** Moves the map to [lon, lat], zoom z, and waits until its tiles are drawn and it is still. */
async function moveTo(page: Page, [lon, lat]: readonly [number, number], z: number) {
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ lon, lat, z }) => {
            const map = (document.querySelector('[data-testid="map"]') as MapEl)?.__maplibreMap;
            if (!map || !map.isStyleLoaded()) return false;
            const c = map.getCenter();
            if (Math.abs(c.lng - lon) > 1e-6 || Math.abs(c.lat - lat) > 1e-6 || map.getZoom() !== z) {
              map.jumpTo({ center: [lon, lat], zoom: z });
              return false;
            }
            return !map.isMoving() && map.areTilesLoaded() && map.loaded();
          },
          { lon, lat, z }
        ),
      { timeout: 30_000 }
    )
    .toBe(true);
}

/** Until the map has nothing left to load, move or place. */
async function idle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const map = (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!;
        if (map.loaded() && !map.isMoving()) return done();
        map.once('idle', () => done());
        // A map with nothing left to draw fires no 'idle' again.
        setTimeout(done, 3000);
      })
  );
}

type Spot = { x: number; y: number; name: string };
type Kind = 'landmark' | 'label' | 'bare-place';

// Everything a tap can reach, by layer. Fills are left out: they are the ground itself.
const TAPPABLE = /^(paths|waterways|cliffs|parks-label|parks-outline|own-places-label|own-places-outline|area-trails|landmark|explore|peaks|pois|pins|trip|hike|my-tracks|own-hikes|own-chosen|own-routes|waypoints)/;

/**
 * A page point for a tap, read off the drawn map:
 * - 'landmark': a point on a named base-map landmark's name or icon inside Kirstenbosch with nothing
 *   else under the finger (no line within 8 px, no other landmark, name or pin at the point);
 * - 'label': a point on a place's name (`name`) with nothing but that name under the finger;
 * - 'bare-place': ground inside `name` with nothing under the finger, no pin in reach and no area
 *   wash over it (the out band's place fill).
 */
async function spot(page: Page, kind: Kind, name: string): Promise<Spot | null> {
  return page.evaluate(
    ({ kind, name, tappable }) => {
      const el = document.querySelector('[data-testid="map"]') as MapEl;
      const map = el.__maplibreMap!;
      const r = el.getBoundingClientRect();
      const tap = new RegExp(tappable);
      const has = (ids: string[]) => ids.filter((id) => map.getLayer(id));
      const box = (x: number, y: number, d: number): [[number, number], [number, number]] => [[x - d, y - d], [x + d, y + d]];
      const ok = (x: number, y: number) => x > 40 && y > 120 && x < r.width - 40 && y < r.height - 60;
      const out = (x: number, y: number, n: string) => ({ x: r.left + x, y: r.top + y, name: n });
      // What is drawn at a point, asked at it and at each pixel round it: MapLibre's click is at whole
      // pixels, and a small icon's edge is a pixel wide. Every one of them must pass `each`.
      const everyNear = (x: number, y: number, each: (fs: ReturnType<typeof map.queryRenderedFeatures>) => boolean) =>
        [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].every(([dx, dy]) => each(map.queryRenderedFeatures([x + dx, y + dy])));
      const fills = (x: number, y: number) => map.queryRenderedFeatures([x, y], { layers: has(['parks-fill', 'own-places-fill']) });
      const LINES = has(['paths', 'paths-bike-only', 'waterways', 'cliffs', 'cliffs-teeth']);

      if (kind === 'landmark') {
        // Its name or its icon: any point of either where nothing else is under the finger.
        const layers = map.getStyle().layers.map((l) => l.id).filter((id) => /^(pois-|peaks-|landmark-)/.test(id));
        for (const f of map.queryRenderedFeatures(undefined, { layers })) {
          const n = String(f.properties?.name ?? '');
          if (!n || f.geometry.type !== 'Point') continue;
          const p = map.project(f.geometry.coordinates as [number, number]);
          if (!fills(p.x, p.y).some((g) => /Kirstenbosch/.test(String(g.properties?.name)))) continue;
          for (let dy = -9; dy <= 9; dy += 3) for (let dx = -45; dx <= 45; dx += 3) {
            const [x, y] = [Math.round(p.x + dx), Math.round(p.y + dy)];
            if (!ok(x, y)) continue;
            const mine = (fs: ReturnType<typeof map.queryRenderedFeatures>) => {
              const at = fs.filter((g) => tap.test(g.layer.id));
              return at.length > 0 && at.every((g) => String(g.properties?.name ?? '') === n);
            };
            if (!everyNear(x, y, mine)) continue;
            // Clear of every place's name: names are placed afresh as the map settles, and one under the
            // finger at the tap would be a second thing there.
            if (map.queryRenderedFeatures(box(x, y, 24), { layers: has(['parks-label', 'own-places-label']) }).length) continue;
            // A path within the tap's 8 px is under the finger too, and would make it a list.
            if (LINES.length && map.queryRenderedFeatures(box(x, y, 8), { layers: LINES }).length) continue;
            return out(x, y, n);
          }
        }
        return null;
      }

      if (kind === 'label') {
        const re = new RegExp(name, 'i');
        for (const f of map.queryRenderedFeatures(undefined, { layers: has(['parks-label']) })) {
          if (!re.test(String(f.properties?.name))) continue;
          const p = map.project((f.geometry as GeoJSON.Point).coordinates as [number, number]);
          for (let dy = -4; dy <= 4; dy += 4) for (let dx = -40; dx <= 40; dx += 4) {
            const [x, y] = [Math.round(p.x + dx), Math.round(p.y + dy)];
            const named = (fs: ReturnType<typeof map.queryRenderedFeatures>) => {
              const at = fs.filter((g) => tap.test(g.layer.id));
              return at.length > 0 && at.every((g) => g.layer.id === 'parks-label' && re.test(String(g.properties?.name)));
            };
            if (ok(x, y) && everyNear(x, y, named)) {
              return out(x, y, String(f.properties?.name));
            }
          }
        }
        return null;
      }

      // Bare ground: inside `name`, with nothing of its own under the finger.
      const re = new RegExp(name, 'i');
      for (let y = 140; y < r.height - 80; y += 9) {
        for (let x = 50; x < r.width - 50; x += 9) {
          const inside = fills(x, y);
          if (!inside.some((f) => re.test(String(f.properties?.name)))) continue;
          if (kind === 'bare-place') {
            // Nothing under the finger, no pin in reach and no wash over it: only the place's fill.
            if (map.queryRenderedFeatures([x, y]).some((f) => tap.test(f.layer.id))) continue;
            // Nor a line or outline within the tap's 8 px, which would answer for themselves.
            if (map.queryRenderedFeatures(box(x, y, 9), { layers: [...LINES, ...has(['parks-outline', 'own-places-outline'])] }).length) continue;
            if (map.queryRenderedFeatures(box(x, y, 24), { layers: has(['pins', 'pins-cluster']) }).length) continue;
            if (map.queryRenderedFeatures(box(x, y, 4), { layers: has(['area-fill']) }).length) continue;
          }
          // The smallest place there is the one a tap on its ground means.
          const smallest = inside.reduce((p, q) => (Number(q.properties?.ha ?? Infinity) < Number(p.properties?.ha ?? Infinity) ? q : p));
          return out(x, y, String(smallest.properties?.name));
        }
      }
      return null;
    },
    { kind, name, tappable: TAPPABLE.source }
  );
}

/**
 * The page point of a fixed patch of open ground, once the map is idle. It fails, rather than searches,
 * if the ground is not inside the national park alone or anything tappable is within 28 px.
 */
async function groundAt(page: Page, [lon, lat]: readonly [number, number]): Promise<{ x: number; y: number }> {
  await idle(page);
  const got = await page.evaluate(
    ({ lon, lat, tappable }) => {
      const el = document.querySelector('[data-testid="map"]') as MapEl;
      const map = el.__maplibreMap!;
      const r = el.getBoundingClientRect();
      const p = map.project([lon, lat]);
      const fills = map
        .queryRenderedFeatures([p.x, p.y], { layers: ['parks-fill', 'own-places-fill'].filter((l) => map.getLayer(l)) })
        .map((f) => String(f.properties?.name));
      const near = map
        .queryRenderedFeatures([[p.x - 28, p.y - 28], [p.x + 28, p.y + 28]])
        .filter((f) => new RegExp(tappable).test(f.layer.id))
        .map((f) => f.layer.id);
      const top = document.elementFromPoint(r.left + p.x, r.top + p.y);
      const onMap = !!top?.closest('[data-testid="map"]');
      return { x: r.left + p.x, y: r.top + p.y, fills, near, onMap, cover: onMap ? '' : `${top?.tagName}.${top?.className} at y=${Math.round(r.top + p.y)}` };
    },
    { lon, lat, tappable: TAPPABLE.source }
  );
  expect(got.fills, 'the fixed ground is inside the national park alone').toEqual(['Table Mountain National Park']);
  expect(got.near, 'nothing tappable within 28 px of the fixed ground').toEqual([]);
  expect(got.cover, 'nothing on the page covers the fixed ground').toBe('');
  return { x: got.x, y: got.y };
}

// Points on Skeleton Gorge's line inside Kirstenbosch with a named path within 8 px, no other route
// under the finger and nothing else tappable at the point: at z12.5 and at z15 on a phone opened over
// KIRSTENBOSCH, each checked on 2026-12-23 over three settles of the map. Fixed points, not searched
// for: a spot found on one look could sit under a name placed the next.
const SKELETON = 'table-mountain--newlands-east--skeleton-gorge';
const MID_CROSSING = [18.42552, -33.98393] as const;
const CLOSE_CROSSING = [18.4288, -33.99066] as const;

/**
 * The page point of a fixed spot on route `routeId`'s line, once the map is idle. It fails, rather
 * than searches, unless that route alone of the trail lines is under the finger and the pixels round
 * it, nothing else tappable but lines is at the point, a named path is within 8 px, and the spot is
 * inside Kirstenbosch.
 */
async function crossingAt(page: Page, [lon, lat]: readonly [number, number], routeId: string): Promise<Spot> {
  await idle(page);
  const got = await page.evaluate(
    ({ lon, lat, routeId, tappable }) => {
      const el = document.querySelector('[data-testid="map"]') as MapEl;
      const map = el.__maplibreMap!;
      const r = el.getBoundingClientRect();
      const has = (ids: string[]) => ids.filter((id) => map.getLayer(id));
      const LINES = has(['paths', 'paths-bike-only', 'waterways', 'cliffs', 'cliffs-teeth']);
      const TRAILS = has(['area-trails', 'area-trails-approx', 'area-trails-faint', 'area-trails-faint-approx']);
      const p = map.project([lon, lat]);
      const [x, y] = [Math.round(p.x), Math.round(p.y)];
      const routes = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) =>
        [...new Set(map.queryRenderedFeatures([x + dx, y + dy], { layers: TRAILS }).map((h) => String(h.properties?.routeId)))].sort().join(' '));
      const at = map.queryRenderedFeatures([x, y])
        .filter((h) => new RegExp(tappable).test(h.layer.id) && !TRAILS.includes(h.layer.id) && !LINES.includes(h.layer.id))
        .map((h) => h.layer.id);
      const named = map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: has(['paths']) }).some((h) => h.properties?.name);
      const inside = map.queryRenderedFeatures([x, y], { layers: has(['parks-fill', 'own-places-fill']) })
        .some((h) => /Kirstenbosch/.test(String(h.properties?.name)));
      const inView = x > 40 && y > 120 && x < r.width - 40 && y < r.height - 60;
      return { x: r.left + x, y: r.top + y, routes, at, named, inside, inView };
    },
    { lon, lat, routeId, tappable: TAPPABLE.source }
  );
  expect(got.inView, 'the fixed spot is in view').toBe(true);
  expect(got.routes, `only ${routeId} under the finger and the pixels round it`).toEqual(Array(5).fill(routeId));
  expect(got.at, 'nothing else tappable at the fixed spot').toEqual([]);
  expect(got.named, 'a named path within 8 px of the fixed spot').toBe(true);
  expect(got.inside, 'the fixed spot is inside Kirstenbosch').toBe(true);
  return { x: got.x, y: got.y, name: routeId };
}

/** spot(), asked again once the map is idle until it finds one: labels are still being placed. */
async function spotWhenIdle(page: Page, what: string, kind: Kind, name = ''): Promise<Spot> {
  let found: Spot | null = null;
  await expect
    .poll(
      async () => {
        await idle(page);
        found = await spot(page, kind, name);
        return found;
      },
      { message: what, timeout: 15_000 }
    )
    .not.toBeNull();
  return found!;
}



const list = (page: Page) => page.getByRole('region', { name: "What's here?" });
const rows = (page: Page) => page.getByTestId('whats-here-row');

test('close in (z15), a landmark in Kirstenbosch opens its own card', async ({ page }) => {
  // The garden is laced with paths: a few views of it, until one has a landmark clear of them.
  let at: Spot | null = null;
  await openAt(page, KIRSTENBOSCH, 15);
  for (const centre of [KIRSTENBOSCH, [18.427, -33.984], [18.434, -33.99], [18.4255, -33.9895]] as const) {
    await moveTo(page, centre, 15);
    await idle(page);
    at = await spot(page, 'landmark', '');
    if (at) break;
  }
  expect(at, 'a named landmark in Kirstenbosch with nothing else under the finger').not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect(page.getByRole('dialog', { name: at!.name })).toBeVisible();
  await expect(list(page)).toHaveCount(0);
});

test("Kirstenbosch's name, at the first zoom it is drawn (z11), opens the garden's card", async ({ page }) => {
  // Below z11 the garden's name is not drawn at all, and its ground is under the Table Mountain wash.
  await openAt(page, KIRSTENBOSCH, 11);
  const at = await spotWhenIdle(page, "Kirstenbosch's name on the map", 'label', 'Kirstenbosch');
  await page.mouse.click(at.x, at.y);
  // The garden's card is named as its write-up names it ('Kirstenbosch National Botanical Garden').
  const card = page.getByRole('dialog', { name: /Kirstenbosch/ });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Botanical garden');
});

test("out (z10), a park's ground with no wash over it opens the park", async ({ page }) => {
  await openAt(page, KIRSTENBOSCH, 10);
  const at = await spotWhenIdle(page, "the national park's ground, clear of every wash and pin", 'bare-place', 'Table Mountain National Park');
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole('dialog', { name: at.name })).toBeVisible();
});

test("mid (z12.5), Skeleton Gorge's line on a named path in Kirstenbosch opens the route, no list", async ({ page }) => {
  // Out and mid, a route's line under the finger is what was aimed at, and the path it is drawn on
  // is only near (R20): one answer, the trail line's own (the route selected, and its leg's card
  // where the network has a leg there).
  await openAt(page, KIRSTENBOSCH, 12.5);
  const at = await crossingAt(page, MID_CROSSING, SKELETON);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole('region', { name: 'Route preview' }).getByRole('heading', { name: 'Skeleton Gorge' })).toBeVisible();
  await expect(list(page)).toHaveCount(0);
});

test("close (z15), Skeleton Gorge across a named path in Kirstenbosch asks What's here?, the path first", async ({ page }) => {
  // Close in, where paths are emphasised, a route's line on a path is two lines under the finger.
  // The brief's pick was 'Garden · Kirstenbosch'. On the real map it is never among the five rows
  // here: a place's outline is only near the finger, and ranks after every path and stream in reach.
  // The row picked is the first path's: the same pick, card and way back.
  await openAt(page, KIRSTENBOSCH, 15);
  const at = await crossingAt(page, CLOSE_CROSSING, SKELETON);
  await page.mouse.click(at.x, at.y);
  await expect(list(page)).toBeVisible();
  await expect(rows(page).first()).toHaveText(/^Path · /);
  await expect(rows(page).filter({ hasText: /^Route · Skeleton Gorge/ })).toHaveCount(1);
  const pathRow = rows(page).filter({ hasText: /^Path · / }).first();
  // 'Path · Smuts Track · Footpath': the card is the path's, by its name or, unnamed, its kind.
  const [, pathName] = /^Path · ([^·]+)/.exec((await pathRow.textContent()) ?? '')!;

  await pathRow.click();
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  await expect(card).toContainText(pathName.trim());
  await expect(list(page)).toHaveCount(0);

  // Back from the path is the list again, as it was.
  await card.getByRole('button', { name: /^Back/ }).click();
  await expect(card).toHaveCount(0);
  await expect(list(page)).toBeVisible();
  await expect(rows(page).first()).toHaveText(/^Path · /);

  // A new tap, on open ground (up on the Back Table, close in, where there is some), puts the list away.
  // Centred on the ground itself: with the list open the map pads its camera, so a point off centre can
  // end up under the controls.
  await moveTo(page, CLOSE_GROUND, 15);
  await expect(list(page)).toBeVisible();
  const ground = await groundAt(page, CLOSE_GROUND);
  await page.mouse.click(ground.x, ground.y);
  await expect(list(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('mid (z13), open ground inside the national park opens nothing', async ({ page }) => {
  await openAt(page, BACK_TABLE, 13);
  const at = await groundAt(page, MID_GROUND);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(list(page)).toHaveCount(0);
});

// What each zoom band looks like over Kirstenbosch, on a phone's sharp screen: attached to the report
// to be looked at, with no pixel baseline. TAP_SHOTS_DIR also writes a copy of each there.
test.describe('the zoom bands, to look at', () => {
  test.use({ deviceScaleFactor: 2 });

  // Each band with layers that must be drawn there. zoomBand itself is tap-pick.test.ts's: the app's
  // modules do not load in Playwright's Node.
  for (const [z, band, drawn] of [
    [10, 'out', ['parks-outline', 'area-fill']],
    [12.5, 'mid', ['area-trails', 'pins']],
    [15, 'close', ['paths', 'parks-outline']]
  ] as const) {
    test(`Kirstenbosch at z${z} (${band})`, async ({ page }, testInfo) => {
      await openAt(page, KIRSTENBOSCH, z);
      await idle(page);
      await expect(page.locator('[data-testid="map"] canvas').first()).toBeVisible();
      for (const layer of drawn) {
        const count = () =>
          page.evaluate((layer) => {
            const map = (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!;
            // Pins cluster further out: a cluster counts as pins.
            const ids = [layer, `${layer}-cluster`, `${layer}-approx`].filter((id) => map.getLayer(id));
            return map.queryRenderedFeatures({ layers: ids }).length;
          }, layer);
        await expect.poll(count, { message: `${layer} drawn` }).toBeGreaterThan(0);
      }
      await idle(page);
      const file = `band-z${String(z).replace('.', '_')}.png`;
      const shot = await page.screenshot({ path: testInfo.outputPath(file) });
      await testInfo.attach(file, { body: shot, contentType: 'image/png' });
      const dir = process.env.TAP_SHOTS_DIR;
      if (dir) await page.screenshot({ path: `${dir}/${file}` });
    });
  }
});
