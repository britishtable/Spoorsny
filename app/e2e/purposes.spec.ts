import { test, expect, type Page } from '@playwright/test';

// Purposes (Scrambles): the control, the grade range, the chip, the flat list, and what the
// address, Back, search and the filter do with them. Selected by role and copy, not class, so the
// look can change under it. Every navigation is relative, so the spec runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

// Real data, read from the committed index: a grade-2 guide route to log as done, and a trail that
// only OpenStreetMap knows (no guide grade) to search for.
const GRADE_2_ID = 'table-mountain--atlantic-west--diagonal-route';
const LIONS_HEAD = 'table-mountain--lions-head';
const OSM_ONLY_TITLE = 'Pipe Track';

async function ready(page: Page, path = '', region: 'cape-town' | 'hex-river' | 'overberg' = 'cape-town'): Promise<void> {
  await page.addInitScript((r) => {
    if (!sessionStorage.getItem('purposes-spec')) {
      localStorage.setItem('kaapspoor.region', r);
      sessionStorage.setItem('purposes-spec', '1');
    }
  }, region);
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

/** Waits for the map to settle (idle, or loaded and still on two looks), then runs `fn` against it. */
async function onMap<T, A>(page: Page, fn: (map: MapHandle, arg: A) => T | Promise<T>, arg?: A): Promise<T> {
  return page.evaluate(
    async ({ src, a }) => {
      const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle })
        .__maplibreMap;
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

const renderedCount = (page: Page, layer: string) =>
  onMap(page, (map, id: string) => (map.getLayer(id) ? map.queryRenderedFeatures(undefined, { layers: [id] }).length : -1), layer);

/** Logs a past hike with no date on a route, which is what makes it done. */
async function markDone(page: Page, routeId: string): Promise<void> {
  await page.goto(`route/${routeId}`);
  await expect(async () => {
    const noDate = page.getByLabel("I don't remember the date");
    if (!(await noDate.isVisible())) await page.getByRole('button', { name: 'Log a past hike' }).click();
    await noDate.check({ timeout: 2_000 });
    await page.getByRole('button', { name: 'Save hike' }).click();
    await expect(page.getByText('Date not recorded')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

// ---- the page's pieces, by role and copy ---------------------------------------------------
const control = (page: Page) => page.getByRole('button', { name: /^(Everything|Scrambles)$/ });
const card = (page: Page, name: RegExp) => page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name });
const chipButton = (page: Page) => page.getByRole('button', { name: 'Leave Scrambles, show everything' });
const areasHeading = (page: Page) => page.getByRole('heading', { name: 'Hiking areas' });
const rows = (page: Page) => page.getByTestId('route-link');
const grade = (page: Page, n: number) => page.getByRole('group', { name: 'Grade' }).getByRole('button', { name: String(n), exact: true });
const listHeading = (page: Page) => page.getByRole('heading', { name: /^Scrambles in / });

async function pickScrambles(page: Page): Promise<void> {
  await card(page, /^Scrambles/).click();
  await expect(page).toHaveURL(/for=scrambles/);
}

/** Each row's grade cell, by its test id. */
const leads = (page: Page) =>
  rows(page).evaluateAll((els) => els.map((e) => (e.querySelector('[data-testid="row-grade"]')?.textContent ?? '').trim()));

/** The control sets grades by replacing the entry, so wait on the address, not a timer. */
async function setRange45(page: Page): Promise<void> {
  await grade(page, 4).click();
  await grade(page, 5).click();
  await expect(page).toHaveURL(/grades=4-5/);
}

test('Everything is the default: no chip, the control says so, the areas are listed', async ({ page }) => {
  await ready(page);
  await expect(card(page, /^Scrambles, \d+ routes$/)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
  await expect(areasHeading(page)).toBeVisible();
  expect(new URL(page.url()).searchParams.get('for')).toBeNull();
});

test('picking Scrambles sets the address, shows the chip and the grade-ordered list, and pins the matches', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await pickScrambles(page);
  expect(new URL(page.url()).searchParams.get('for')).toBe('scrambles');
  await expect(chipButton(page)).toBeVisible();
  await expect(listHeading(page)).toHaveText(/^Scrambles in Cape Town/);
  await expect(areasHeading(page)).toHaveCount(0);
  await expect(rows(page).first()).toBeVisible();
  expect((await leads(page))[0]).toMatch(/^1/);
  // Pins, singly or as clusters, at the opening zoom.
  await expect
    .poll(async () => (await renderedCount(page, 'pins')) + (await renderedCount(page, 'pins-cluster')), { timeout: 30_000 })
    .toBeGreaterThan(0);
});

test('the grade range narrows the list, and its heading counts the rows', async ({ page }) => {
  await ready(page, '?for=scrambles');
  await expect(rows(page).first()).toBeVisible();
  const before = await rows(page).count();
  await setRange45(page);
  await expect(rows(page).first()).toBeVisible();
  // The paths only OpenStreetMap grades close the list with no guide grade to lead them: the range leaves them be.
  const listed = await leads(page);
  const all = listed.filter((lead) => lead !== '');
  expect(all.length).toBeGreaterThan(0);
  expect(listed.length).toBeLessThan(before);
  for (const lead of all) {
    // 4, 5, 4/5 and 4-5 lead with a 4 or 5; a range reaching down (3-4) leads with a 3 and runs into 4.
    expect(lead, `lead "${lead}"`).toMatch(/^([45]|3[-/]4)/);
  }
  await expect(listHeading(page)).toHaveText(/·\s*\d+\s*$/);
  const heading = (await listHeading(page).textContent())!;
  expect(Number(heading.match(/·\s*(\d+)\s*$/)![1])).toBe(listed.length);
  // The range 4-5 overlaps a "4/5" route, which must be listed (Cape Town has no 2-4 or wider).
  await expect(rows(page).filter({ hasText: 'Valken Ravine' }).first()).toContainText(/^4\/5/);
});

// Ranged grades in Cape Town's data: "3-4" (Woody Left Hand Route), "4/5" (Valken Ravine), "1/2", "1-2",
// "2/3". A route is listed when its range overlaps the pressed range, at either end of it.
test('a ranged grade is listed for any range it overlaps, and not for one it does not', async ({ page }) => {
  const woody = (p: Page) => rows(p).filter({ hasText: 'Woody Left Hand Route' });
  for (const g of ['3', '4']) {
    await ready(page, `?for=scrambles&grades=${g}`);
    await expect(rows(page).first()).toBeVisible();
    await expect(woody(page).first()).toBeVisible();
    await expect(woody(page).first()).toContainText(/^3-4/);
  }
  for (const g of ['5', '1-2']) {
    await page.goto(`?for=scrambles&grades=${g}`);
    await expect(rows(page).first()).toBeVisible();
    await expect(woody(page)).toHaveCount(0);
  }
});

test('Back leaves the purpose in one step, however many grades were toggled', async ({ page }) => {
  await ready(page);
  await pickScrambles(page);
  await setRange45(page);
  await page.goBack();
  await expect(page).not.toHaveURL(/for=/);
  await expect(areasHeading(page)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
});

test("the chip's button leaves the purpose", async ({ page }) => {
  await ready(page, '?for=scrambles');
  await chipButton(page).click();
  await expect(page).not.toHaveURL(/for=/);
  await expect(areasHeading(page)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
});

test('a purpose is not remembered: opening the app afresh is Everything', async ({ page }) => {
  await ready(page, '?for=scrambles');
  await expect(chipButton(page)).toBeVisible();
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(card(page, /^Scrambles, \d+ routes$/)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
});

test("an entered area narrows the purpose to its routes, and the back link keeps the purpose", async ({ page }) => {
  await ready(page, `?area=${LIONS_HEAD}&for=scrambles`);
  await expect(listHeading(page)).toHaveText(/^Scrambles in Lion's Head/);
  await expect(rows(page).first()).toBeVisible();
  const ids = await page.evaluate(async (area) => {
    const routes = (await (await fetch('data/routes-index.json')).json()) as { id: string; area: string[] }[];
    return routes.filter((r) => r.area.slice(0, 2).join('--').toLowerCase() === area).map((r) => r.id);
  }, LIONS_HEAD);
  const hrefs = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
  expect(hrefs.length).toBeGreaterThan(0);
  for (const href of hrefs) {
    expect(ids.some((id) => href.endsWith(`/route/${id}`)), href).toBe(true);
  }
  await page.getByRole('button', { name: '← All of Cape Town' }).click();
  await expect(page).not.toHaveURL(/area=/);
  const url = new URL(page.url());
  expect(url.searchParams.get('for')).toBe('scrambles');
  await expect(listHeading(page)).toHaveText(/^Scrambles in Cape Town/);
});

test('grades changed inside an entered area survive the back link, and one Back then leaves the purpose', async ({ page }) => {
  await ready(page);
  await pickScrambles(page);
  // Into an area from the region, under the purpose: a push that remembers it came from the region.
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('atlantic');
  await page.getByRole('option', { name: /Atlantic \(West\)/ }).click();
  await expect(page).toHaveURL(/area=table-mountain--atlantic-west/);
  await expect(page).toHaveURL(/for=scrambles/);
  // 1-5 to 3-4.
  for (const n of [1, 2, 5]) await grade(page, n).click();
  await expect(page).toHaveURL(/grades=3-4/);
  await page.getByRole('button', { name: '← All of Cape Town' }).click();
  await expect(page).not.toHaveURL(/area=/);
  await expect(page).toHaveURL(/for=scrambles&grades=3-4$/);
  await expect(listHeading(page)).toHaveText(/^Scrambles in Cape Town/);
  for (const n of [3, 4]) await expect(grade(page, n)).toHaveAttribute('aria-pressed', 'true');
  for (const n of [1, 2, 5]) await expect(grade(page, n)).toHaveAttribute('aria-pressed', 'false');
  // One Back leaves the purpose; it does not go into the area again.
  await page.goBack();
  await expect(page).not.toHaveURL(/for=/);
  await expect(page).not.toHaveURL(/area=/);
  await expect(areasHeading(page)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
});

test('a hand-edited address does not break the page', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  await ready(page, '?for=nonsense');
  await expect(card(page, /^Scrambles, \d+ routes$/)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
  await expect(areasHeading(page)).toBeVisible();

  await page.goto('?for=scrambles&grades=9-1');
  await expect(chipButton(page)).toBeVisible();
  for (const n of [1, 2, 3, 4, 5]) await expect(grade(page, n)).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('a purpose with nothing in the region and no overview is not shown', async ({ page }) => {
  await ready(page, '', 'hex-river');
  await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();
  // Multi-day has hikes here and stays a way in; Scrambles has nothing, so there is no card for it.
  await expect(card(page, /^Multi-day hikes, \d+ hikes?$/)).toBeVisible();
  await expect(card(page, /^Scrambles/)).toHaveCount(0);
});

test('a link to a purpose with nothing in its region lands on the region without it', async ({ page }) => {
  await ready(page, '?for=scrambles', 'hex-river');
  await expect(page).not.toHaveURL(/for=scrambles/, { timeout: 30_000 });
  await expect(card(page, /^Scrambles/)).toHaveCount(0);
});

test('search wins over the purpose: picking a trail leaves it and opens the route', async ({ page }) => {
  await ready(page, '?for=scrambles');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill(OSM_ONLY_TITLE);
  await page.getByRole('option', { name: new RegExp(`^${OSM_ONLY_TITLE}`) }).first().click();
  await expect(page.getByLabel('Route preview')).toBeVisible();
  await expect(page).not.toHaveURL(/for=/);
  await expect(chipButton(page)).toHaveCount(0);
});

test('a step up: after a grade-2 hike, one press leaves only grade 3', async ({ page }) => {
  await markDone(page, GRADE_2_ID);
  await ready(page, '?for=scrambles');
  const step = page.getByRole('button', { name: 'A step up' });
  await expect(step).toBeVisible({ timeout: 20_000 });
  await step.click();
  for (const n of [1, 2, 4, 5]) await expect(grade(page, n)).toHaveAttribute('aria-pressed', 'false');
  await expect(grade(page, 3)).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/grades=3(&|$)/);
});

test('a step up counts the hardest scramble logged in any region, not only the open one', async ({ page }) => {
  await markDone(page, GRADE_2_ID);
  // The grade-2 hike logged in Cape Town still sets the step in the Overberg.
  await ready(page, '?for=scrambles', 'overberg');
  await expect(page.getByRole('button', { name: 'Region: Overberg' })).toBeVisible();
  const step = page.getByRole('button', { name: 'A step up' });
  await expect(step).toBeVisible({ timeout: 20_000 });
  await step.click();
  await expect(page).toHaveURL(/grades=3(&|$)/);
});

test('choosing the purpose already on is no step: the grades stay and one Back still leaves it', async ({ page }) => {
  await ready(page);
  await pickScrambles(page);
  await setRange45(page);
  await control(page).click();
  await page.getByRole('menuitemradio', { name: /^Scrambles/ }).click();
  await expect(page).toHaveURL(/for=scrambles&grades=4-5$/);
  await expect(grade(page, 4)).toHaveAttribute('aria-pressed', 'true');
  await expect(grade(page, 1)).toHaveAttribute('aria-pressed', 'false');
  await page.goBack();
  await expect(page).not.toHaveURL(/for=/);
  await expect(areasHeading(page)).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('folded, the chip is on the map and tappable, and the bar names the purpose', async ({ page }) => {
    await ready(page, '?for=scrambles');
    await expect(page.getByRole('button', { name: /^Show Scrambles · \d+/ })).toBeVisible();
    await expect(page.getByText(/^Scrambles ·/)).toBeVisible();
    await expect(chipButton(page)).toBeVisible();
    await chipButton(page).tap();
    await expect(page).not.toHaveURL(/for=/);
    await expect(chipButton(page)).toHaveCount(0);
  });
});

// Navigate here's strip keeps its place at the top left; the chip must not be hidden under it.
for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`guiding at ${viewport.width} px`, () => {
    test.use({ viewport });

    test('the chip sits below the Navigate-here strip, whole, and its × is the thing a tap hits', async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem('kaapspoor.guidance', JSON.stringify({ kind: 'point', name: 'Maclear Beacon', lon: 18.4116, lat: -33.9667 }));
      });
      await ready(page, '?for=scrambles');
      const strip = page.getByRole('status').filter({ hasText: 'Maclear Beacon' });
      await expect(strip).toBeVisible();
      await expect(chipButton(page)).toBeVisible();
      await expect(async () => {
        const s = (await strip.boundingBox())!;
        const c = (await chipButton(page).locator('..').boundingBox())!;
        expect(c.y, 'chip top against strip bottom').toBeGreaterThanOrEqual(s.y + s.height);
        expect(c.y + c.height).toBeLessThanOrEqual(viewport.height);
      }).toPass({ timeout: 10_000 });
      // Nothing over the ×: the element at its centre is the button itself.
      const hit = await chipButton(page).evaluate((b) => {
        const r = b.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return at === b || b.contains(at);
      });
      expect(hit).toBe(true);
      await chipButton(page).click();
      await expect(page).not.toHaveURL(/for=/);
    });
  });
}

test('the Filter still applies under a purpose: nothing done, so nothing listed', async ({ page }) => {
  await ready(page, '?for=scrambles');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByLabel('Status', { exact: true }).selectOption('done');
  await expect(page.getByText('No scrambles at this grade in Cape Town.')).toBeVisible();
});

test("the Overberg's Scrambles opens with its overview, and a pick opens that route", async ({ page }) => {
  await ready(page, '', 'overberg');
  await pickScrambles(page);
  const overview = page.getByRole('region', { name: 'Overview' });
  await expect(overview.getByRole('heading', { name: 'Start with' })).toBeVisible();
  await overview.getByText('What the grades mean').click();
  await expect(overview.getByText(/A route takes the grade of its hardest section/)).toBeVisible();
  await expect(listHeading(page)).toHaveText(/^Scrambles in Overberg/);
  await overview.getByRole('button', { name: /^Steenbras Ridge/ }).click();
  await expect(page.getByLabel('Route preview')).toBeVisible();
});

test.describe('the choices on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('are in sight with the sheet folded, and one opens the sheet on its page', async ({ page }) => {
    await ready(page, '', 'overberg');
    await expect(page.getByRole('button', { name: 'Show Hiking areas' })).toBeVisible();
    await card(page, /^Explore, \d+ places$/).tap();
    await expect(page.getByRole('region', { name: 'Overview' })).toBeVisible();
    await page.getByRole('region', { name: 'Overview' }).getByRole('button', { name: /^Stony Point/ }).tap();
    await expect(page.getByRole('heading', { name: 'Stony Point' })).toBeVisible();
  });
});

test("Scrambles ends with the paths only OpenStreetMap grades, whatever the grade range, and each warns on its page", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=scrambles&grades=1');
  await expect(page.getByRole('heading', { name: 'Graded by OpenStreetMap only' })).toBeVisible();
  const row = page.getByRole('link', { name: /The Lost Crusade/ });
  await expect(row).toContainText('OpenStreetMap grade T3');
  await row.click();
  await expect(page.getByTestId('scramble-warning').first()).toContainText('Go with someone who knows it');
});

test('a scramble drawn only in part says what its line leaves out', { tag: '@core' }, async ({ page }) => {
  await page.goto('route/table-mountain--front-face-north--ledges');
  await expect(page.getByRole('heading', { level: 1, name: 'Ledges' })).toBeVisible();
  await expect(page.getByTestId('not-drawn')).toContainText('the top pitch (about 5 m of rock, usually roped)');
});

test('a route in Orange Kloof is drawn, and says a permit is needed', { tag: '@core' }, async ({ page }) => {
  await page.goto('route/table-mountain--orange-kloof--dinganes-ridge');
  await expect(page.getByRole('heading', { level: 1, name: "Dingaan's Ridge" })).toBeVisible();
  await expect(page.getByText('a permit from Table Mountain National Park is needed to walk here').first()).toBeVisible();
});
