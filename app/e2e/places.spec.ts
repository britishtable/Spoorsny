import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * Parks, forests, gardens and reserves: a tap on a place's name or outline opens its card. The name
 * under the finger answers first, then a path within the tap, then the outline; open ground inside
 * the national park opens nothing.
 */

type MapEl = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };

// Kirstenbosch's lawns, below the Yellowwood Trail.
const KIRSTENBOSCH = [18.4305, -33.9875] as const;

/** Opens Cape Town at [lon, lat], zoom z, and waits until its tiles are drawn. */
async function openAt(page: Page, [lon, lat]: readonly [number, number], z: number) {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
  await page.goto('', { waitUntil: 'networkidle' });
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

// Layers a tap can answer to: a spot found for one kind of tap must be clear of the others.
const TAPPABLE = /^(paths|waterways|cliffs|parks-label|parks-outline|own-places-label|own-places-outline|area-trails|route-line|landmark|explore|peaks|pois|pin|trip|hike|my-tracks|waypoints)/;

/**
 * A page point for a tap: `kind` 'path' finds a stretch of a path named like `name` inside the
 * place named `inside`, with nothing else tappable near it; 'label' finds a point on a place's name,
 * its anchor first (inside the text's own box), where nothing that answers before a name (a line, a
 * pin, a landmark) is under or beside the finger; paths may be, as the name answers first; 'path-by-place' finds a plain
 * path (no route drawn on it) inside a place and within the tap's 8 px of that place's outline, with
 * no place's name under the point itself (a name there answers first), so the outline could answer too.
 */
type Spot = { x: number; y: number; name: string; osmId: string };

/** Until the map has nothing left to load, move or place. */
async function idle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const map = (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!;
        if (map.loaded() && !map.isMoving()) done();
        else map.once('idle', () => done());
      })
  );
}

// The Back Table, and open ground on it inside the national park with nothing tappable within 28 px,
// checked on 2026-12-23 over three settles of the map at z15 on a desktop and a phone. A fixed point,
// not searched for: a spot found under a time limit could sit beside a name placed a moment later.
const BACK_TABLE = [18.405, -33.975] as const;
const CLOSE_GROUND = [18.405, -33.9725] as const;

/**
 * The page point of a fixed patch of open ground, once the map is idle. It fails, rather than searches,
 * if the ground is not inside the national park alone, anything tappable is within 28 px, or something
 * on the page (a card) covers it.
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
      const onMap = !!document.elementFromPoint(r.left + p.x, r.top + p.y)?.closest('[data-testid="map"]');
      return { x: r.left + p.x, y: r.top + p.y, fills, near, onMap };
    },
    { lon, lat, tappable: TAPPABLE.source }
  );
  expect(got.fills, 'the fixed ground is inside the national park alone').toEqual(['Table Mountain National Park']);
  expect(got.near, 'nothing tappable within 28 px of the fixed ground').toEqual([]);
  expect(got.onMap, 'nothing on the page covers the fixed ground').toBe(true);
  return { x: got.x, y: got.y };
}

/**
 * spot(), once the map is idle, asked again until it finds one: labels are still being placed (and
 * re-placed when the route lines' filters change) after the map first says it has loaded.
 */
async function spotWhenIdle(page: Page, what: string, ...args: Parameters<typeof spot> extends [Page, ...infer R] ? R : never): Promise<Spot> {
  let found: Spot | null = null;
  await expect
    .poll(
      async () => {
        await idle(page);
        found = await spot(page, ...args);
        return found;
      },
      { message: what, timeout: 15_000 }
    )
    .not.toBeNull();
  return found!;
}

async function spot(page: Page, kind: 'path' | 'path-by-place' | 'label', name: string, inside = '') {
  return page.evaluate(
    ({ kind, name, inside, tappable }) => {
      const el = document.querySelector('[data-testid="map"]') as MapEl;
      const map = el.__maplibreMap!;
      const re = new RegExp(name, 'i');
      const within = new RegExp(inside, 'i');
      const r = el.getBoundingClientRect();
      const tap = new RegExp(tappable);
      const tappableNear = (x: number, y: number, d: number, except: RegExp | null) =>
        map.queryRenderedFeatures([[x - d, y - d], [x + d, y + d]])
          .filter((f) => tap.test(f.layer.id) && !(except && except.test(f.layer.id))).length > 0;
      const inPlace = (x: number, y: number) =>
        map.queryRenderedFeatures([x, y], { layers: ['parks-fill', 'own-places-fill'].filter((id) => map.getLayer(id)) })
          .some((f) => within.test(String(f.properties?.name)));
      const ok = (x: number, y: number) => x > 40 && y > 120 && x < r.width - 40 && y < r.height - 60;
      if (kind === 'label') {
        // The name's anchor, else a point on its letters near it: a name answers before a path, so
        // only what answers before a name (a line, a pin, a landmark within 10 px) must be clear.
        for (const f of map.queryRenderedFeatures(undefined, { layers: ['parks-label'] })) {
          if (!re.test(String(f.properties?.name))) continue;
          const p = map.project((f.geometry as GeoJSON.Point).coordinates as [number, number]);
          const offsets: [number, number][] = [[0, 0]];
          for (let dy = -6; dy <= 6; dy += 3) for (let dx = -40; dx <= 40; dx += 4) offsets.push([dx, dy]);
          for (const [dx, dy] of offsets) {
            const [x, y] = [p.x + dx, p.y + dy];
            const onName = map.queryRenderedFeatures([x, y], { layers: ['parks-label'] }).some((g) => re.test(String(g.properties?.name)));
            if (ok(x, y) && onName && !tappableNear(x, y, 10, /^(parks|own-places|paths|waterways|cliffs)/)) {
              return { x: r.left + x, y: r.top + y, name: String(f.properties?.name), osmId: String(f.properties?.osm_id) };
            }
          }
        }
        return null;
      }
      if (kind === 'path') {
        for (const f of map.queryRenderedFeatures(undefined, { layers: ['paths'] })) {
          if (!re.test(String(f.properties?.name))) continue;
          const g = f.geometry as GeoJSON.LineString | GeoJSON.MultiLineString;
          const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
          for (const line of lines) {
            for (let i = 1; i < line.length; i++) {
              const a = map.project(line[i - 1] as [number, number]);
              const b = map.project(line[i] as [number, number]);
              const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
              // The path's own layers (its line, its name, the guide route drawn on it) may be under the finger;
              // nothing else tappable may be.
              if (ok(x, y) && inPlace(x, y) && !tappableNear(x, y, 12, /^(paths|area-trails|route-line)/)) return { x: r.left + x, y: r.top + y, name: String(f.properties?.name), osmId: '' };
            }
          }
        }
        return null;
      }
      if (kind === 'path-by-place') {
        const outlineIds = ['parks-outline', 'own-places-outline'].filter((id) => map.getLayer(id));
        const labelIds = ['parks-label', 'own-places-label'].filter((id) => map.getLayer(id));
        for (const f of map.queryRenderedFeatures(undefined, { layers: ['paths'] })) {
          const g = f.geometry as GeoJSON.LineString | GeoJSON.MultiLineString;
          const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
          for (const line of lines) {
            for (let i = 1; i < line.length; i++) {
              const a = map.project(line[i - 1] as [number, number]);
              const b = map.project(line[i] as [number, number]);
              for (const t of [0.25, 0.5, 0.75]) {
                const [x, y] = [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
                if (!ok(x, y) || !inPlace(x, y)) continue;
                if (!map.queryRenderedFeatures([[x - 2, y - 2], [x + 2, y + 2]], { layers: ['paths'] }).length) continue;
                const places = map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: outlineIds });
                if (!places.length || tappableNear(x, y, 12, /^(paths|parks-|own-places-)/)) continue;
                if (map.queryRenderedFeatures([x, y], { layers: labelIds }).length) continue;
                return { x: r.left + x, y: r.top + y, name: String(places[0].properties?.name), osmId: '' };
              }
            }
          }
        }
        return null;
      }
      return null;
    },
    { kind, name, inside, tappable: TAPPABLE.source }
  );
}

test('a path inside a garden answers for itself, not the garden', async ({ page }) => {
  await openAt(page, KIRSTENBOSCH, 16);
  const at = await spotWhenIdle(page, 'a stretch of the Yellowwood Trail inside Kirstenbosch, clear of anything else', 'path', 'Yellowwood', 'Kirstenbosch');
  await page.mouse.click(at.x, at.y);
  // Every stretch of it is also a guide route's line (Skeleton Gorge's way up): a route line on a path
  // is two lines under the finger, so "What's here?" offers both, the path first close in. What
  // matters here is that the garden is not what answers.
  const rows = page.getByTestId('whats-here-row');
  await expect(rows.first()).toHaveText(/^Path · Yellowwood/);
  await expect(rows.filter({ hasText: /^Route · / })).not.toHaveCount(0);
  await expect(rows.filter({ hasText: /^Garden · / })).toHaveCount(0);
  await expect(page.getByText('Botanical garden')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: /Kirstenbosch/ })).toHaveCount(0);
});

test('a plain path beside a place\'s outline answers before the place', async ({ page }) => {
  // Kirstenbosch, Newlands Forest and Tokai, until one has a plain path at its edge.
  let at: Awaited<ReturnType<typeof spot>> = null;
  for (const [centre, z] of [[KIRSTENBOSCH, 15], [[18.445, -33.968], 15], [[18.43, -34.045], 15], [KIRSTENBOSCH, 14]] as const) {
    await openAt(page, centre, z);
    await idle(page);
    at = await spot(page, 'path-by-place', '', '.');
    if (at) break;
  }
  expect(at, 'a plain path inside a place, within a tap of its outline').not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  // The path's card (featureInfo): it says what kind of path it is, in its title when the path has
  // no name, else in its summary. A place's card has a kind line (sub) instead, and a path's has none.
  await expect(card).not.toHaveAttribute('aria-label', at!.name);
  await expect(card.locator('.sub')).toHaveCount(0);
  const kindLine = await card.evaluate((el) => [el.querySelector('h2')?.textContent ?? '', el.querySelector('p.summary')?.textContent ?? ''].map((t) => t.trim()));
  expect(kindLine.some((t) => /^(Footpath|Path|Steps|Bridleway|Track|Bike trail|Shared path)( \(.+\))?$/.test(t)), kindLine.join(' | ')).toBe(true);
});

test("a place's name opens its card, with the write-up when it has one", async ({ page }) => {
  // The map is opened twice: once to read the garden's OSM id off it, once to read the write-up.
  test.setTimeout(90_000);
  // One write-up for the garden, served in place of the region's file: the real ones arrive with the research.
  let osmId = '';
  await page.route('**/data/places-cape-town.json', (route) =>
    route.fulfill({
      json: {
        region: 'cape-town',
        places: osmId ? [{
          osmId, name: 'Kirstenbosch National Botanical Garden', kind: 'garden', managedBy: 'SANBI',
          about: 'A test write-up.', gettingIn: 'Through Gate 1.', rules: 'No dogs.', safety: 'Stay on the paths.',
          sources: [{ title: 'SANBI', url: 'https://www.sanbi.org/gardens/kirstenbosch/' }], checked: '2026-12-21'
        }] : []
      }
    })
  );
  // The garden's OSM id, read from the map itself, then the page again so the file is read with it.
  await openAt(page, KIRSTENBOSCH, 14);
  const first = await spotWhenIdle(page, "Kirstenbosch's name on the map", 'label', 'Kirstenbosch');
  // A tap on the name with no write-up: its name and kind, nothing else.
  await page.mouse.click(first.x, first.y);
  let card = page.getByRole('dialog', { name: first.name });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Botanical garden');
  await expect(card.getByRole('heading', { name: 'Getting in' })).toHaveCount(0);

  osmId = first.osmId;
  await page.reload({ waitUntil: 'networkidle' });
  await openAt(page, KIRSTENBOSCH, 14);
  const at = await spotWhenIdle(page, "Kirstenbosch's name on the map, with its write-up", 'label', 'Kirstenbosch');
  await page.mouse.click(at.x, at.y);
  card = page.getByRole('dialog', { name: 'Kirstenbosch National Botanical Garden' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Botanical garden · SANBI');
  await expect(card).toContainText('A test write-up.');
  await expect(card.getByRole('heading')).toHaveText(['Kirstenbosch National Botanical Garden', 'Getting in', 'Rules', 'Safety']);
  await expect(card).toContainText('Checked 21 Dec 2026');
  await expect(card.getByRole('link', { name: 'sanbi.org' })).toBeVisible();
});

test('a tap on open ground inside the national park opens nothing, and puts a card away', async ({ page }) => {
  // Two map moves and a card: more than the default 30 s when the machine is busy.
  test.slow();
  await openAt(page, KIRSTENBOSCH, 14);
  const label = await spotWhenIdle(page, "Kirstenbosch's name on the map", 'label', 'Kirstenbosch');
  await page.mouse.click(label.x, label.y);
  await expect(page.getByRole('dialog')).toBeVisible();
  // Up to the Back Table, where there is open ground close in; moving the map leaves the card open.
  await page.evaluate(([lon, lat]) => (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!.jumpTo({ center: [lon, lat], zoom: 15 }), BACK_TABLE);
  await expect(page.getByRole('dialog')).toBeVisible();
  const at = await groundAt(page, CLOSE_GROUND);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

// The Cape Town map as published before places (tiles-cape-town v2), as a phone that downloaded it
// still has it. Copied into e2e/old-archives (git-ignored) from the main checkout's static/tiles,
// or fetched once from https://tiles.spoorsny.app/trails-cape-town.1141c49b.pmtiles.
const OLD_ARCHIVE = new URL('./old-archives/trails-cape-town.1141c49b.pmtiles', import.meta.url);

test('a Cape Town map from before places still draws its paths, with no error', async ({ page }) => {
  test.skip(
    !existsSync(OLD_ARCHIVE),
    'No old archive. Fetch it once: curl -o app/e2e/old-archives/trails-cape-town.1141c49b.pmtiles --create-dirs ' +
      'https://tiles.spoorsny.app/trails-cape-town.1141c49b.pmtiles (run from the repo root)'
  );
  const bytes = readFileSync(OLD_ARCHIVE);
  // Served as a static host serves it: the byte ranges PMTiles asks for.
  let served = 0;
  await page.route('**/tiles/trails-cape-town.pmtiles', (route) => {
    served++;
    const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers()['range'] ?? '');
    if (!m) return route.fulfill({ status: 200, body: bytes, headers: { 'content-type': 'application/octet-stream' } });
    const from = Number(m[1]);
    const to = Math.min(m[2] ? Number(m[2]) : bytes.length - 1, bytes.length - 1);
    return route.fulfill({
      status: 206, body: bytes.subarray(from, to + 1),
      headers: { 'content-type': 'application/octet-stream', 'content-range': `bytes ${from}-${to}/${bytes.length}`, 'accept-ranges': 'bytes' }
    });
  });
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await openAt(page, KIRSTENBOSCH, 15);
  const drawn = await page.evaluate(() => {
    const map = (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!;
    const count = (id: string) => (map.getLayer(id) ? map.queryRenderedFeatures(undefined, { layers: [id] }).length : -1);
    return { paths: count('paths'), parks: count('parks-label') + count('parks-outline') };
  });
  expect(served, 'the old archive was the one read').toBeGreaterThan(0);
  expect(drawn.paths).toBeGreaterThan(0);
  // The old map has no places layer: the style keeps its layers, and they draw nothing.
  expect(drawn.parks).toBe(0);
  expect(errors).toEqual([]);
});

test('a garden found by search, or listed first in Explore, is flown to and opens its card', async ({ page }) => {
  await page.route('**/data/places-cape-town.json', (route) =>
    route.fulfill({
      json: {
        region: 'cape-town',
        places: [{
          osmId: 'r2034100', name: 'Kirstenbosch National Botanical Garden', kind: 'garden', about: 'A test write-up.',
          centre: KIRSTENBOSCH, lz: 12, sources: [{ title: 'SANBI', url: 'https://www.sanbi.org/' }], checked: '2026-12-21'
        }]
      }
    })
  );
  const view = () =>
    page.evaluate(() => {
      const map = (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!;
      const c = map.getCenter();
      return `${c.lng.toFixed(2)},${c.lat.toFixed(2)} z${map.getZoom()}`;
    });
  const card = page.getByRole('dialog', { name: 'Kirstenbosch National Botanical Garden' });

  await openAt(page, [18.41, -33.95], 11);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('kirsten');
  await page.getByRole('option', { name: /Kirstenbosch National Botanical Garden.*botanical garden/ }).click();
  await expect(card).toBeVisible();
  await expect(card).toContainText('A test write-up.');
  await expect.poll(view).toBe('18.43,-33.99 z13.5');

  await page.goto('?for=explore', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText('Places');
  await page.getByRole('button', { name: 'Kirstenbosch National Botanical Garden' }).click();
  await expect(card).toBeVisible();
  await expect.poll(view).toBe('18.43,-33.99 z13.5');
});

// The real write-ups (data/places-cape-town.json): each is found by search and opens its card, with
// the routes that start inside it named. PLACES_SHOTS=<dir> also saves each card, phone-sized.
test.describe('the real Cape Town cards', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  // The option says the place's kind: a route can share a place's name (Cape of Good Hope).
  for (const [query, name, kind, file, text, checked] of [
    ['kirsten', 'Kirstenbosch National Botanical Garden', 'botanical garden', 'card-kirstenbosch', 'Skeleton Gorge', '22 Dec 2026'],
    ['upper tokai', 'Upper Tokai', 'forest', 'card-upper-tokai', "Elephant's Eye Trail", '22 Dec 2026'],
    ['good hope', 'Cape of Good Hope', 'nature reserve', 'card-cape-of-good-hope', 'Shipwreck Trail', '22 Dec 2026']
  ] as const) {
    test(`${name}: found by search, its card with its routes`, async ({ page }) => {
      await openAt(page, [18.41, -33.95], 11);
      await page.getByRole('button', { name: 'Search' }).click();
      await page.getByRole('combobox', { name: 'Search' }).fill(query);
      await page.getByRole('option', { name: new RegExp(`^${name}.*${kind}`, 'i') }).click();
      const card = page.getByRole('dialog', { name });
      await expect(card).toBeVisible();
      await expect(card).toContainText(`Checked ${checked}`);
      await expect(card).toContainText(text);
      const dir = process.env.PLACES_SHOTS;
      if (dir) await page.screenshot({ path: `${dir}/${file}.png` });
    });
  }
});
