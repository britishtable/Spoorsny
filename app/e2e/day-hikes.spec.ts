import { test, expect, type Page } from '@playwright/test';

// Day hikes: the ordinary paths, written guides ahead of the paths only OpenStreetMap knows, and
// the length to show. Selected by role and copy, not class. Every navigation is relative, so the
// spec runs under both configs.

test.describe.configure({ timeout: 90_000 });

// Real data, from the committed guide: a grade-1 path (a day hike and a scramble at grade 1), a
// grade-3 scramble (never a day hike), and a path only OpenStreetMap knows.
const GRADE_1_TITLE = 'Platteklip Gorge';
const GRADE_3_TITLE = 'India Venster';
const OSM_ONLY_TITLE = 'Pipe Track';

async function ready(page: Page, path = '', region = 'cape-town'): Promise<void> {
  await page.addInitScript((r) => {
    if (!sessionStorage.getItem('day-hikes-spec')) {
      localStorage.setItem('kaapspoor.region', r);
      sessionStorage.setItem('day-hikes-spec', '1');
    }
  }, region);
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

const cards = (page: Page) => page.getByRole('group', { name: 'What are you here for?' }).getByRole('button');
const card = (page: Page, name: RegExp) => page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name });
const chipButton = (page: Page) => page.getByRole('button', { name: 'Leave Day hikes, show everything' });
const listHeading = (page: Page) => page.getByRole('heading', { name: /^Day hikes in / });
const rows = (page: Page) => page.getByTestId('route-link');
const band = (page: Page, name: string) => page.getByRole('group', { name: 'Line length' }).getByRole('button', { name, exact: true });
const leftOut = (page: Page) => page.getByText(/no measured length/);

/** The list as it reads: each group heading and each row's title, in order. */
const listed = (page: Page) =>
  page.locator('h3, [data-testid="route-link"]').evaluateAll((els) =>
    els.map((e) => (e.tagName === 'H3' ? `# ${e.textContent?.trim()}` : (e.querySelector('.title')?.firstChild?.textContent ?? '').trim()))
  );
/** Every row's length in kilometres, where it gives one. */
const lengths = (page: Page) =>
  rows(page).evaluateAll((els) => els.map((e) => e.querySelector('.detail')?.textContent ?? '').filter(Boolean).map((t) => parseFloat(t)));

test('choosing Day hikes lists the written guides ahead of the mapped paths, and no scramble', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  // First of the choices: it is what most people come for.
  await expect(cards(page).first()).toHaveAccessibleName(/^Day hikes, \d+ routes$/);
  await card(page, /^Day hikes/).click();
  await expect(page).toHaveURL(/for=day-hikes/);
  await expect(chipButton(page)).toBeVisible();
  await expect(listHeading(page)).toHaveText(/^Day hikes in Cape Town · \d+$/);
  await expect(rows(page).first()).toBeVisible();

  const list = await listed(page);
  const at = (name: string) => list.indexOf(name);
  expect(at('# Written guides')).toBe(0);
  expect(at(GRADE_1_TITLE)).toBeGreaterThan(0);
  expect(at('# Mapped paths')).toBeGreaterThan(at(GRADE_1_TITLE));
  expect(at(OSM_ONLY_TITLE)).toBeGreaterThan(at('# Mapped paths'));
  expect(at(GRADE_3_TITLE)).toBe(-1);
  // The heading counts the rows.
  expect((await listHeading(page).textContent())!.endsWith(`· ${await rows(page).count()}`)).toBe(true);
  // Every length is shown, so nothing is said to be left out.
  await expect(leftOut(page)).toHaveCount(0);
});

test('a length narrows the list, the address says it in kilometres, and the unmeasured are counted', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(rows(page).first()).toBeVisible();
  const before = await rows(page).count();
  for (const name of ['Under 2 km', '2–5 km', '5–10 km', 'Over 10 km']) await expect(band(page, name)).toHaveAttribute('aria-pressed', 'true');

  await band(page, '5–10 km').click();
  await expect(page).toHaveURL(/km=5-10/);
  await expect(band(page, '5–10 km')).toHaveAttribute('aria-pressed', 'true');
  await expect(band(page, '2–5 km')).toHaveAttribute('aria-pressed', 'false');
  await expect(rows(page).first()).toBeVisible();
  const kms = await lengths(page);
  expect(kms.length).toBe(await rows(page).count());
  expect(kms.length).toBeLessThan(before);
  for (const km of kms) {
    expect(km).toBeGreaterThanOrEqual(5);
    expect(km).toBeLessThanOrEqual(10);
  }
  await expect(leftOut(page)).toHaveText(/^\d+ routes? here ha(s|ve) no measured length and (is|are) not shown\.$/);

  // Stretching the range to its neighbour, as the grades stretch.
  await band(page, '2–5 km').click();
  await expect(page).toHaveURL(/km=2-10/);
  // One Back leaves the purpose, however many lengths were pressed.
  await page.goBack();
  await expect(page).not.toHaveURL(/for=/);
});

test('a shared address opens on its length, and a nonsense one on every length', async ({ page }) => {
  await ready(page, '?for=day-hikes&km=10-');
  await expect(band(page, 'Over 10 km')).toHaveAttribute('aria-pressed', 'true');
  await expect(band(page, '5–10 km')).toHaveAttribute('aria-pressed', 'false');
  for (const km of await lengths(page)) expect(km).toBeGreaterThanOrEqual(10);
  await page.goto('?for=day-hikes&km=3-7');
  await expect(chipButton(page)).toBeVisible();
  for (const name of ['Under 2 km', '2–5 km', '5–10 km', 'Over 10 km']) await expect(band(page, name)).toHaveAttribute('aria-pressed', 'true');
});

test('a grade-1 path is a day hike and still a scramble at grade 1', async ({ page }) => {
  await ready(page, '?for=scrambles&grades=1');
  await expect(rows(page).first()).toBeVisible();
  await expect(rows(page).filter({ hasText: GRADE_1_TITLE }).first()).toBeVisible();
});

test('an entered area narrows the day hikes to its own, and the back link keeps the purpose', async ({ page }) => {
  await ready(page, '?for=day-hikes&area=table-mountain--lions-head');
  await expect(listHeading(page)).toHaveText(/^Day hikes in Lion's Head · \d+$/);
  await page.getByRole('button', { name: '← All of Cape Town' }).click();
  await expect(listHeading(page)).toHaveText(/^Day hikes in Cape Town · \d+$/);
  await expect(page).toHaveURL(/for=day-hikes/);
});

test('search wins over Day hikes: picking a scramble leaves the purpose and opens the route', async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill(GRADE_3_TITLE);
  await page.getByRole('option', { name: new RegExp(`^${GRADE_3_TITLE}`) }).first().click();
  await expect(page.getByLabel('Route preview')).toBeVisible();
  await expect(page).not.toHaveURL(/for=/);
});

test('every region has day hikes to open, with no overview needed', async ({ page }) => {
  await ready(page, '?for=day-hikes', 'magaliesberg');
  await expect(listHeading(page)).toHaveText(/^Day hikes in Magaliesberg · \d+$/);
  // No written guide here yet: the mapped paths stand alone under their heading.
  expect((await listed(page))[0]).toBe('# Mapped paths');
  await expect(page.getByRole('region', { name: 'Overview' })).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the choices are in sight with the sheet folded, and Day hikes opens the sheet on its list', async ({ page }) => {
    await ready(page);
    await expect(page.getByRole('button', { name: 'Show Hiking areas' })).toBeVisible();
    for (const c of await cards(page).all()) await expect(c).toBeInViewport();
    await card(page, /^Day hikes/).tap();
    await expect(page).toHaveURL(/for=day-hikes/);
    await expect(page.getByText(/^Day hikes · \d+$/)).toBeVisible();
    await expect(band(page, 'Under 2 km')).toBeVisible();
    await band(page, 'Under 2 km').tap();
    await expect(page).toHaveURL(/km=0-2/);
    await expect(rows(page).first()).toBeVisible();
    await expect(chipButton(page)).toBeVisible();
  });

  test('where a region has all four choices, each is whole and in sight with the sheet folded', async ({ page }) => {
    await ready(page, '', 'cederberg');
    await expect(cards(page)).toHaveCount(4);
    await expect(cards(page).first()).toHaveAccessibleName(/^Day hikes, \d+ routes$/);
    for (const c of await cards(page).all()) {
      await expect(c).toBeInViewport({ ratio: 1 });
      // No word cut at the card's edge.
      expect(await c.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  });
});
