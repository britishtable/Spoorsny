import { expect, test } from '@playwright/test';

/**
 * What a search engine is given, read the way it reads it: with scripts off. Every page has its
 * own title and description, every route can be reached from the map page through plain links
 * (the area pages), and the sitemap lists the whole catalogue.
 */
test.use({ javaScriptEnabled: false });

const ROUTE = 'elephants-eye-trail';
// Its id, and its address before routes had readable ones.
const ROUTE_ID = 'osm-way-75481531';

test('the map page says what the app is and links to every area page @core', async ({ page }) => {
  await page.goto('');
  await expect(page).toHaveTitle('Spoorsny – Hiking app for South Africa, with trails and offline maps');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /^Spoorsny is a hiking app for South Africa\./);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://spoorsny.app/');
  const areas = page.getByRole('navigation', { name: 'Browse by area' }).getByRole('link');
  await expect(areas.filter({ hasText: /^Silvermine$/ })).toHaveAttribute('href', /area\/peninsula--silvermine$/);
  for (const name of ['Table Mountain', "Simon's Town", 'Hout Bay', "Chapman's Peak"]) await expect(areas.filter({ hasText: new RegExp(`^${name}$`) })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Keegan Joubert' })).toHaveAttribute('href', 'https://keeganjoubert.com/');
});

test('a route page has its own title, description and a link to its area @core', async ({ page }) => {
  await page.goto(`route/${ROUTE}`);
  // Drawn in several pieces on OpenStreetMap: no distance is claimed for the walk, only its main line's.
  await expect(page).toHaveTitle(/^Elephant's Eye Trail: hike in .+ \| Spoorsny$/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /^Elephant's Eye Trail is a hiking trail in .+\. Its main line is \d+\.\d km with \d+ m of climb, and there are side paths\. Starts at Upper Tokai parking\./);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://spoorsny.app/route/${ROUTE}`);
  for (const tag of ['og:title', 'og:description', 'og:image']) await expect(page.locator(`meta[property="${tag}"]`)).toHaveAttribute('content', /.+/);
  // The figures at the top say it too, before any script runs.
  const figures = page.locator('.top .chips');
  await expect(figures).toContainText(/Distance \d+\.\d km/);
  await expect(figures).toContainText('Starts at Upper Tokai parking');
  const area = page.locator('.crumb a');
  await expect(area).toHaveAttribute('href', /area\/[a-z0-9-]+$/);
  // The area's page lists the route back, as a plain link.
  await area.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Hiking routes in /);
  await expect(page.locator(`ul.routes a[href$="route/${ROUTE}"]`)).toHaveText("Elephant's Eye Trail");
});

test('a trail OpenStreetMap holds in parts is listed at its longest, and a name two places use at both @core', async ({ request }) => {
  const listed = async (path: string) => /<link rel="canonical" href="([^"]*)"/.exec(await (await request.get(path)).text())?.[1];
  const whole = 'https://spoorsny.app/route/oubaai-heritage-trail-1430830699';
  expect(await listed('route/oubaai-heritage-trail-1430830696')).toBe(whole);
  expect(await listed('route/oubaai-heritage-trail-1430830699')).toBe(whole);
  for (const path of ['route/waterfall-trail-overberg', 'route/waterfall-trail-mpumalanga-escarpment']) expect(await listed(path)).toBe(`https://spoorsny.app/${path}`);
});

test("a route's old address, by its id, forwards to its readable one @core", async ({ page }) => {
  // With scripts off, as a search engine first reads it: the page itself sends the reader on.
  await page.goto(`route/${ROUTE_ID}`);
  await expect(page).toHaveURL(new RegExp(`route/${ROUTE}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Elephant's Eye Trail");
  // And tells it which of the two addresses to list.
  const old = await (await page.request.get(`route/${ROUTE_ID}`)).text();
  expect(old).toContain(`<link rel="canonical" href="https://spoorsny.app/route/${ROUTE}">`);
  expect(old).toContain(`<a href="/route/${ROUTE}">`);
});

test("a parkrun's old address opens its area, and says it is not to be listed @core", async ({ page }) => {
  await page.goto('route/parkrun-parkrun');
  await expect(page).toHaveURL(/area\/overberg$/);
  await expect(page.locator('ul.routes').getByText(/parkrun/i)).toHaveCount(0);
  expect(await (await page.request.get('route/parkrun-parkrun')).text()).toContain('<meta name="robots" content="noindex">');
});

test('no two route pages share a title, and the sitemap lists every trail once @core', async ({ request }) => {
  // One request per route: quick alone, slow beside a machine's worth of map tests.
  test.setTimeout(120_000);
  const index = (await (await request.get('data/routes-index.json')).json()) as { id: string; slug?: string; sameTrailAs?: string }[];
  const titles = new Set<string>();
  for (const { id } of index) {
    const route = (await (await request.get(`data/routes/${id}.json`)).json()) as { seo: { title: string } };
    titles.add(route.seo.title);
  }
  expect(titles.size).toBe(index.length);

  const sitemap = await (await request.get('sitemap.xml')).text();
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  expect(locs.filter((l) => l.includes('/route/')).sort()).toEqual(index.filter((r) => !r.sameTrailAs).map((r) => `https://spoorsny.app/route/${r.slug ?? r.id}`).sort());
  // No address is an OpenStreetMap number.
  expect(locs.filter((l) => /\/route\/osm-/.test(l))).toEqual([]);
  expect(locs).toContain('https://spoorsny.app/');
  expect(locs).toContain('https://spoorsny.app/area/table-mountain');

  const robots = await (await request.get('robots.txt')).text();
  // A page robots.txt keeps a search engine from reading is one whose noindex it never sees.
  expect(robots).not.toContain('Disallow');
  expect(robots).toContain('Sitemap: https://spoorsny.app/sitemap.xml');
});

test('no personal page is offered to a search engine, and every public one is @core', async ({ request }) => {
  const head = async (path: string) => (await (await request.get(path)).text()).split('</head>')[0];
  for (const path of ['account', 'admin', 'been', 'f', 'friends', 'friends/hike', 'hike', 'hikes', 'profile', 'reset-password', 'routes', 'settings', 't', 'tracks', 'verify-email']) {
    const html = await head(path);
    expect(html.match(/<meta name="robots" content="noindex"\s*\/?>/g), path).toHaveLength(1);
    expect(html, path).not.toContain('rel="canonical"');
  }
  for (const path of ['', `route/${ROUTE}`, 'area/table-mountain', 'privacy', 'terms']) {
    const html = await head(path);
    expect(html, path).not.toContain('noindex');
    expect(html.match(/<link rel="canonical" href="[^"]*"/g), path).toEqual([`<link rel="canonical" href="https://spoorsny.app/${path}"`]);
  }
});
