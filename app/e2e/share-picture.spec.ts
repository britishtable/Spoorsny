import { test, expect, type Page } from '@playwright/test';
import { signedIn, type Answer } from './friends-fixtures';

/** The picture of a hike that hides its ends: the server's line and figures, or only the name and day. */

const HIKE = '00000000-0000-4000-8000-0000000000c1';
const TRACK = '00000000-0000-4000-8000-0000000000c2';

// The phone's own summary: five points on its line. The whole walk's figures are the hike's.
const summary = {
  version: 1, planned: null, pace: 1.1, passed: [], routeLine: null, profile: null,
  actual: { elapsedS: 15600, stoppedS: 600 },
  shape: [[[18.410, -33.954], [18.407, -33.956], [18.404, -33.958], [18.402, -33.960], [18.400, -33.962]]]
};
const hike = {
  id: HIKE, routeId: null, title: 'Up the kloof', description: '', hideEnds: true, date: '2026-07-14', notes: '',
  visibility: 'FRIENDS', notesVisibility: 'PRIVATE', plan: null, review: null, startedAt: '2026-07-14T06:00:00Z',
  finishedAt: '2026-07-14T10:20:00Z', updatedAt: '2026-07-14T10:20:00Z', deleted: false, revision: 1, summary,
  line: {
    fileId: TRACK, source: 'RECORDED', startedAt: '2026-07-14T06:00:00Z', endedAt: '2026-07-14T10:20:00Z', bbox: null, line: null, fileBytes: 4000
  },
  distanceM: 12400, ascentM: 860, movingS: 15000, figuresMark: null
};

type Drawn = { texts: string[]; lines: number; shared: number };

/** Opens the hike's page, synced from the account, with everything drawn on a picture kept on window. */
async function openHike(page: Page, withoutEnds: Answer, of: Record<string, unknown> = hike) {
  await page.addInitScript(() => {
    const drawn = { texts: [] as string[], lines: 0, shared: 0 };
    (window as unknown as { drawn: typeof drawn }).drawn = drawn;
    const ctx = OffscreenCanvasRenderingContext2D.prototype;
    const { fillText, lineTo } = ctx;
    ctx.fillText = function (...a: Parameters<typeof fillText>) { drawn.texts.push(a[0]); return fillText.apply(this, a); };
    ctx.lineTo = function (...a: Parameters<typeof lineTo>) { drawn.lines++; return lineTo.apply(this, a); };
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { drawn.shared++; } });
  });
  await signedIn(page, ({ method, path, query }) => {
    if (method === 'GET' && path === '/api/v2/hikes') {
      return { json: { hikes: Number(query.get('since') ?? 0) < 1 ? [of] : [], next: 1, hasMore: false } };
    }
    if (path === `/api/v1/hikes/${HIKE}/without-ends`) return withoutEnds;
    return undefined;
  });
  await page.goto(`hike?id=${HIKE}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Up the kloof' })).toBeVisible({ timeout: 30_000 });
}

/** Shares, and gives back what was drawn on the picture alone. */
async function share(page: Page): Promise<Drawn> {
  const drawn = () => page.evaluate(() => (window as unknown as { drawn: Drawn }).drawn);
  await page.evaluate(() => Object.assign((window as unknown as { drawn: Drawn }).drawn, { texts: [], lines: 0 }));
  await page.getByRole('button', { name: 'Share' }).click();
  await expect.poll(async () => (await drawn()).shared).toBe(1);
  return drawn();
}

test("a shared picture has the line and figures without the ends, and the hiker's own page keeps the whole", { tag: '@core' }, async ({ page }) => {
  await openHike(page, {
    json: { line: [[[18.407, -33.956], [18.404, -33.958], [18.402, -33.960]]], distanceM: 9800, ascentM: 680, durationS: 11880 }
  });
  await expect(page.getByText('The picture leaves out the start and end, and its distance and climb are for the part it shows. The time is for the whole hike.')).toBeVisible();
  await expect(page.locator('.chips li').filter({ hasText: 'Distance' })).toContainText('12.4 km');
  const { texts, lines } = await share(page);
  expect(texts).toEqual(['Up the kloof', '14 Jul 2026', 'Distance', '9.8 km', 'Climb', '680 m', 'Time', '3 h 18', 'Start and end not shown', 'Spoorsny']);
  expect(lines).toBe(2);
});

test('when the account cannot be reached, the picture has the name and day alone and the page says why', { tag: '@core' }, async ({ page }) => {
  await openHike(page, { status: 503, json: { detail: 'Down' } });
  await expect(page.getByText("The picture shows only the name and day, because its line without the start and end comes from your account and we can't reach it right now.")).toBeVisible();
  const { texts, lines } = await share(page);
  expect(texts).toEqual(['Up the kloof', '14 Jul 2026', 'Spoorsny']);
  expect(lines).toBe(0);
});

test('a picture of a trimmed hike draws nothing outside it', { tag: '@core' }, async ({ page }) => {
  // The summary is of the whole recording, from before its end was moved on another phone; its points are not on this one.
  const part = { from: null, to: '2026-07-14T08:00:00Z', movedAt: '2026-07-15T08:00:00Z' };
  await openHike(page, { status: 404 }, {
    ...hike, hideEnds: false, finishedAt: part.to, distanceM: 5200, ascentM: 410, movingS: 7000,
    line: { ...hike.line, endedAt: part.to, part }
  });
  await expect(page.locator('.chips li').filter({ hasText: 'Time' })).toContainText('2 h');
  await expect(page.getByTestId('locator-map')).toHaveCount(0);
  const { texts, lines } = await share(page);
  expect(texts).toEqual(['Up the kloof', '14 Jul 2026', 'Distance', '5.2 km', 'Climb', '410 m', 'Time', '2 h', 'Spoorsny']);
  expect(lines).toBe(0);
});
