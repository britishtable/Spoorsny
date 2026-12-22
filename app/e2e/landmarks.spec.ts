import { expect, test, type Page } from '@playwright/test';

/**
 * Cape Town's landmarks against the rebuilt trails archive: bus shelters are not huts, the
 * extras stay off until turned on, and trail car parks show as trailheads.
 */

/** How many features of `layers` are drawn at [lon, lat] once the map there has settled. */
function countAt(page: Page, lon: number, lat: number, zoom: number, layers: string[]) {
  return page.evaluate(
    ({ lon, lat, zoom, layers }) => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
      const map = el?.__maplibreMap;
      if (!map || !map.isStyleLoaded()) return -1;
      const c = map.getCenter();
      if (Math.abs(c.lng - lon) > 1e-5 || Math.abs(c.lat - lat) > 1e-5 || map.getZoom() !== zoom) {
        map.jumpTo({ center: [lon, lat], zoom });
        return -1;
      }
      if (map.isMoving() || !map.areTilesLoaded()) return -1;
      const p = map.project([lon, lat]);
      const present = layers.filter((id) => map.getLayer(id));
      return map.queryRenderedFeatures([[p.x - 60, p.y - 60], [p.x + 60, p.y + 60]], { layers: present }).length;
    },
    { lon, lat, zoom, layers }
  );
}

async function settledCount(page: Page, lon: number, lat: number, zoom: number, layers: string[]) {
  let n = -1;
  await expect.poll(async () => (n = await countAt(page, lon, lat, zoom, layers)), { timeout: 30_000 }).toBeGreaterThanOrEqual(0);
  // One more look once settled: a symbol layer can place a frame after the tiles report loaded.
  await page.waitForTimeout(300);
  return Math.max(n, await countAt(page, lon, lat, zoom, layers));
}

/**
 * Whether anything of `layers` comes to be drawn at [lon, lat]. Keeps looking: symbol placement
 * runs over several frames after the tiles load, and CI's software renderer is slow to finish it.
 */
async function appearsAt(page: Page, lon: number, lat: number, zoom: number, layers: string[]) {
  await expect.poll(() => countAt(page, lon, lat, zoom, layers), { timeout: 30_000 }).toBeGreaterThan(0);
}

const open = async (page: Page, layers?: Record<string, unknown>) => {
  await page.addInitScript((stored) => {
    localStorage.setItem('kaapspoor.region', 'cape-town');
    if (stored) localStorage.setItem('kaapspoor.layers', JSON.stringify(stored));
  }, layers ?? null);
  await page.goto('', { waitUntil: 'networkidle' });
};

test('a bus shelter in Kenilworth is not drawn as a hut', async ({ page }) => {
  await open(page);
  // OSM way 697230736: shelter_type=public_transport, which the old tiles drew as a hut.
  expect(await settledCount(page, 18.46728, -34.03513, 16, ['pois-hut-dot', 'pois-shelter-dot'])).toBe(0);
});

test('the Constantia Nek car park is a trailhead', async ({ page }) => {
  await open(page);
  await appearsAt(page, 18.40532, -34.0122, 15, ['pois-trailhead-dot']);
});

test("history shows from the start: King's Blockhouse on Devil's Peak", async ({ page }) => {
  await open(page);
  await appearsAt(page, 18.45031, -33.95059, 15, ['pois-history-dot']);
});

test('history stays hidden for someone who turned it off', async ({ page }) => {
  await open(page, { v: 3, history: false });
  expect(await settledCount(page, 18.45031, -33.95059, 15, ['pois-history-dot'])).toBe(0);
});

test('the ruins above Maori Bay, near the BOS 400, are on the map', async ({ page }) => {
  await open(page);
  // OSM ways 131617410 and 540012916, tagged ruins=yes: missed before history took them in.
  await appearsAt(page, 18.3203, -34.0377, 15, ['pois-history-dot']);
});

test('extras like picnic spots stay off until turned on', async ({ page }) => {
  await open(page);
  expect(await settledCount(page, 18.4278, -33.9258, 13, ['pois-picnic-dot', 'pois-food-dot'])).toBe(0);
});

test("tapping King's Blockhouse shows its sourced description", { tag: '@core' }, async ({ page }) => {
  await open(page);
  await appearsAt(page, 18.45029, -33.95072, 15, ['pois-history']);
  const at = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
    const map = el.__maplibreMap!;
    const f = map.queryRenderedFeatures({ layers: ['pois-history'] }).find((x) => x.properties.name === "King's Blockhouse")!;
    const p = map.project((f.geometry as GeoJSON.Point).coordinates as [number, number]);
    const r = el.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  });
  await page.mouse.click(at.x, at.y);
  // The card's shape: the first sentences show, the rest is a tap away under its heading.
  const card = page.getByRole('dialog', { name: "King's Blockhouse" });
  await expect(card.locator('p.summary')).toBeVisible({ timeout: 10_000 });
  await card.getByRole('heading', { name: 'More' }).click();
  await expect(card.getByText('signal station between Table Bay and False Bay')).toBeVisible();
  await expect(page.getByText('sahistory.org.za').first()).toBeVisible();
});

test.describe('show details sooner', () => {
  const at11 = async (page: Page, detailChoice: string) => {
    await page.addInitScript((d) => localStorage.setItem('kaapspoor.detail', d), detailChoice);
    await open(page);
    return settledCount(page, 18.45029, -33.95072, 11, ['pois-history-dot']);
  };

  test("standard keeps King's Blockhouse back until zoom 13", async ({ page }) => {
    expect(await at11(page, '0')).toBe(0);
  });

  test('two levels sooner shows it, from tiles that carry it, at zoom 11', async ({ page }) => {
    // Keeps looking, as "three levels sooner" does: a one-shot count lost to slow symbol placement.
    await page.addInitScript(() => localStorage.setItem('kaapspoor.detail', '2'));
    await open(page);
    await appearsAt(page, 18.45029, -33.95072, 11, ['pois-history-dot']);
  });

  test('three levels sooner shows it at zoom 10', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('kaapspoor.detail', '3'));
    await open(page);
    await appearsAt(page, 18.45029, -33.95072, 10, ['pois-history-dot']);
  });

  const pathsZoomedOut = async (page: Page, choice: string) => {
    await page.addInitScript((d) => localStorage.setItem('kaapspoor.detail', d), choice);
    await open(page);
    // Zoom out as far as the map goes. The region's bounds clamp the camera (Cape Town stops
    // near z9.5 in this viewport), so this asks for z9 and takes what the map allows, under 10.
    let seen = -1;
    await expect
      .poll(
        async () =>
          (seen = await page.evaluate(() => {
            const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
            const map = el?.__maplibreMap;
            if (!map || !map.isStyleLoaded()) return -1;
            if (map.getZoom() >= 10) {
              map.jumpTo({ zoom: 9 });
              return -1;
            }
            if (map.isMoving() || !map.areTilesLoaded()) return -1;
            return map.queryRenderedFeatures({ layers: ['paths'] }).length;
          })),
        { timeout: 30_000 }
      )
      .toBeGreaterThanOrEqual(0);
    return seen;
  };

  test('three levels sooner draws the paths zoomed right out, below zoom 10', async ({ page }) => {
    expect(await pathsZoomedOut(page, '3')).toBeGreaterThan(0);
  });

  test('standard does not draw them that far out', async ({ page }) => {
    expect(await pathsZoomedOut(page, '0')).toBe(0);
  });
});

/**
 * A point on a route pin that a base-map landmark (a peak, place or POI label or dot) is also drawn
 * under, found in the page so a moved label cannot void the test; with the pin's title. The camera is
 * put on `at` first. The base style draws its landmarks under every pin, so the pin is on top there.
 */
async function pinOverLandmark(page: Page, at: [number, number], zoom: number) {
  let found: { x: number; y: number; title: string; landmark: string } | null = null;
  await expect
    .poll(
      async () =>
        (found = await page.evaluate(
          ({ at, zoom }) => {
            const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
            const map = el?.__maplibreMap;
            if (!map || !map.isStyleLoaded()) return null;
            const c = map.getCenter();
            if (Math.abs(c.lng - at[0]) > 1e-5 || Math.abs(c.lat - at[1]) > 1e-5 || map.getZoom() !== zoom) {
              map.jumpTo({ center: at, zoom });
              return null;
            }
            if (map.isMoving() || !map.areTilesLoaded()) return null;
            const base = map.getStyle().layers.map((l) => l.id).filter((id) => /^(pois-|peaks|landmark-places)/.test(id));
            const r = el.getBoundingClientRect();
            for (const pin of map.queryRenderedFeatures(undefined, { layers: ['pins'] })) {
              const p = map.project((pin.geometry as GeoJSON.Point).coordinates as [number, number]);
              for (let dy = -3; dy <= 3; dy++) {
                for (let dx = -3; dx <= 3; dx++) {
                  // Held a pixel round it: a click lands on whole pixels.
                  const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([ox, oy]) => [p.x + dx + ox, p.y + dy + oy] as [number, number]);
                  const good = around.every((q) => {
                    const pins = map.queryRenderedFeatures(q, { layers: ['pins'] });
                    return pins.length === 1 && pins[0].properties.id === pin.properties.id && map.queryRenderedFeatures(q, { layers: base }).length > 0;
                  });
                  if (good) {
                    const lm = map.queryRenderedFeatures([p.x + dx, p.y + dy], { layers: base })[0];
                    return { x: r.left + p.x + dx, y: r.top + p.y + dy, title: String(pin.properties.title), landmark: String(lm.properties.name ?? lm.layer.id) };
                  }
                }
              }
            }
            return null;
          },
          { at, zoom }
        )),
      { timeout: 30_000 }
    )
    .not.toBeNull();
  return found!;
}

test("a route pin drawn over a peak's beacon leads What's here?, and its row opens the route", async ({ page }) => {
  await open(page);
  // The Constantiaberg north-west route's pin sits on the Constantiaberg beacon: two things drawn
  // under the finger, so the tap asks (R16), the pin first as it is drawn over the beacon.
  const p = await pinOverLandmark(page, [18.38548, -34.05417], 15);
  await page.mouse.click(p.x, p.y);
  const first = page.getByTestId('whats-here-row').first();
  await expect(first).toHaveText(`Route · ${p.title}`, { timeout: 10_000 });
  await expect(page.getByTestId('whats-here-row').filter({ hasText: /^Landmark · CONSTANTIABERG/ })).toHaveCount(1);
  await first.click();
  await expect(page.getByLabel('Route preview').getByRole('heading', { level: 2 })).toHaveText(p.title, { timeout: 10_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
