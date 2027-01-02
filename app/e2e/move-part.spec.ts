import { gunzipSync } from 'node:zlib';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { keepingAccount } from './account';
import { ME, ownHike } from './friends-fixtures';
import { fromBefore, keepLines, stored } from './helpers';

/** Moving where a hike starts and ends on its recording, by keys, by mouse and by finger. */

test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'Africa/Johannesburg' });

type Pt = [lon: number, lat: number, height: number, at: number];
const START = Date.parse('2026-12-01T06:00:00Z');
const MINUTE = 60_000;
const at = (minute: number) => new Date(START + minute * MINUTE).toISOString();
const HIKE = '00000000-0000-4000-8000-0000000000d1';
const LINE = '00000000-0000-4000-8000-0000000000d2';

/** Up Platteklip Gorge, `i` of `n` steps of the way, with the path's bends. */
const gorge = (i: number, n: number): [number, number, number] => [18.4155 - (i / n) * 0.006 + 0.0006 * Math.sin((i / n) * 12), -33.9515 - (i / n) * 0.0125, 380 + Math.round((i / n) * 620)];
/** A point a minute for two hours. */
const UP: Pt[] = Array.from({ length: 121 }, (_, i) => [...gorge(i, 120), START + i * MINUTE]);
/** The same, up for an hour and back by the way it came. */
const LOOP: Pt[] = Array.from({ length: 121 }, (_, i) => [...gorge(Math.min(i, 120 - i), 60), START + i * MINUTE]);

interface Of { segments?: Pt[][]; hike?: Record<string, unknown>; part?: { from: number | null; to: number | null; movedAt: number }; line?: Record<string, unknown> }
function kept({ segments = [UP], hike = {}, part, line: more }: Of = {}) {
  const all = segments.flat();
  const [lons, lats] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const line = {
    id: LINE, name: 'Recording', source: 'recorded', segments, startedAt: part?.from ?? START, endedAt: part?.to ?? all.at(-1)![3], distanceM: 1700, ascentM: 620, movingS: 7000,
    heightsFrom: 'map', terrain: 2, measuredOn: 100, part, bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], ...more
  };
  const every = Math.ceil(all.length / 100);
  return [[line], [{
    id: HIKE, title: 'Platteklip Gorge', lineId: LINE, date: '2026-12-01', startedAt: new Date(line.startedAt).toISOString(), finishedAt: new Date(line.endedAt).toISOString(),
    summary: {
      version: 1, planned: null, pace: null, passed: [], routeLine: null, profile: null, actual: { elapsedS: (line.endedAt - line.startedAt) / 1000, stoppedS: 0 },
      shape: [all.filter((_, i) => i % every === 0).map((p) => [p[0], p[1]])], ...(part && { part: { from: part.from, to: part.to } })
    }, ...hike
  }]] as [Record<string, unknown>[], Record<string, unknown>[]];
}

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('form', { name: 'Move start or end' });
const slider = (page: Page, name: 'Start' | 'End') => form(page).getByRole('slider', { name, exact: true });
const value = async (page: Page, name: 'Start' | 'End') => Number(await slider(page, name).getAttribute('aria-valuenow')) / 60;
const figure = (root: Page | Locator, label: string) => root.locator('.chips li').filter({ hasText: label });
const graph = (page: Page) => page.getByTestId('part-graph');
const knob = (page: Page, id: 'start' | 'end') => form(page).locator(`[data-handle="${id}"]`);
const formMap = (page: Page) => form(page).getByTestId('locator-map');
const pageMap = (page: Page) => page.locator('.map').getByTestId('locator-map');

/** The hike's page, on a device that has the hike and its recording. */
async function open(page: Page, of: Of = {}): Promise<void> {
  await page.goto('hikes');
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await keepLines(page, ...kept(of));
  await page.goto(`hike?id=${HIKE}`);
  await expect(button(page, 'Move start or end')).toBeVisible();
}
async function openForm(page: Page, of: Of = {}): Promise<void> {
  await open(page, of);
  await button(page, 'Move start or end').click();
  await expect(graph(page)).toBeVisible();
}

type Held = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
/** How long the hike's line is on a map, in points; null until it is drawn. */
const pointsOn = (map: Locator) => map.evaluate((el: Held) => {
  const source = el.__maplibreMap?.getSource('summary-track');
  const data = (source?.serialize() as { data?: GeoJSON.Feature<GeoJSON.MultiLineString> } | undefined)?.data;
  return data ? data.geometry.coordinates.flat().length : null;
});
/** Waits until a map has all it asked for. */
const settled = (map: Locator) => expect.poll(() => map.evaluate((el: Held) => !!el.__maplibreMap?.loaded()), { timeout: 30_000 }).toBe(true);
/** Takes a map closer, for which it has to fetch tiles, and says how many things of the country itself it then draws, and what went wrong. */
const closer = (map: Locator) => map.evaluate((el: Held) => new Promise<{ drawn: number; errors: string[] }>((done) => {
  const m = el.__maplibreMap!;
  const errors: string[] = [];
  m.on('error', (e) => errors.push(String(e.error)));
  m.once('idle', () => done({ drawn: m.queryRenderedFeatures().filter((f) => !f.source.startsWith('summary-')).length, errors }));
  m.jumpTo({ zoom: m.getZoom() + 1.6 });
}));

const middle = async (of: Locator) => {
  const b = (await of.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
type Finger = { x: number; y: number; id: number };
/** Real touches, as the browser has them from a screen. */
async function touch(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: Finger[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
}

test('the end of a hike is moved, and its line, figures and time are of what is left', { tag: '@core' }, async ({ page }) => {
  const account = await keepingAccount(page);
  await open(page, { hike: { owner: ME.id, pending: true } });
  // The recording goes to the account first, whole.
  await expect.poll(() => account.hikes.get(HIKE)?.line ?? null, { timeout: 20_000 }).not.toBeNull();
  const file = JSON.parse(gunzipSync(account.files.get(LINE)!).toString()) as { segments: Pt[][] };
  expect(file.segments.flat()).toHaveLength(121);
  const wholeKm = parseFloat((await figure(page, 'Distance').textContent())!.replace(/[^\d.]/g, ''));
  await button(page, 'Move start or end').click();
  await expect(slider(page, 'End')).toHaveAttribute('aria-valuetext', /^10:00, .+ along$/);
  await expect(figure(form(page), 'Time')).toContainText(/2 h$/);
  await expect(button(form(page), 'Save')).toBeDisabled();
  await slider(page, 'End').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('PageDown');
  await expect(slider(page, 'End')).toHaveAttribute('aria-valuetext', /^09:30, /);
  await expect(figure(form(page), 'Time')).toContainText(/1 h 30$/);
  const sent = account.hikePuts.length;
  await button(form(page), 'Save').click();
  await expect(form(page)).toBeHidden();

  const says = async () => {
    await expect(figure(page, 'Time')).toContainText(/1 h 30$/);
    const km = parseFloat((await figure(page, 'Distance').textContent())!.replace(/[^\d.]/g, ''));
    expect(km).toBeLessThan(wholeKm);
  };
  await says();
  await expect.poll(() => account.hikePuts.length, { timeout: 20_000 }).toBeGreaterThan(sent);
  const line = account.hikePuts.at(-1)!.line as unknown as { part: { from: string | null; to: string }; line: number[][][] };
  expect(line.part).toMatchObject({ from: null, to: '2026-12-01T07:30:00.000Z' });
  const last = line.line.at(-1)!.at(-1)!;
  expect(last[0]).toBeCloseTo(UP[90][0], 5);
  expect(last[1]).toBeCloseTo(UP[90][1], 5);

  await page.reload();
  await says();
  const [points] = await stored<{ segments: Pt[][] }>(page, 'points');
  expect(points.segments.flat()).toHaveLength(121);
  // Opened again, the handles are at the marks.
  await button(page, 'Move start or end').click();
  await expect(slider(page, 'End')).toHaveAttribute('aria-valuetext', /^09:30, /);
  await page.goto('hikes');
  await expect(page.getByTestId('hike-row')).toContainText('1 h 30');
});

test.describe('by finger', () => {
  test.use({ isMobile: true, hasTouch: true });

  test('a handle is dragged on the graph and on the map', async ({ page }) => {
    await openForm(page);
    const finger = await touch(page);
    await graph(page).scrollIntoViewIfNeeded();
    const wide = (await graph(page).boundingBox())!.width;
    let from = await middle(slider(page, 'End'));
    await finger('touchStart', { ...from, id: 0 });
    for (let i = 1; i <= 10; i++) await finger('touchMove', { x: from.x - (wide / 40) * i, y: from.y, id: 0 });
    await finger('touchEnd');
    // A quarter of the way back.
    await expect.poll(() => value(page, 'End')).toBeGreaterThan(80);
    expect(await value(page, 'End')).toBeLessThan(100);
    await expect(button(form(page), 'Save')).toBeEnabled();

    await knob(page, 'start').scrollIntoViewIfNeeded();
    await settled(formMap(page));
    from = await middle(knob(page, 'start'));
    const to = await middle(knob(page, 'end'));
    const end = await value(page, 'End');
    await finger('touchStart', { ...from, id: 0 });
    // Half of the way to the other handle: from the one's tip to the other's, each 22 px from its middle.
    for (let i = 1; i <= 10; i++) await finger('touchMove', { x: from.x + ((to.x - from.x - 44) / 20) * i, y: from.y + ((to.y - from.y) / 20) * i, id: 0 });
    await finger('touchEnd');
    await expect.poll(() => value(page, 'Start')).toBeGreaterThan(end / 4);
    expect(await value(page, 'Start')).toBeLessThan((end * 3) / 4);
    expect(await value(page, 'End')).toBe(end);
    // The line on the map is what is between them.
    await expect.poll(() => pointsOn(formMap(page))).toBe(end - (await value(page, 'Start')) + 1);
  });

  test('a second finger takes no handle over, on the graph or on the map', async ({ page }) => {
    await openForm(page);
    const finger = await touch(page);
    const knobs = [knob(page, 'start'), knob(page, 'end')];
    for (const [start, end] of [[slider(page, 'Start'), slider(page, 'End')], knobs]) {
      await end.scrollIntoViewIfNeeded();
      const [s, e] = [await middle(start), await middle(end)];
      const was = await value(page, 'End');
      await finger('touchStart', { ...e, id: 0 });
      // Sideways on the graph, where up and down is the page's. On the map the end is at the foot, and the line goes up from it.
      const first = { x: e.x + (start === knobs[0] ? 0 : -30), y: e.y + (start === knobs[0] ? -60 : 0), id: 0 };
      await finger('touchMove', first);
      await finger('touchStart', first, { ...s, id: 1 });
      for (let i = 1; i <= 5; i++) await finger('touchMove', first, { x: s.x + i * 12, y: s.y, id: 1 });
      // The second is lifted, and then the first.
      await finger('touchMove', first);
      await finger('touchEnd');
      await expect.poll(() => value(page, 'End')).toBeLessThan(was);
      expect(await value(page, 'Start')).toBe(0);
    }
  });

  test('a swipe up that starts on the graph scrolls the page and moves no handle, and a tap on a handle moves none', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await openForm(page);
    await graph(page).scrollIntoViewIfNeeded();
    const finger = await touch(page);
    const box = (await graph(page).boundingBox())!;
    const from = { x: box.x + box.width * 0.7, y: box.y + box.height / 2, id: 0 };
    await finger('touchStart', from);
    for (let i = 1; i <= 12; i++) await finger('touchMove', { ...from, x: from.x + i / 2, y: from.y - i * 12 });
    await finger('touchEnd');
    await expect.poll(async () => box.y - (await graph(page).boundingBox())!.y).toBeGreaterThan(50);
    expect([await value(page, 'Start'), await value(page, 'End')]).toEqual([0, 120]);

    for (const handle of [slider(page, 'Start'), slider(page, 'End'), knob(page, 'start'), knob(page, 'end')]) {
      await handle.scrollIntoViewIfNeeded();
      const { x, y } = await middle(handle);
      await page.touchscreen.tap(x + 5, y);
    }
    expect([await value(page, 'Start'), await value(page, 'End')]).toEqual([0, 120]);
    await expect(button(form(page), 'Save')).toBeDisabled();
  });
});

test('with a mouse a handle on the graph goes only after 4 px, and both handles can be taken on a walk that ends where it began', async ({ page }) => {
  await openForm(page, { segments: [LOOP] });
  await settled(formMap(page));
  await graph(page).scrollIntoViewIfNeeded();
  const wide = (await graph(page).boundingBox())!.width;
  let from = await middle(slider(page, 'Start'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 3, from.y);
  expect(await value(page, 'Start')).toBe(0);
  await page.mouse.move(from.x + wide / 6, from.y, { steps: 5 });
  await page.mouse.up();
  const start = await value(page, 'Start');
  expect(start).toBeGreaterThan(12);
  expect(start).toBeLessThan(28);
  await slider(page, 'Start').press('Home');
  expect(await value(page, 'Start')).toBe(0);

  // Both tips are on one point now.
  await knob(page, 'end').scrollIntoViewIfNeeded();
  const top = await formMap(page).evaluate((el: Held, p) => {
    const box = el.getBoundingClientRect();
    const { x, y } = el.__maplibreMap!.project(p as [number, number]);
    return { x: box.x + x, y: box.y + y };
  }, LOOP[30].slice(0, 2));
  for (const id of ['start', 'end'] as const) {
    from = await middle(knob(page, id));
    const tip = from.x + (id === 'start' ? 22 : -22);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + top.x - tip, from.y + top.y - from.y, { steps: 6 });
    await page.mouse.up();
  }
  // Each on its own leg: half-way up, and half-way down.
  await expect.poll(async () => Math.abs((await value(page, 'Start')) - 30)).toBeLessThanOrEqual(3);
  await expect.poll(async () => Math.abs((await value(page, 'End')) - 90)).toBeLessThanOrEqual(3);
});

test("the page's own map keeps its tiles after Cancel and after Save, and then shows the shorter line; the focus goes in and comes back", async ({ page }) => {
  await open(page);
  await settled(pageMap(page));
  const whole = (await pointsOn(pageMap(page)))!;
  await button(page, 'Move start or end').click();
  await expect(form(page).getByText(/^Drag the two handles/)).toBeFocused();
  await settled(formMap(page));
  await button(form(page), 'Cancel').click();
  await expect(button(page, 'Move start or end')).toBeFocused();
  const cancelled = await closer(pageMap(page));
  expect(cancelled.errors).toEqual([]);
  expect(cancelled.drawn).toBeGreaterThan(0);

  await button(page, 'Move start or end').click();
  await slider(page, 'End').press('PageDown');
  await slider(page, 'End').press('PageDown');
  await slider(page, 'End').press('PageDown');
  await slider(page, 'End').press('PageDown');
  await button(form(page), 'Save').click();
  await expect(button(page, 'Move start or end')).toBeFocused();
  await settled(pageMap(page));
  await expect.poll(() => pointsOn(pageMap(page))).toBeLessThan(whole);
  const saved = await closer(pageMap(page));
  expect(saved.errors).toEqual([]);
  expect(saved.drawn).toBeGreaterThan(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`on a phone 320 px wide, ${colorScheme}, nothing goes off the side and all can be tapped`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 320, height: 640 });
    await openForm(page, { line: { refused: 'Nothing of the line is in both parts.' } });
    await expect(page.getByText("This hike's line wasn't sent, because the part you kept on this device and the part kept on another of your devices don't overlap: move its start or end so that they do.")).toBeVisible();
    await settled(formMap(page));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    for (const target of [slider(page, 'Start'), slider(page, 'End'), knob(page, 'start'), knob(page, 'end'), button(form(page), 'Cancel'), button(form(page), 'Save')]) {
      const box = (await target.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    await test.info().attach('form', { body: await form(page).screenshot(), contentType: 'image/png' });
  });
}

for (const [visibility, says] of [['FRIENDS', 'Friends will see the longer line.'], ['PUBLIC', 'Everyone who can see this hike will see the longer line.'], ['PRIVATE', '']] as const) {
  test(`a handle taken out past its mark on a ${visibility} hike says ${says ? 'who will see it' : 'nothing of who sees it'}`, async ({ page }) => {
    await openForm(page, { part: { from: null, to: START + 90 * MINUTE, movedAt: START + 200 * MINUTE }, hike: { visibility, shareConfirmed: true } });
    await expect(slider(page, 'End')).toHaveAttribute('aria-valuetext', /^09:30, /);
    await expect(form(page).getByRole('status')).toHaveText('');
    await slider(page, 'End').press('PageDown');
    await expect(form(page).getByRole('status')).toHaveText('');
    await slider(page, 'End').press('End');
    await expect(button(form(page), 'Save')).toBeEnabled();
    await expect(form(page).getByRole('status')).toHaveText(says);
  });
}

test('a hike cut short of a rest at the end of its recording is made the whole again by dragging its end to the edge', async ({ page }) => {
  // Two hours up, and ten minutes standing at the top: the last places are all as far along.
  const top = UP.at(-1)!;
  const rested: Pt[] = [...UP, ...Array.from({ length: 10 }, (_, i): Pt => [top[0], top[1], top[2], top[3] + (i + 1) * MINUTE])];
  await openForm(page, { segments: [rested], part: { from: null, to: START + 90 * MINUTE, movedAt: START + 200 * MINUTE } });
  await expect(slider(page, 'End')).toHaveAttribute('aria-valuetext', /^09:30, /);
  await graph(page).scrollIntoViewIfNeeded();
  const from = await middle(slider(page, 'End'));
  const box = (await graph(page).boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + ((box.x + box.width + 30 - from.x) / 10) * i, from.y);
  await page.mouse.up();
  // The last place, ten minutes after the first that is as far along: nothing of the recording is left out.
  await expect(slider(page, 'End')).toHaveAttribute('aria-valuetext', /^10:10, /);
  expect(await value(page, 'End')).toBe(130);
  await expect(figure(form(page), 'Time')).toContainText(/2 h 10$/);
  await expect(button(form(page), 'Save')).toBeEnabled();
});

test('where nothing would be left between the handles, Save is off', async ({ page }) => {
  // The recorder stopped between the tenth point and the eleventh: from the one to the other there is no line.
  await openForm(page, { segments: [UP.slice(0, 10), UP.slice(10, 20)] });
  await slider(page, 'End').press('PageDown');
  await expect(button(form(page), 'Save')).toBeEnabled();
  await slider(page, 'End').press('ArrowRight');
  await slider(page, 'Start').press('End');
  expect([await value(page, 'Start'), await value(page, 'End')]).toEqual([9, 10]);
  await expect(button(form(page), 'Save')).toBeDisabled();
  await expect(figure(form(page), 'Distance')).toContainText('—');
});

test('a hike split from its recording by an earlier build is one', async ({ page }) => {
  // The phone as an earlier build left it: the hike ended at 07:30 with no line, and its recording ran on.
  await fromBefore(page, [{ ...kept()[0][0], part: undefined, name: 'Track 1 Dec 2026' }],
    [{ id: HIKE, title: 'Platteklip Gorge', date: '2026-12-01', startedAt: at(0), finishedAt: at(90) }]);
  await page.goto('hikes');
  const rows = page.getByTestId('hike-row');
  await expect(rows.filter({ hasText: 'Platteklip Gorge' })).toContainText('1 h 30');
  await expect(rows).toHaveCount(1);
  await rows.getByRole('link').click();
  await button(page, 'Move start or end').click();
  await expect(slider(page, 'End')).toHaveAttribute('aria-valuetext', /^09:30, /);
  const [points] = await stored<{ segments: Pt[][] }>(page, 'points');
  expect(points.segments.flat()).toHaveLength(121);
});

test('a line held back from a hike shared on another phone says so, and Share its line sends it', async ({ page }) => {
  const account = await keepingAccount(page);
  const shared = { visibility: 'FRIENDS', shareConfirmed: true, hideEnds: false, date: '2026-12-01', startedAt: at(0), finishedAt: at(120), updatedAt: at(300) };
  account.hikes.set(HIKE, { ...ownHike(HIKE, 'Platteklip Gorge', shared), id: HIKE, revision: 1 });
  account.files.set(LINE, Buffer.from('there'));
  await page.goto('hikes');
  await expect(page.getByTestId('hike-row')).toHaveCount(1);
  const [lines, [hike]] = kept({ hike: { ...shared, owner: ME.id, notTaken: 'line', pending: true } });
  const { startedAt, endedAt, bbox } = lines[0];
  await keepLines(page, lines, [{
    ...hike, line: { fileId: LINE, source: 'recorded', startedAt, endedAt, bbox, heightsFrom: 'map', terrain: 2, uploaded: true, untaken: true, held: 'shared' }
  }]);
  await page.goto(`hike?id=${HIKE}`);
  await expect(page.getByText("This hike's line wasn't sent, because the hike has been shared from another of your devices since: sharing it again shows its line too.")).toBeVisible();
  // Something else of the hike waited to be sent: it goes, and the line does not go with it.
  await expect.poll(() => account.hikePuts.length, { timeout: 20_000 }).toBeGreaterThan(0);
  // Said where who sees the hike is changed too, with its button.
  await page.goto(`friends/hike?id=${HIKE}`);
  const own = page.getByRole('region', { name: 'Your hike' });
  await expect(own.getByText("This hike's line wasn't sent, because the hike has been shared from another of your devices since: sharing it again shows its line too.")).toBeVisible();
  await expect(button(own, 'Share its line')).toBeVisible();
  await page.goto(`hike?id=${HIKE}`);
  await expect(button(page, 'Share its line')).toBeVisible();
  // Nothing sent before the button is pressed had the line, however many times the hike went.
  const before = account.hikePuts.length;
  expect(account.hikePuts.filter((w) => w.line)).toEqual([]);
  await button(page, 'Share its line').click();
  await expect.poll(() => account.hikePuts.at(-1)?.line?.fileId, { timeout: 20_000 }).toBe(LINE);
  expect(account.hikePuts.slice(0, before).filter((w) => w.line)).toEqual([]);
  expect(account.hikePuts.at(-1)!.visibility).toBe('FRIENDS');
  await expect(page.getByText("This hike's line wasn't sent", { exact: false })).toHaveCount(0);
});

test('a recording of six hours, a point a second, opens and is dragged without long waits', async ({ page }) => {
  // Two maps drawn without a graphics card, and a runner that may be busy: given time, and bounds that only a real fault passes.
  test.slow();
  const n = 21_600;
  const long: Pt[] = Array.from({ length: n }, (_, i) => {
    const [lon, lat, height] = gorge(i, n);
    // Six times up and down in height, and a position that is never quite still.
    return [lon + 0.00001 * Math.sin(i * 1.7), lat + 0.00001 * Math.cos(i * 2.3), height + Math.round(40 * Math.sin(i / 570)), START + i * 1000];
  });
  await open(page, { segments: [long] });
  await settled(pageMap(page));
  const opened = await page.evaluate(() => new Promise<number>((done) => {
    const t = performance.now();
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Move start or end')!.click();
    const look = () => (document.querySelector('[data-testid="part-line"]') ? requestAnimationFrame(() => done(performance.now() - t)) : requestAnimationFrame(look));
    look();
  }));
  await graph(page).scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const w = window as unknown as { gaps: number[]; halt?: boolean };
    w.gaps = [];
    let last = performance.now();
    const frame = (t: number) => { w.gaps.push(t - last); last = t; if (!w.halt) requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  });
  const from = await middle(slider(page, 'End'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) await page.mouse.move(from.x - i * 3, from.y);
  await page.mouse.up();
  await expect(figure(form(page), 'Time')).not.toContainText(/6 h$/);
  const gaps = await page.evaluate(() => {
    const w = window as unknown as { gaps: number[]; halt?: boolean };
    w.halt = true;
    return w.gaps.slice(1).sort((a, b) => b - a);
  });
  // Some thirty and twenty times what it took on a desktop computer: 0.21 s to open, and 0.18 s for the longest frame of a drag.
  expect(opened).toBeLessThan(6_000);
  expect(gaps[0]).toBeLessThan(4_000);
});
