// Plays the game in a headless browser at phone size and saves pictures in work/shots/.
//   npm run dev                      (in another terminal)
//   node tools/smoke.mjs             a whole daily round, the result, practice, a second phone size and a desk
//   node tools/smoke.mjs --study     the drawings of tools/study.ts instead
//   node tools/smoke.mjs --all       every view with its answers, on one long page
// GAME_URL=... plays another copy. SMOKE_QUICK=1 plays the round at one phone size only.
// Playwright is taken from the app's install, or from wherever Node finds it.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
let chromium;
for (const from of [new URL('../../../app/package.json', import.meta.url), import.meta.url]) for (const name of ['@playwright/test', 'playwright'])
  try { chromium ??= createRequire(from)(name).chromium; } catch { /* not there */ }
if (!chromium) { console.error('Playwright was not found: run "npm install" in app/, or install it globally.'); process.exit(1); }

const URL_ = process.env.GAME_URL ?? 'http://localhost:5190/', here = (p) => fileURLToPath(new URL(p, import.meta.url));
mkdirSync(here('../work/shots'), { recursive: true });
const shot = (page, name, more = {}) => page.screenshot({ path: here(`../work/shots/${name}.png`), ...more });
const list = JSON.parse(readFileSync(here('../src/content/views.json'), 'utf8'));
const browser = await chromium.launch();
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
const open = async (viewport, more = {}) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, ...more }), page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') { console.log('[console]', m.text().slice(0, 300)); failed++; } });
  page.on('pageerror', (e) => { console.log('[pageerror]', e.message); failed++; });
  return page;
};

if (process.argv.includes('--study')) {
  const files = readdirSync(here('../work/study'));
  const page = await open({ width: 390, height: 344 });
  for (const f of files) {
    await page.route('**/views/*.json', (r) => r.fulfill({ path: here(`../work/study/${f}`) }));
    await page.goto(`${URL_}#/`); await page.reload();
    await page.waitForSelector('.sheet canvas'); await page.waitForTimeout(300);
    await page.locator('.sheet').first().screenshot({ path: here(`../work/shots/study-${f.replace('.json', '')}.png`), style: '.hero{overflow:visible!important}.hero::after,.over,.sample{display:none!important}.art{position:static!important}' });
  }
} else if (process.argv.includes('--all')) {
  const page = await open({ width: 1340, height: 900 });
  await page.goto(`${URL_}#/all`);
  await page.waitForFunction((n) => document.querySelectorAll('figure svg').length >= n * 2, list.views.length);
  await page.waitForTimeout(500);
  await shot(page, 'all', { fullPage: true });
} else {
  const sizes = [['phone', { width: 390, height: 844 }, { hasTouch: true, isMobile: true }], ['small', { width: 360, height: 640 }, { hasTouch: true, isMobile: true }], ['desk', { width: 1280, height: 800 }, { deviceScaleFactor: 1 }]];
  await Promise.all((process.env.SMOKE_QUICK === '1' ? sizes.slice(0, 1) : sizes).map(async ([size, viewport, more]) => {
    const page = await open(viewport, more);
    page.setDefaultTimeout(10000);
    await page.goto(URL_);
    await page.waitForSelector('.hero canvas'); await page.waitForTimeout(400);
    await shot(page, `${size}-home`);
    await page.getByRole('link', { name: 'Play', exact: true }).click();
    let points = 0;
    for (let n = 1; n <= 5; n++) {
      await page.waitForSelector('.choice'); await page.waitForTimeout(700);
      // The view on show, found by its lookout and marked peak in the files the page loads.
      const at = await page.evaluate(() => ({ h1: document.querySelector('h1').textContent, from: document.querySelector('.say p b').textContent, names: [...document.querySelectorAll('.choice')].map((b) => b.textContent) }));
      const find = /^Which one is (.*)\?$/.exec(at.h1);
      const v = list.views.find((e) => e.from === at.from && (find ? e.peak === find[1] : at.names.includes(e.peak)));
      const view = await (await page.request.get(`${URL_}views/${v.id}.json`)).json(), right = view.peaks[view.answer].name;
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size}: question ${n} fits across`);
      const low = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.choice')].map((b) => b.getBoundingClientRect().bottom)) - innerHeight);
      if (size === 'phone') check(low <= 0, `phone: question ${n} fits without scrolling (${Math.round(low)} px)`);
      const small = await page.evaluate(() => [...document.querySelectorAll('button, .btn')].filter((b) => b.getBoundingClientRect().height < 48).length);
      check(small === 0, `${size}: question ${n}: every button is at least 48 px high`);
      await shot(page, `${size}-q${n}`);
      // Two: with help. Four: wrong. The rest: right at once; three is answered on the drawing itself.
      if (n === 2) { await page.getByRole('button', { name: 'Name them on the map' }).click(); await page.waitForTimeout(200); await shot(page, `${size}-q2-helped`); }
      if (find) {
        const box = await page.locator('.sheet').boundingBox(), [x, y] = view.peaks[view.answer].at;
        await page.mouse.click(box.x + (x / 2000) * box.width, box.y + (y / 2000) * box.width);
      } else await page.locator('.choice', { hasText: n === 4 ? at.names.find((t) => t !== right) : right }).first().click();
      points += n === 2 ? 1 : n === 4 ? 0 : 2;
      await page.waitForSelector('.after'); await page.waitForTimeout(300);
      const said = await page.locator('.say').innerText();
      check(said.includes(right) && (n === 4 ? /Not this time/ : /^Yes/).test(said), `${size}: question ${n}: ${said.split('\n').filter(Boolean).join(' ')}`);
      check((await page.locator('.name').allInnerTexts().catch(() => [])).length >= 0 && (await page.locator('svg text.strong').count()) === 1, `${size}: question ${n}: the answer is named on the drawing`);
      await shot(page, `${size}-a${n}`);
      if (n === 3) { await page.reload(); await page.waitForSelector('.choice'); check((await page.locator('.tally i.full, .tally i.half, .tally i.none').count()) === 3, `${size}: a round left half way is taken up again`); }
      else await page.getByRole('button', { name: /Next|Finish/ }).click();
    }
    await page.waitForSelector('ol li .what'); await page.waitForTimeout(300);
    check((await page.locator('h1').innerText()).startsWith(String(points)), `${size}: the round scores ${points}`);
    await shot(page, `${size}-result`);
    await page.goto(`${URL_}#/`); await page.waitForSelector('.hero canvas'); await page.waitForTimeout(300);
    check((await page.getByRole('button', { name: 'Share' }).count()) === 1, `${size}: home offers Share after the round`);
    await shot(page, `${size}-home-after`, { fullPage: true });
    await page.locator('.regions a').first().click(); await page.waitForSelector('.choice');
    check(true, `${size}: practice opens`);
    await page.goto(`${URL_}#/how`); await page.waitForTimeout(200); await shot(page, `${size}-how`);
    await page.context().close();
  }));
}
await browser.close();
console.log(failed ? `${failed} problems` : 'all good');
process.exit(failed ? 1 : 0);
