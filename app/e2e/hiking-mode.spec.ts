import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { phoneFont } from './helpers';
import { at, lengthOf, metres, pointAt, routeLine, walkTo, type LonLat } from './walk';

/**
 * Hiking mode from end to end: Skeleton Gorge walked up and back the same way, on a phone, with
 * the phone's position stepped along the route's own line.
 */

test.use({ viewport: { width: 390, height: 844 } });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';

type MapEl = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
type Item = { name: string; alongM: number };
type Session = {
  progress: { phase: string; alongM: number | null; off: boolean } | null;
  items: Item[];
  notices: { shownIds: string[] };
};

/** A point beside the line near `m`, about `off` metres from every part of it. */
function beside(line: LonLat[], m: number, off: number): LonLat {
  const on = pointAt(line, m);
  const all: LonLat[] = [];
  for (let d = 0; d <= lengthOf(line); d += 5) all.push(pointAt(line, d));
  const clear = (p: LonLat) => Math.min(...all.map((q) => metres(p, q)));
  const round = Array.from({ length: 72 }, (_, k): LonLat => {
    const a = (k * Math.PI) / 36;
    return [on[0] + (Math.cos(a) * off) / 92_300, on[1] + (Math.sin(a) * off) / 111_320];
  });
  return round.reduce((best, p) => (clear(p) > clear(best) ? p : best));
}

const session = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('ks-hike-session') ?? 'null') as Session | null);

/**
 * Moves the map to a view of Table Mountain with pins and other routes' lines in planning, waits until it is drawn and still, and counts
 * what each layer drew there: -1 for a layer the style lacks, which queryRenderedFeatures hides.
 */
async function drawnAt(page: Page, layers: string[]): Promise<Record<string, number>> {
  let counts: Record<string, number> = {};
  await expect
    .poll(
      async () => {
        const found = await page.evaluate((layers) => {
          const map = (document.querySelector('[data-testid="map"]') as MapEl | null)?.__maplibreMap;
          if (!map || !map.isStyleLoaded()) return null;
          const c = map.getCenter();
          if (Math.abs(c.lng - 18.42) > 1e-6 || Math.abs(c.lat + 33.98) > 1e-6 || map.getZoom() !== 13) {
            map.jumpTo({ center: [18.42, -33.98], zoom: 13 });
            return null;
          }
          if (map.isMoving() || !map.loaded()) return null;
          return Object.fromEntries(
            layers.map((id) => [id, map.getLayer(id) ? map.queryRenderedFeatures(undefined, { layers: [id] }).length : -1])
          );
        }, layers);
        if (found) counts = found;
        return found !== null;
      },
      { timeout: 30_000 }
    )
    .toBe(true);
  return counts;
}

/** Start hike on the route page, with Hiking mode ticked or left as it comes (unticked). */
async function startHike(page: Page, hikingMode: boolean) {
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  const box = sheet.getByRole('checkbox', { name: /Hiking mode/ });
  await expect(box).not.toBeChecked();
  if (hikingMode) {
    await box.check();
    await sheet.getByRole('radio', { name: 'Back the same way' }).check();
  }
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
}

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['geolocation']);
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
});

test('a Skeleton Gorge out-and-back in hiking mode', async ({ context, page }) => {
  test.setTimeout(240_000);
  const line = await routeLine(page, ROUTE);
  const total = lengthOf(line);
  await context.setGeolocation(at(line[0]));

  await startHike(page, true);
  await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });
  const strip = page.getByTestId('hike-strip').locator('[role="status"]');
  const notice = page.getByTestId('hike-notice');
  await walkTo(context, page, line, 0);
  await walkTo(context, page, line, 200);
  await expect(strip).toHaveText(/^\s*\S+ k?m done · \S+ k?m to the turnaround\s*$/);

  await test.step('pins and other routes are hidden; the hiked line is drawn', async () => {
    const drawn = await drawnAt(page, ['pins', 'pins-cluster', 'area-trails', 'hike-line-togo']);
    expect(drawn['pins']).toBe(0);
    expect(drawn['pins-cluster']).toBe(0);
    expect(drawn['area-trails']).toBe(0);
    expect(drawn['hike-line-togo']).toBeGreaterThan(0);
  });

  // The landmarks data has no Breakfast Rock: the landmark the line does pass is the waterfall.
  const falls = (await session(page))!.items.find((i) => i.name === 'Skeleton Waterfall');
  expect(falls).toBeDefined();
  await test.step('a notice on the way up to the waterfall', async () => {
    for (let m = 350; m < falls!.alongM - 200; m += 150) await walkTo(context, page, line, m);
    await walkTo(context, page, line, falls!.alongM - 100);
    await expect(notice).toContainText(/Skeleton Waterfall, \d+ m ahead, on your (left|right)/);
  });

  await test.step('the top turns the walk round', async () => {
    for (let m = falls!.alongM + 100; m < total - 100; m += 150) await walkTo(context, page, line, m);
    await context.setGeolocation(at(line[line.length - 1]));
    await expect(strip).toHaveText(/^\s*Heading back\s*$/);
    // Past the tight zigzags just under the top, where one point is near two parts of the line.
    await walkTo(context, page, line, total - 300);
    // "Heading back" stays 30 s.
    await expect(strip).toHaveText(/^\s*\S+ k?m done · \S+ k?m to the start\s*$/, { timeout: 45_000 });
  });

  await test.step('80 m off the line', async () => {
    const off = beside(line, total - 450, 80);
    await walkTo(context, page, line, total - 450);
    await context.setGeolocation(at(off));
    await expect(strip).toHaveText(/^\s*Off route by \d+ m( · the route is to your (left|right))?\s*$/);
    await walkTo(context, page, line, total - 470);
    await expect(strip).toHaveText(/to the start\s*$/);
  });

  await test.step('a reload comes back to the same walk', async () => {
    const before = (await session(page))!;
    const said = (await strip.innerText()).trim();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page).toHaveURL(/\?hike=/);
    await expect(strip).toHaveText(said);
    await expect(page.getByRole('navigation', { name: 'Hike' })).toBeVisible();
    const after = (await session(page))!;
    expect(after.progress!.phase).toBe('back');
    expect(after.notices.shownIds).toEqual(before.notices.shownIds);
  });

  await test.step('Whole map shows the pins, and back to the hike hides them', async () => {
    const bar = page.getByRole('navigation', { name: 'Hike' });
    await bar.getByRole('button', { name: 'Whole map' }).click();
    for (const layer of ['pins', 'area-trails']) {
      await expect.poll(async () => (await drawnAt(page, [layer]))[layer], { timeout: 20_000 }).toBeGreaterThan(0);
    }
    await bar.getByRole('button', { name: 'Back to hike' }).click();
    await expect(bar.getByRole('button', { name: 'Whole map' })).toBeVisible();
    // The layers are hidden on the next map update, not at the click.
    await expect.poll(() => drawnAt(page, ['pins', 'pins-cluster'])).toEqual({ pins: 0, 'pins-cluster': 0 });
  });

  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  // Finish opens the hike's summary (e2e/hike-summary.spec.ts); the route page then offers a new start.
  await expect(page).toHaveURL(/\/hike\?id=/);
  await expect(page.getByTestId('hike-strip')).toHaveCount(0);
  expect(await session(page)).toBeNull();
  await page.goto(`route/${ROUTE}`);
  await expect(page.getByRole('button', { name: 'Start hike' })).toBeVisible();
});

test('Start with Hiking mode unticked stays on the route page', async ({ context, page }) => {
  const line = await routeLine(page, ROUTE);
  await context.setGeolocation(at(line[0]));
  await startHike(page, false);
  await expect(page.getByRole('main').getByRole('button', { name: 'End hike' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`route/${ROUTE}$`));
  await expect(page.getByTestId('hike-strip')).toHaveCount(0);
  expect(await session(page)).toBeNull();
});

test.describe('when to turn back', () => {
  test.use({ timezoneId: 'Africa/Johannesburg' });

  /** The turn-back time at the foot of Skeleton Gorge at `clock`, in minutes of the day, and what is said. */
  async function atTheFoot(context: BrowserContext, page: Page, clock: string) {
    // Midsummer in Cape Town: the sun sets just before 20:00.
    await page.clock.setFixedTime(new Date(`2026-12-22T${clock}:00+02:00`));
    const line = await routeLine(page, ROUTE);
    await context.setGeolocation(at(line[0]));
    await startHike(page, true);
    await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });
    const turn = page.getByTestId('hike-strip').getByText(/^Turn back by/);
    await expect(turn).toBeVisible({ timeout: 15_000 });
    const text = (await turn.innerText()).trim();
    const [, h, m] = /^Turn back by (\d\d):(\d\d)/.exec(text)!;
    return { text, minutes: Number(h) * 60 + Number(m) };
  }

  test('is known before the first step, with time for the whole way back', { tag: '@core' }, async ({ context, page }) => {
    const { text, minutes } = await atTheFoot(context, page, '08:00');
    expect(text).toMatch(/^Turn back by \d\d:\d\d$/);
    // The guide gives one to two hours down: the most of it, before half an hour short of sunset.
    expect(minutes).toBeLessThan(19 * 60 + 30 - 90);
    expect(minutes).toBeGreaterThan(14 * 60);
  });

  test('late in the day, says to turn even short of the top', async ({ context, page }) => {
    const { text, minutes } = await atTheFoot(context, page, '17:30');
    expect(text).toMatch(/^Turn back by \d\d:\d\d, even short of the turnaround · sunset 19:5\d$/);
    expect(minutes).toBeLessThan(18 * 60 + 45);
  });

  /** How much of it is cut by the strip's own edges, in px, and whether any word of it runs out at the side. */
  const cut = (text: Locator) => text.evaluate((el) => {
    const strip = el.closest('[data-testid="hike-strip"]')!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { below: Math.max(0, Math.round(r.bottom - strip.bottom)), wide: el.scrollWidth > el.clientWidth };
  });

  /** The places ahead: whether some are out of sight below, and whether the last of what shows fades. */
  const below = (strip: Locator) => strip.locator('.ahead').evaluate((el) => ({
    more: el.scrollHeight - el.scrollTop - el.clientHeight > 1,
    fades: getComputedStyle(el).maskImage !== 'none'
  }));

  for (const width of [320, 360]) {
    test(`is read whole on a ${width} px phone, whatever the text size`, { tag: width === 320 ? '@core' : [] }, async ({ context, page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 640 });
      await page.addInitScript(() => localStorage.setItem('ks-larger-text', '1'));
      await phoneFont(page);
      // The longest it says.
      const { text } = await atTheFoot(context, page, '17:30');
      expect(text).toContain('even short of the turnaround');
      const strip = page.getByTestId('hike-strip');
      for (const font of ['100%', '130%']) {
        await page.addStyleTag({ content: `html { font-size: ${font}; }` });
        await page.screenshot({ path: testInfo.outputPath(`route-${width}-${font}.png`) });
        expect(await cut(strip.getByText(/^Turn back by/)), `font ${font}`).toEqual({ below: 0, wide: false });
      }
      if (width !== 320) return;
      // At the largest size that line has all the room there is, and the places have given way to it.
      await expect(strip.locator('.ahead')).toBeHidden();
      await page.addStyleTag({ content: 'html { font-size: 100%; }' });
      // The places that are out of sight are hinted at, until they have been scrolled to.
      const places = strip.locator('.ahead');
      await expect.poll(() => below(strip)).toEqual({ more: true, fades: true });
      await places.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect.poll(() => below(strip)).toEqual({ more: false, fades: false });
      await page.screenshot({ path: testInfo.outputPath(`route-${width}-scrolled.png`) });
      await places.evaluate((el) => el.scrollTo(0, 0));
      await expect.poll(() => below(strip)).toEqual({ more: true, fades: true });
    });

    test(`is read whole on a free walk among huts on a ${width} px phone, whatever the text size`, async ({ context, page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 640 });
      await page.addInitScript(() => localStorage.setItem('ks-larger-text', '1'));
      await phoneFont(page);
      await page.clock.setFixedTime(new Date('2026-12-22T08:00:00+02:00'));
      await context.setGeolocation({ latitude: -33.9735, longitude: 18.399, accuracy: 8 });
      await page.goto('');
      await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
      const strip = page.getByTestId('hike-strip');
      await expect(strip).toBeVisible({ timeout: 30_000 });
      await context.setGeolocation({ latitude: -33.97351, longitude: 18.399, accuracy: 8 });
      await expect(strip.getByRole('button')).toHaveCount(3, { timeout: 15_000 });
      for (const font of ['100%', '130%']) {
        await page.addStyleTag({ content: `html { font-size: ${font}; }` });
        await page.screenshot({ path: testInfo.outputPath(`free-${width}-${font}.png`) });
        expect(await cut(strip.getByText(/^Turn back by/)), `font ${font}`).toEqual({ below: 0, wide: false });
      }
    });
  }
});
