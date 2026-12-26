import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';

// Larger text (Settings) on a small phone: nothing is cut or pushed sideways out of its box, and
// every control in the sheet and the toolbar stays a finger's height. Screenshots are attached.

test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

// The longest real route title (82 characters).
const LONG_ROUTE = 'osm-19457630';
const LONG_TITLE = 'Constantia Nek - Skeleton Gorge - Woodhead, Victoria and Alexandra Reservoir Trail';
// Guide titles lost their source suffixes (launch-base's content fixes), so no Scrambles row is 60+
// characters any more: the row keeps its place and is given its old 67-character title to lay out.
const ROW_TITLE = 'Separation Buttress S.W. Diagonal';
const LONG_ROW_TITLE = 'Separation Buttress S.W. Diagonal - Table Mountain Scrambling Guide';
const REGIONS = [
  ['cape-town', 'Cape Town'],
  ['hex-river', 'Hex River'],
  ['cape-winelands', 'Cape Winelands'],
  ['cederberg', 'Cederberg'],
  ['overberg', 'Overberg']
] as const;

async function largerText(page: Page, region = 'cape-town', on = true): Promise<void> {
  await page.addInitScript(
    ([r, larger]) => {
      localStorage.setItem('ks-larger-text', larger ? '1' : '0');
      localStorage.setItem('kaapspoor.region', r);
    },
    [region, on] as const
  );
}

async function mapReady(page: Page): Promise<void> {
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale')), { timeout: 15_000 })
    .toBe('1.25');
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
    // Any text cut with an ellipsis, whatever its tag or class: a name in a span (.rn, .what) included.
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      // An invisible control laid over another (the tracks page's file input) shows no text.
      if (getComputedStyle(el).textOverflow !== 'ellipsis' || !el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true })) continue;
      if (el.scrollWidth > el.clientWidth + 1) out.push(`ellipsis ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.textContent ?? '').trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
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

/**
 * The character before each line break in the element's text, across nested spans: a break
 * after a letter means a word was cut in two. Also how many lines it took.
 */
async function lineBreaks(page: Page, el: Locator): Promise<{ lines: number; before: string[] }> {
  return el.evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const before: string[] = [];
    let lastTop: number | null = null;
    let prev = '';
    let lines = 0;
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      for (let i = 0; i < n.length; i++) {
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const rects = range.getClientRects();
        if (!rects.length) { prev = n.data[i]; continue; }
        const top = Math.round(rects[0].top);
        if (lastTop === null || top > lastTop + 2) {
          if (lastTop !== null) before.push(prev);
          lines++;
          lastTop = top;
        }
        prev = n.data[i];
      }
    }
    return { lines, before };
  });
}
const WORD_END = /[\s\-,)–]/;

const TOOLBAR = '.bar:has([aria-label="Menu"])';

/** Toolbar buttons that lie over one another. */
async function overlaps(page: Page): Promise<string[]> {
  return page.locator(TOOLBAR).evaluate((bar) => {
    const bs = [...bar.querySelectorAll<HTMLElement>(':scope > div > button, :scope > div > .wrap > button, :scope > div > div > button, :scope button.round, :scope a.corner')]
      .filter((b, i, all) => all.indexOf(b) === i && b.getBoundingClientRect().width > 0 && !b.closest('[role="menu"], .sheet, .results'));
    const out: string[] = [];
    for (let i = 0; i < bs.length; i++)
      for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i].getBoundingClientRect();
        const b = bs[j].getBoundingClientRect();
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5)
          out.push(`${bs[i].getAttribute('aria-label')} / ${bs[j].getAttribute('aria-label')}`);
      }
    return out;
  });
}
const SHEET = 'aside.sheet';

test('home: the toolbar, the folded sheet and the choices hold', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await shot(page, testInfo, 'home-folded');
  expect(await overflowing(page, TOOLBAR)).toEqual([]);
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await short(page, `${TOOLBAR}, ${SHEET}`)).toEqual([]);
  // The choices are still in sight under the bar. Cape Town has no multi-day hike, and a purpose
  // with nothing in the region is not shown: Day hikes, Scrambles and Explore.
  const choices = page.getByRole('group', { name: 'What are you here for?' }).getByRole('button');
  await expect(choices).toHaveCount(3);
  for (const c of await choices.all()) await expect(c).toBeInViewport();
});

// Three choices in Cape Town, all four in the Winelands: each card holds its own words at every size.
for (const [region, count] of [['cape-town', 3], ['cape-winelands', 4]] as const) {
  test(`home: each of the ${count} choices keeps its words inside its card at 320 and 360 px`, { tag: count === 4 ? ['@core'] : [] }, async ({ page }, testInfo) => {
    await largerText(page, region);
    await mapReady(page);
    const cards = page.getByRole('group', { name: 'What are you here for?' });
    await expect(cards.getByRole('button', { name: /^Scrambles, \d+ routes?$/ })).toBeVisible();
    await expect(cards.getByRole('button')).toHaveCount(count);
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 740 });
      for (const [scale, font] of [['1', '100%'], ['1.25', '100%'], ['1', '130%'], ['1.25', '130%']]) {
        const size = `${width} px, Larger text ${scale === '1' ? 'off' : 'on'}, font ${font}`;
        // As the setting and the phone do it.
        await page.evaluate((s) => document.documentElement.style.setProperty('--ks-text-scale', s), scale);
        await page.addStyleTag({ content: `html { font-size: ${font}; }` });
        await shot(page, testInfo, `choices-${count}-${size}`);
        const out = await cards.evaluate((root) => {
          const range = document.createRange();
          return [...root.querySelectorAll('button')].flatMap((card) => {
            const c = card.getBoundingClientRect();
            return [...card.querySelectorAll('svg, .label, .n')].flatMap((el) => {
              range.selectNodeContents(el);
              const r = (el.matches('svg') ? el : range).getBoundingClientRect();
              const inside = r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom;
              return inside ? [] : [`${el.textContent || 'icon'}: ${r.left.toFixed(0)}-${r.right.toFixed(0)} in ${c.left.toFixed(0)}-${c.right.toFixed(0)}`];
            });
          });
        });
        expect(out, size).toEqual([]);
        expect(await overflowing(page, '.cards'), size).toEqual([]);
        for (const label of await cards.locator('.label').all())
          for (const ch of (await lineBreaks(page, label)).before) expect(ch, size).toMatch(WORD_END);
        for (const card of await cards.getByRole('button').all()) await expect(card, size).toBeInViewport();
      }
    }
  });
}

test('home: the open sheet and its list hold', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('button', { name: 'Show Hiking areas' }).click();
  await expect(page.getByRole('heading', { name: 'Hiking areas' })).toBeVisible();
  await shot(page, testInfo, 'home-open');
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await short(page, SHEET)).toEqual([]);
});

test('home: Day hikes chip, its length buttons and its list hold', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name: /^Day hikes/ }).click();
  await expect(page.getByRole('button', { name: 'Leave Day hikes, show everything' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Line length' })).toBeVisible();
  await page.getByRole('group', { name: 'Line length' }).getByRole('button', { name: '2–5 km' }).click();
  await expect(page.getByText(/no measured length/)).toBeVisible();
  await shot(page, testInfo, 'home-day-hikes');
  expect(await overflowing(page, TOOLBAR)).toEqual([]);
  expect(await overflowing(page, SHEET)).toEqual([]);
  expect(await overflowing(page, '.purpose-chip')).toEqual([]);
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
  expect(await overflowing(page, '.purpose-chip')).toEqual([]);
  expect(await short(page, `${TOOLBAR}, ${SHEET}, .purpose-chip`)).toEqual([]);
});

test('a route row with a title of 60+ characters wraps whole words', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name: /^Scrambles/ }).click();
  await expect(page.getByRole('button', { name: 'Leave Scrambles, show everything' })).toBeVisible();
  const show = page.locator(`${SHEET} > button.bar[aria-expanded="false"]`);
  if (await show.isVisible()) await show.click();
  const row = page.getByTestId('route-link').filter({ hasText: ROW_TITLE }).first();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeVisible();
  const title = row.locator('.title').first();
  await title.evaluate((el, t) => { el.textContent = t; }, LONG_ROW_TITLE);
  await expect(title).toHaveText(LONG_ROW_TITLE);
  await shot(page, testInfo, 'route-row-long-title');
  const { lines, before } = await lineBreaks(page, title);
  expect(lines).toBeGreaterThanOrEqual(2);
  for (const ch of before) expect(ch).toMatch(WORD_END);
  expect(await title.evaluate((el) => getComputedStyle(el).textOverflow)).not.toBe('ellipsis');
  expect(await overflowing(page, SHEET)).toEqual([]);
});

test('the Layers popover holds', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('button', { name: 'Layers' }).click();
  await shot(page, testInfo, 'layers');
  expect(await overflowing(page, TOOLBAR)).toEqual([]);
  expect(await short(page, TOOLBAR)).toEqual([]);
  // A choice of map style is a label round a radio, not a button: it is a finger's height too.
  const labels = await page.locator(`${TOOLBAR} .style label`).evaluateAll((ls) => ls.map((l) => l.getBoundingClientRect().height));
  expect(labels.length).toBeGreaterThan(0);
  for (const h of labels) expect(h).toBeGreaterThanOrEqual(44);
});

test('home: the menu holds', async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await shot(page, testInfo, 'menu');
  // The open menu reaches the right edge, where Layers is: it lies over it.
  const under = await page.getByRole('button', { name: 'Layers' }).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 4, r.top + r.height / 2);
    return !!at?.closest('.pop.menu');
  });
  expect(under).toBe(true);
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
  for (const ch of (await lineBreaks(page, h1)).before) expect(ch).toMatch(WORD_END);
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
  for (const h of await page.locator('.ks-choice label').evaluateAll((ls) => ls.map((l) => l.getBoundingClientRect().height)))
    expect(h).toBeGreaterThanOrEqual(44 - 0.5);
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
    Math.max(...[...bar.querySelectorAll('button, a.corner')].map((b) => b.getBoundingClientRect().right))
  );
  expect(right).toBeLessThanOrEqual(360);
  expect(await overlaps(page)).toEqual([]);
  const choices = page.getByRole('group', { name: 'What are you here for?' }).getByRole('button');
  for (const c of await choices.all()) await expect(c).toBeInViewport();
});

// Every region's name, whole, in the toolbar: at the usual size, with Larger text, and with the
// phone's own large font as well. A long name takes two lines, broken between words.
for (const [id, label] of REGIONS) {
  for (const size of ['usual', 'larger', 'larger+130%'] as const) {
    test(`the toolbar holds ${label} at the ${size} size`, async ({ page }, testInfo) => {
      await largerText(page, id, size !== 'usual');
      await page.goto('');
      const chip = page.getByRole('button', { name: `Region: ${label}` });
      await expect(chip).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale')))
        .toBe(size === 'usual' ? '1' : '1.25');
      if (size === 'larger+130%') await page.addStyleTag({ content: 'html { font-size: 130%; }' });
      await testInfo.attach(`toolbar-${id}-${size}`, { body: await page.locator(TOOLBAR).screenshot(), contentType: 'image/png' });
      expect(await overflowing(page, TOOLBAR)).toEqual([]);
      expect(await short(page, TOOLBAR)).toEqual([]);
      for (const ch of (await lineBreaks(page, chip.locator('.rn'))).before) expect(ch).toMatch(WORD_END);
      const right = await page.locator(TOOLBAR).evaluate((bar) =>
        Math.max(...[...bar.querySelectorAll('button, a.corner')].map((b) => b.getBoundingClientRect().right))
      );
      expect(right).toBeLessThanOrEqual(360);
      expect(await overlaps(page)).toEqual([]);
      // The round buttons keep their size: only the region's name gives way.
      const widths = await page.locator(`${TOOLBAR} button.round`).evaluateAll((bs) => bs.filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.getBoundingClientRect().width));
      for (const w of widths) expect(w).toBeGreaterThanOrEqual(44 - 0.5);
    });
  }
}

/** The Layers popover's box, which must lie within the screen's width. */
async function layersBox(page: Page): Promise<{ left: number; right: number }> {
  await page.getByRole('button', { name: 'Layers' }).click();
  const sheet = page.locator(`${TOOLBAR} .layers .sheet`);
  await expect(sheet).toBeVisible();
  return sheet.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right };
  });
}

for (const size of ['usual', 'larger+130%'] as const) {
  test(`the Layers popover is wholly on screen at the ${size} size`, async ({ page }, testInfo) => {
    await largerText(page, 'cape-town', size !== 'usual');
    await page.goto('');
    // Not the text scale alone: it is set before the page is hydrated, and a tap then is lost.
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale')), { timeout: 15_000 })
      .toBe(size === 'usual' ? '1' : '1.25');
    if (size !== 'usual') await page.addStyleTag({ content: 'html { font-size: 130%; }' });
    const box = await layersBox(page);
    await shot(page, testInfo, `layers-${size}`);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(360);
  });
}

// A short walk to follow, so the guide strip is up under the toolbar: in the region with the longest name.
const WALK = 'Graskop to the Pinnacle and back along the escarpment edge on a winter Saturday';
const GPX = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>${WALK}</name><trkseg>
    <trkpt lat="-24.9300" lon="30.8400"><ele>1450</ele></trkpt>
    <trkpt lat="-24.9100" lon="30.8600"><ele>1500</ele></trkpt>
  </trkseg></trk>
</gpx>`;

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
async function box(el: Locator): Promise<Box> {
  const b = await el.boundingBox();
  expect(b).not.toBeNull();
  return b!;
}

/**
 * In the Android app Mark and Record stand over Locate, as tall as it each: the website has only
 * Locate, so `n` more buttons stand in for them.
 */
async function addButtons(page: Page, n: number): Promise<void> {
  await page.locator('.locate-slot').evaluate((el, n) => {
    for (let i = 0; i < n; i++) {
      const b = document.createElement('button');
      b.style.cssText = 'width: 48px; height: 48px; flex: none; border: 0; border-radius: 50%';
      el.prepend(b);
    }
  }, n);
}

/** The map open and ready, guiding to a point 3 km from the phone. */
async function guiding(context: BrowserContext, page: Page): Promise<void> {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -24.93, longitude: 30.84, accuracy: 8 });
  await largerText(page, 'mpumalanga-escarpment');
  await page.addInitScript(() =>
    localStorage.setItem('kaapspoor.guidance', JSON.stringify({ kind: 'point', name: 'The Pinnacle, on the edge of the escarpment north of Graskop', lon: 30.86, lat: -24.91 }))
  );
  await mapReady(page);
}

test.describe('a phone on its side', () => {
  test.use({ viewport: { width: 740, height: 360 } });

  test('with the sheet open, Layers is beside Friends, clear of Locate, and its list ends on screen', { tag: '@core' }, async ({ page }, testInfo) => {
    await largerText(page, 'mpumalanga-escarpment');
    await mapReady(page);
    await page.getByRole('button', { name: 'Show Routes' }).click();
    await expect(page.getByRole('button', { name: 'Hide Routes' })).toBeVisible();
    const layers = page.getByRole('button', { name: 'Layers' });
    const friends = page.getByRole('link', { name: 'Friends' });
    await expect.poll(async () => (await box(layers)).y).toBe((await box(friends)).y);
    await shot(page, testInfo, 'landscape-sheet-open');
    const [l, f] = [await box(layers), await box(friends)];
    expect(l.x + l.width).toBeLessThanOrEqual(f.x);
    expect(apart(l, await box(page.locator('.locate-slot')))).toBe(true);
    const search = await box(page.getByRole('button', { name: 'Search' }));
    expect(search.x + search.width).toBeLessThanOrEqual(l.x);
    expect(await overflowing(page, TOOLBAR)).toEqual([]);
    await layers.click();
    const list = await box(page.locator(`${TOOLBAR} .layers .sheet`));
    expect(list.x).toBeGreaterThanOrEqual(0);
    expect(list.x + list.width).toBeLessThanOrEqual(740);
    expect(list.y + list.height).toBeLessThanOrEqual(360);
    const done = page.getByRole('button', { name: 'Done' });
    await done.scrollIntoViewIfNeeded();
    await expect(done).toBeInViewport({ ratio: 1 });
    await shot(page, testInfo, 'landscape-list');
    await done.click();
    await expect(done).toHaveCount(0);
  });
});

test.describe('the narrowest phone', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('while guiding with Larger text, the bar fits, and Stop guiding and Layers can both be tapped', { tag: '@core' }, async ({ page }, testInfo) => {
    await largerText(page, 'mpumalanga-escarpment');
    await page.goto('tracks');
    // The page is ready (hydrated) once it says there are no tracks; a file set before then is lost.
    await expect(page.getByText('No tracks yet. Record a hike or import a GPX file.')).toBeVisible();
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Follow this track' }).click();
    const stop = page.getByRole('button', { name: 'Stop guiding' });
    const layers = page.getByRole('button', { name: 'Layers' });
    await expect(stop).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale'))).toBe('1.25');
    await shot(page, testInfo, 'guiding-320');

    await test.step('the menu, the region, search and Friends share one row, whole', async () => {
      const row = [
        page.getByRole('button', { name: 'Menu' }),
        page.getByRole('button', { name: 'Region: Mpumalanga Escarpment' }),
        page.getByRole('button', { name: 'Search' }),
        page.getByRole('link', { name: 'Friends' })
      ];
      const boxes = await Promise.all(row.map(box));
      for (const [i, b] of boxes.entries()) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(320);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.y).toBeCloseTo(boxes[0].y, 0);
        if (i) expect(b.x).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width);
      }
      expect(await overflowing(page, TOOLBAR)).toEqual([]);
    });

    await test.step("the track's name is whole, on as many lines as it needs", async () => {
      const { lines, before } = await lineBreaks(page, page.locator('.strip .name'));
      expect(lines).toBeGreaterThanOrEqual(2);
      for (const ch of before) expect(ch).toMatch(WORD_END);
      expect(await overflowing(page, '.strip')).toEqual([]);
    });

    await test.step("Layers is clear of the strip, also with the phone's own large font", async () => {
      for (const font of ['100%', '130%']) {
        await page.addStyleTag({ content: `html { font-size: ${font}; }` });
        const strip = page.locator('.strip');
        await expect.poll(async () => apart(await box(layers), await box(strip))).toBe(true);
        expect(apart(await box(layers), await box(stop))).toBe(true);
        // Stop guiding is a finger's size, out to 22px each way from its middle.
        const reach = await stop.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          return [[-21.5, 0], [21.5, 0], [0, -21.5], [0, 21.5]].map(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)));
        });
        expect(reach).toEqual([true, true, true, true]);
        await shot(page, testInfo, `guiding-320-font-${font}`);
      }
      await page.addStyleTag({ content: 'html { font-size: 100%; }' });
    });

    await test.step('the Layers list ends on screen, and its Done closes it', async () => {
      await layers.click();
      const list = await box(page.locator(`${TOOLBAR} .layers .sheet`));
      expect(list.y + list.height).toBeLessThanOrEqual(640);
      const done = page.getByRole('button', { name: 'Done' });
      await done.scrollIntoViewIfNeeded();
      await expect(done).toBeInViewport({ ratio: 1 });
      await shot(page, testInfo, 'guiding-320-layers');
      await done.click();
      await expect(done).toHaveCount(0);
    });

    await stop.click();
    await expect(stop).toHaveCount(0);
    // With no strip, Layers comes back up to just under the corner.
    const corner = await box(page.getByRole('link', { name: 'Friends' }));
    await expect.poll(async () => (await box(layers)).y - (corner.y + corner.height)).toBeLessThanOrEqual(8.5);
  });

  for (const [where, extra] of [['on the website', 0], ['with the three buttons of the app', 2]] as const) {
    test(`while guiding, Layers, the strip and the bottom right buttons keep clear of one another ${where}`, async ({ context, page }, testInfo) => {
      await guiding(context, page);
      await addButtons(page, extra);
      const layers = page.getByRole('button', { name: 'Layers' });
      const stop = page.getByRole('button', { name: 'Stop guiding' });
      const buttons = page.locator('.locate-slot').getByRole('button');
      await expect(buttons).toHaveCount(1 + extra);
      const clash = async () => {
        const all = await Promise.all([box(layers), box(page.locator('.strip')), ...(await buttons.all()).map(box)]);
        const out: string[] = [];
        all.forEach((a, i) => all.slice(i + 1).forEach((b, j) => { if (!apart(a, b)) out.push(`${i} / ${i + 1 + j}`); }));
        return out;
      };
      await expect.poll(clash).toEqual([]);
      await shot(page, testInfo, `guiding-buttons-${extra}`);
      // Only the short map narrows the strip.
      const strip = await box(page.locator('.strip'));
      if (extra) expect(strip.x + strip.width).toBeLessThan((await box(layers)).x);
      else expect(strip.width).toBeGreaterThan(300);
      await layers.click();
      await expect(page.getByRole('switch', { name: '3D terrain' })).toBeVisible();
      await layers.click();
      await stop.click();
      await expect(stop).toHaveCount(0);
    });
  }

  test('with the buttons of the app and the sheet open there is no room for Layers, and lowering the sheet brings it back', { tag: '@core' }, async ({ context, page }, testInfo) => {
    await guiding(context, page);
    await addButtons(page, 2);
    const layers = page.getByRole('button', { name: 'Layers' });
    const terrain = page.getByRole('switch', { name: '3D terrain' });
    await expect(layers).toBeVisible();
    await page.getByRole('button', { name: 'Show Routes' }).click();
    await expect(layers).toHaveCount(0);
    await shot(page, testInfo, 'no-room');
    // The strip leaves the buttons in sight, and the corner, which stays, is clear of them too.
    const strip = page.locator('.strip');
    for (const b of await page.locator('.locate-slot').getByRole('button').all())
      await expect.poll(async () => apart(await box(strip), await box(b))).toBe(true);
    expect(apart(await box(page.getByRole('link', { name: 'Friends' })), await box(page.locator('.locate-slot')))).toBe(true);
    await page.getByRole('button', { name: 'Hide Routes' }).click();
    await layers.click();
    await expect(terrain).toBeVisible();
  });

  // In the app the status bar's height reaches the page after the map is up, and changes as the phone turns.
  test('a status bar that comes or goes over the map moves Layers with the room it leaves', { tag: '@core' }, async ({ context, page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await largerText(page, 'mpumalanga-escarpment');
    await mapReady(page);
    await addButtons(page, 2);
    await page.getByRole('button', { name: 'Show Routes' }).click();
    const layers = page.getByRole('button', { name: 'Layers' });
    const friends = page.getByRole('link', { name: 'Friends' });
    const buttons = page.locator('.locate-slot');
    const cdp = await context.newCDPSession(page);
    const statusBar = (top: number) => cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top } });

    // Room beneath the corner, with the sheet open and no status bar. Layers there needs the buttons to
    // start at 8 + 48 + 8 + 44 + 8 = 116 px or more from the top, and at 148 under a status bar of 32. Between
    // 148 and 180, a map 32 shorter has them at 116 or more still, but not at 148: only the bar takes the room.
    await expect.poll(async () => (await box(buttons)).y).toBeLessThan(180);
    expect((await box(buttons)).y).toBeGreaterThanOrEqual(148);
    expect((await box(layers)).y).toBeGreaterThan((await box(friends)).y + 48);
    // One above the other, on one centre line.
    const middle = (b: Box) => b.x + b.width / 2;
    expect(middle(await box(layers))).toBeCloseTo(middle(await box(friends)), 1);
    const top = (await box(friends)).y;
    // The map alone, that much shorter, would still hold it: the bar coming down is what uses up the room.
    await statusBar(32);
    await expect.poll(async () => (await box(friends)).y).toBeGreaterThanOrEqual(top + 32);
    await expect(layers).toHaveCount(0);
    await shot(page, testInfo, 'status-bar');
    await statusBar(0);
    await expect(layers).toBeVisible();
    expect(apart(await box(layers), await box(buttons))).toBe(true);
  });

  test('a look at the whole map during a hike has Layers, clear of the hike strip, and nothing of Friends', { tag: '@core' }, async ({ context, page }, testInfo) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: -24.93, longitude: 30.84, accuracy: 8 });
    await largerText(page, 'mpumalanga-escarpment');
    await mapReady(page);
    const friends = page.getByRole('link', { name: /^Friends/ });
    const layers = page.getByRole('button', { name: 'Layers' });
    await expect(friends).toBeVisible();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
    const strip = page.getByTestId('hike-strip');
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await expect(friends).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'Whole map' }).click();
    await expect(layers).toBeVisible();
    await expect(friends).toHaveCount(0);
    await shot(page, testInfo, 'peek-320');
    expect(apart(await box(layers), await box(strip))).toBe(true);
    await layers.click();
    await expect(page.getByRole('switch', { name: '3D terrain' })).toBeVisible();
  });
});

// Hiking mode's bar and strip, among the huts on the Back Table: three landmarks to list, with long names.
for (const width of [320, 360]) {
  for (const larger of [false, true]) {
    const tag = width === 320 && larger ? ['@core'] : [];
    test(`hiking mode at ${width} px${larger ? ' with Larger text' : ''}: Emergency is one whole word, and no dot hangs at a line's end`, { tag }, async ({ context, page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 740 });
      await context.grantPermissions(['geolocation']);
      await context.setGeolocation({ latitude: -33.9735, longitude: 18.399, accuracy: 8 });
      await largerText(page, 'cape-town', larger);
      await page.goto('');
      await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
      const strip = page.getByTestId('hike-strip');
      await expect(strip).toBeVisible({ timeout: 30_000 });
      // The walk counts from the first fix after its start.
      await context.setGeolocation({ latitude: -33.97351, longitude: 18.399, accuracy: 8 });
      await expect(strip.getByRole('button')).toHaveCount(3, { timeout: 15_000 });
      await expect(strip.getByRole('status')).toHaveText(/ done · /);
      const bar = page.getByRole('navigation', { name: 'Hike' });

      for (const font of ['100%', '130%']) {
        await page.addStyleTag({ content: `html { font-size: ${font}; }` });
        for (const [name, other] of [['Whole map', 'Back to hike'], ['Back to hike', 'Whole map']]) {
          await expect(bar.getByRole('button', { name })).toBeVisible();
          await shot(page, testInfo, `hike-${width}-${larger ? 'larger' : 'usual'}-${font}-${name}`);
          await barHolds(page, bar, width);
          expect(await hangingDots(strip)).toEqual([]);
          expect(await overflowing(page, '[data-testid="hike-strip"]')).toEqual([]);
          await bar.getByRole('button', { name }).click();
          await expect(bar.getByRole('button', { name: other })).toBeVisible();
        }
      }
    });
  }
}

/** Hiking mode's bar: Emergency on one line, no word of the others cut, all of them on screen, apart and a finger's size. */
async function barHolds(page: Page, bar: Locator, width: number): Promise<void> {
  const buttons = [/^End hike$/, /^Mark this spot$/, /^(Whole map|Back to hike)$/, /^Emergency$/].map((name) => bar.getByRole('button', { name }));
  await expect(bar.getByRole('button')).toHaveCount(buttons.length);
  const sos = buttons[3];
  const text = await sos.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const cs = getComputedStyle(el);
    return {
      lines: Math.round(range.getBoundingClientRect().height / parseFloat(cs.lineHeight)),
      fits: el.scrollWidth <= el.clientWidth,
      size: parseFloat(cs.fontSize)
    };
  });
  expect(text).toEqual({ lines: 1, fits: true, size: expect.any(Number) });
  expect(text.size).toBeGreaterThanOrEqual(16);
  expect((await lineBreaks(page, sos)).lines).toBe(1);
  const boxes = await Promise.all(buttons.map(box));
  for (const [i, b] of boxes.entries()) {
    for (const ch of (await lineBreaks(page, buttons[i])).before) expect(ch).toMatch(WORD_END);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(width);
    expect(b.y + b.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    for (const other of boxes.slice(i + 1)) expect(apart(b, other)).toBe(true);
  }
  expect(await overflowing(page, 'nav[aria-label="Hike"]')).toEqual([]);
}

/** The strip's separator dots in sight that lack a figure on either side of them on their own line. */
async function hangingDots(strip: Locator): Promise<string[]> {
  return strip.evaluate((root) => {
    type Ch = { ch: string; left: number; right: number; mid: number };
    const chars: Ch[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      for (let i = 0; i < n.length; i++) {
        if (!n.data[i].trim()) continue;
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const r = range.getBoundingClientRect();
        // Cut away by a list that hides what is over 4px left of its edge: not in sight.
        const list = n.parentElement!.closest<HTMLElement>('.figures');
        if (list && getComputedStyle(list).clipPath !== 'none' && r.right <= list.getBoundingClientRect().left - 3.5) continue;
        chars.push({ ch: n.data[i], left: r.left, right: r.right, mid: (r.top + r.bottom) / 2 });
      }
    }
    const dots = chars.filter((c) => c.ch === '·');
    const beside = (d: Ch, c: Ch) => c.ch !== '·' && Math.abs(c.mid - d.mid) < 6;
    return dots
      .filter((d) => !chars.some((c) => beside(d, c) && c.right <= d.left + 1) || !chars.some((c) => beside(d, c) && c.left >= d.right - 1))
      .map((d) => `dot at ${Math.round(d.left)}, ${Math.round(d.mid)}`);
  });
}

test("a route's overview beside the map: the guide's summary wraps, and its figures fit", async ({ page }, testInfo) => {
  await largerText(page);
  await mapReady(page);
  await page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name: /^Scrambles/ }).click();
  await expect(page.getByRole('button', { name: 'Leave Scrambles, show everything' })).toBeVisible();
  const show = page.locator(`${SHEET} > button.bar[aria-expanded="false"]`);
  if (await show.isVisible()) await show.click();
  await page.getByTestId('route-link').filter({ hasText: ROW_TITLE }).first().click();
  await expect(page.getByTestId('preview-body')).toBeVisible();
  // The preview is the card's shape (CardBody, short): the guide's summary in a few lines, then its
  // figures as chips. The long time and height-gain sentences are the route page's now.
  const summary = page.getByTestId('preview-body').locator('p.summary');
  await expect(summary).toBeVisible();
  await expect(page.getByTestId('preview-body').locator('.chips li').first()).toBeVisible();
  await summary.scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'route-overview');
  expect(await summary.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('normal');
  const { lines, before } = await lineBreaks(page, summary);
  expect(lines).toBeGreaterThanOrEqual(2);
  for (const ch of before) expect(ch).toMatch(WORD_END);
  expect(await overflowing(page, SHEET)).toEqual([]);
});
