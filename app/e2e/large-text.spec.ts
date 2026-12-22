import { test, expect, type Page, type TestInfo } from '@playwright/test';

// Larger text (Settings) on a small phone: nothing is cut or pushed sideways out of its box, and
// every control in the sheet and the toolbar stays a finger's height. Screenshots are attached.

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

// The longest real route title (82 characters).
const LONG_ROUTE = 'osm-19457630';
const LONG_TITLE = 'Constantia Nek - Skeleton Gorge - Woodhead, Victoria and Alexandra Reservoir Trail';

async function largerText(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('ks-larger-text', '1');
    localStorage.setItem('kaapspoor.region', 'cape-town');
  });
}

async function mapReady(page: Page): Promise<void> {
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale'))).toBe('1.25');
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

/**
 * Headings, rows and chips (and every control) whose content is wider than their box: cut text,
 * or text that runs out sideways. A box that scrolls sideways on purpose has overflow-x auto.
 */
async function overflowing(page: Page, within = 'body'): Promise<string[]> {
  return page.locator(within).first().evaluate((root) => {
    const sel = 'h1, h2, h3, h4, button, a, [class*="row"], [class*="chip"], [class*="title"], [class*="name"]';
    const out: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || !el.checkVisibility({ contentVisibilityAuto: true })) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.overflowX === 'auto' || cs.overflowX === 'scroll') continue;
      // Screen-reader-only text is clipped on purpose.
      if (r.width <= 1 && r.height <= 1) continue;
      // .ks-hit widens a control's touch area 4px past its edge with ::after: not content.
      const slack = el.classList.contains('ks-hit') ? 5 : 1;
      if (el.scrollWidth > el.clientWidth + slack) {
        out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.textContent ?? '').trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    // And nothing pushes the page itself wider than the phone.
    if (document.documentElement.scrollWidth > window.innerWidth) out.push(`page ${document.documentElement.scrollWidth}>${window.innerWidth}`);
    return out;
  }, within);
}

/** Buttons and links under `sel` shorter than 44px. A link inside a sentence is part of the text. */
async function short(page: Page, sel: string): Promise<string[]> {
  return page.locator(sel).evaluateAll((roots) => {
    const out: string[] = [];
    for (const root of roots) {
      for (const el of root.querySelectorAll<HTMLElement>('button, a[href], [role="button"]')) {
        const r = el.getBoundingClientRect();
        // Not drawn: inside a closed <details>, say.
        if (r.width === 0 || r.height === 0 || !el.checkVisibility({ contentVisibilityAuto: true })) continue;
        if (el.tagName === 'A' && el.closest('p')) continue;
        if (r.height < 44 - 0.5) out.push(`${el.tagName.toLowerCase()} "${el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 30)}" ${r.height.toFixed(1)}`);
      }
    }
    return out;
  });
}

const TOOLBAR = '.bar:has([aria-label="Menu"])';
const SHEET = 'aside.sheet';

test('home: the toolbar, the folded sheet and the three choices hold', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await shot(page, testInfo, 'home-folded');
  expect(await overflowing(page, TOOLBAR)).toEqual([]);
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await short(page, `${TOOLBAR}, ${SHEET}`)).toEqual([]);
  // The three choices are still in sight under the bar.
  const choices = page.getByRole('group', { name: 'What are you here for?' }).getByRole('button');
  await expect(choices).toHaveCount(3);
  for (const c of await choices.all()) await expect(c).toBeInViewport();
});

test('home: the open sheet and its list hold', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('button', { name: 'Show Hiking areas' }).click();
  await expect(page.getByRole('heading', { name: 'Hiking areas' })).toBeVisible();
  await shot(page, testInfo, 'home-open');
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await short(page, SHEET)).toEqual([]);
});

test('home: Scrambles chip and its grade buttons hold', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name: /^Scrambles/ }).click();
  await expect(page.getByRole('button', { name: 'Leave Scrambles, show everything' })).toBeVisible();
  await shot(page, testInfo, 'home-scrambles');
  expect(await overflowing(page, TOOLBAR)).toEqual([]);
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await short(page, `${TOOLBAR}, ${SHEET}`)).toEqual([]);
});

test('home: the menu holds', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await shot(page, testInfo, 'menu');
  expect(await overflowing(page, TOOLBAR)).toEqual([]);
  expect(await short(page, TOOLBAR)).toEqual([]);
});

test('a route with a long title: it wraps whole words, and its chips and controls hold', async ({ page }, testInfo) => {
  await largerText(page);
  await page.goto(`route/${LONG_ROUTE}`);
  const h1 = page.getByRole('heading', { level: 1, name: LONG_TITLE });
  await expect(h1).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale'))).toBe('1.25');
  await shot(page, testInfo, 'route-long-title');
  const how = await h1.evaluate((el) => {
    const cs = getComputedStyle(el);
    const lines = Math.round(el.getBoundingClientRect().height / parseFloat(cs.lineHeight));
    return { lines, ellipsis: cs.textOverflow, whiteSpace: cs.whiteSpace, wrap: cs.overflowWrap, wordBreak: cs.wordBreak };
  });
  expect(how.lines).toBeGreaterThanOrEqual(2);
  expect(how.ellipsis).not.toBe('ellipsis');
  expect(how.whiteSpace).toBe('normal');
  expect(how.wrap).not.toBe('anywhere');
  expect(how.wordBreak).not.toBe('break-all');
  // Every line ends at a space or the title's end: no word cut in two.
  const lineEnds = await h1.evaluate((el) => {
    const text = el.firstChild as Text;
    const range = document.createRange();
    const tops: number[] = [];
    const ends: string[] = [];
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const top = Math.round(range.getBoundingClientRect().top);
      if (tops.length && top > tops[tops.length - 1] + 2) ends.push(text.data[i - 1]);
      if (!tops.length || top > tops[tops.length - 1] + 2) tops.push(top);
    }
    return ends;
  });
  for (const ch of lineEnds) expect(ch).toMatch(/[\s\-,]/);
  expect(await overflowing(page)).toEqual([]);
  expect(await short(page, 'main .act, header')).toEqual([]);
});

test('settings holds', async ({ page }, testInfo) => {
  await largerText(page);
  await page.goto('settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('switch', { name: /Larger text/ })).toBeChecked();
  await shot(page, testInfo, 'settings');
  await page.locator('main').evaluate((m) => m.scrollTo(0, m.scrollHeight));
  await shot(page, testInfo, 'settings-end');
  expect(await overflowing(page)).toEqual([]);
});

test('my tracks holds', async ({ page }, testInfo) => {
  await largerText(page);
  await page.goto('tracks');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale'))).toBe('1.25');
  await shot(page, testInfo, 'tracks');
  expect(await overflowing(page)).toEqual([]);
  expect(await short(page, 'header, main')).toEqual([]);
});

test("a place's card, with its routes to open, holds", async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('kirsten');
  await page.getByRole('option', { name: /^Kirstenbosch National Botanical Garden.*botanical garden/i }).click();
  const card = page.getByRole('dialog', { name: 'Kirstenbosch National Botanical Garden' });
  await expect(card).toBeVisible();
  await shot(page, testInfo, 'place-card');
  await card.locator('.acts').scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'place-card-routes');
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await short(page, SHEET)).toEqual([]);
});

test("the phone's own large font and Larger text together: the folded sheet and the toolbar still fit", async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.addStyleTag({ content: 'html { font-size: 130%; }' });
  await shot(page, testInfo, 'home-folded-system-130');
  expect(await overflowing(page, TOOLBAR)).toEqual([]);
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await short(page, `${TOOLBAR}, ${SHEET}`)).toEqual([]);
  // The toolbar's controls stay inside 360px, and the choices under the bar are still in sight.
  const right = await page.locator(TOOLBAR).evaluate((bar) =>
    Math.max(...[...bar.querySelectorAll('button')].map((b) => b.getBoundingClientRect().right))
  );
  expect(right).toBeLessThanOrEqual(360);
  const choices = page.getByRole('group', { name: 'What are you here for?' }).getByRole('button');
  for (const c of await choices.all()) await expect(c).toBeInViewport();
});
