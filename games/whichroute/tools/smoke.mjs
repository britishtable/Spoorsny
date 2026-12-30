// Plays the game in a headless browser at phone size and takes pictures: home, how to play, a whole
// daily round with one wrong pick and one missed profile, the score, practice.
//   npm run dev            (in another terminal)
//   node tools/smoke.mjs   (pictures land in work/shots/)
// GAME_URL: where the game is. SMOKE_QUICK=1: phone size only. SMOKE_NO_MAP=1: with the map
// archives and fonts blocked, to see that the game still plays. SHOTS: another folder under work/.
// CHROMIUM: a browser to use in place of Playwright's own.
// Playwright comes from the app's install, so the game does not carry its own browser.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../../../app/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const URL_ = (process.env.GAME_URL ?? 'http://localhost:5198/') + '?smoke';
const QUICK = process.env.SMOKE_QUICK === '1', NO_MAP = process.env.SMOKE_NO_MAP === '1';
const out = new URL(`../work/${process.env.SHOTS ?? 'shots'}/`, import.meta.url);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };

const sizes = [
  ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 }],
  ['small', { viewport: { width: 360, height: 640 }, hasTouch: true, deviceScaleFactor: 2, reducedMotion: 'reduce' }],
  ['desk', { viewport: { width: 1280, height: 800 } }]
].slice(0, QUICK ? 1 : 3);

await Promise.all(sizes.map(async ([size, options]) => {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  const shot = (name) => page.screenshot({ path: fileURLToPath(new URL(`${size}-${name}.png`, out)) });
  page.on('pageerror', (e) => check(false, `${size}: page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !NO_MAP) check(false, `${size}: console: ${m.text().slice(0, 200)}`); });
  if (NO_MAP) await page.route(/\.pmtiles|\/fonts\//, (r) => r.abort());

  await page.goto(URL_);
  await page.waitForSelector('.practice li');
  await page.waitForTimeout(400);
  await shot('home');
  await page.getByRole('link', { name: 'How to play' }).first().click();
  await page.waitForTimeout(200);
  await shot('how');

  const opened = async () => {
    await page.waitForFunction('window.__which', null, { timeout: 30000 });
    if (NO_MAP) await page.waitForTimeout(1500);
    else await page.waitForFunction('window.__which.map.loaded() && window.__which.map.areTilesLoaded() && window.__which.map.getLayer("line-3")', null, { timeout: 60000 });
    await page.waitForTimeout(700);
    return page.evaluate('({ answer: window.__which.q.answer, titles: window.__which.lines.map((l) => l.title) })');
  };
  const pick = async (i) => {
    await page.locator('.choices button').nth(i).click();
    await page.getByRole('button', { name: `It's ${'ABCD'[i]}` }).click();
  };

  await page.goto(URL_ + '#/daily');
  for (let n = 1; n <= 5; n++) {
    const { answer, titles } = await opened();
    const text = await page.locator('.screen').innerText();
    check(!titles.some((t) => text.includes(t)), `${size}: profile ${n} names no route before the answer`);
    await shot(`q${n}`);
    if (n === 1) {
      // By a tap on the map this time: the letter of the right line. Then walk it from the profile.
      await page.locator('.m-letter').nth(answer).click();
      check(await page.locator('.choices button').nth(answer).getAttribute('aria-pressed') === 'true', `${size}: a tap on the map picks a line`);
      const box = await page.locator('.plot').boundingBox();
      await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
      check(await page.locator('.m-walker').count() === 1, `${size}: sliding on the profile walks the line`);
      await page.waitForTimeout(300);
      await shot('q1-trying');
      await page.getByRole('button', { name: `It's ${'ABCD'[answer]}` }).click();
    } else {
      const wrong = [0, 1, 2, 3].filter((i) => i !== answer);
      if (n === 3 || n === 4) { await pick(wrong[0]); await page.waitForTimeout(300); if (n === 3) await shot('q3-second-look'); }
      if (n === 4 && size === 'phone') {
        // Taken up again after a reload, with the first pick remembered.
        await page.reload(); await opened();
        check(await page.locator('.choices button:disabled').count() === 1, `${size}: a round is taken up where it was left`);
      }
      await pick(n === 4 ? wrong[1] : answer);
    }
    await page.waitForSelector('.told');
    const link = page.getByRole('link', { name: 'Open this route on Spoorsny' });
    check(await page.locator('h1').innerText() === titles[answer] && /^https:\/\/spoorsny\.app\/route\/./.test(await link.getAttribute('href')), `${size}: profile ${n} ends with ${titles[answer]} and its link`);
    await page.waitForTimeout(n === 1 ? 2600 : 900);
    await shot(`q${n}-answer`);
    if (n === 2) { await page.locator('.told summary').click(); await page.waitForTimeout(500); await shot('q2-others'); }
    const small = await page.$$eval('.dock .btn, .dock .choices button, header .back', (els) => els.filter((e) => e.getBoundingClientRect().height < 48).length);
    const wide = await page.evaluate('document.documentElement.scrollWidth > innerWidth');
    check(!small && !wide, `${size}: targets are 48 px and nothing is wider than the screen`);
    await page.evaluate('delete window.__which');
    await page.getByRole('button', { name: n < 5 ? 'Next profile' : 'See your score' }).click();
  }
  await page.waitForSelector('ul li a');
  await page.waitForTimeout(200);
  check(/^7\s+of 10/.test(await page.locator('h1').innerText()), `${size}: the score is 7 of 10`);
  await shot('result');
  await page.goto(URL_ + '#/');
  await page.waitForSelector('.mine');
  check(await page.getByRole('button', { name: 'Share' }).count() === 1, `${size}: home offers Share after the round`);
  await shot('home-after');
  if (size === 'desk') {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Share' }).click();
    const text = await page.evaluate('navigator.clipboard.readText()');
    console.log(text.replace(/^/gm, '     '));
    check(/^Which route is this\? #\d+\n\S+ 7 of 10\nhttps:\/\/spoorsny\.app\/games\/whichroute\/$/.test(text), `${size}: the share text`);
  }
  await page.goto(URL_ + '#/practice/drakensberg-north');
  const first = await opened();
  await shot('practice');
  await pick(first.answer);
  await page.evaluate('delete window.__which');
  await page.getByRole('button', { name: 'Next profile' }).click();
  const second = await opened();
  check(first.titles.join() !== second.titles.join(), `${size}: practice moves on to another profile`);
  await ctx.close();
}));
await browser.close();
console.log(failed ? `${failed} problems` : 'all good');
process.exit(failed ? 1 : 0);
