// Plays the game in a headless browser and takes pictures: the home page, a hole before and
// after the course setter's own pins are placed and walked, the scorecard, the daily hole.
//   npm run dev            (in another terminal)
//   node tools/smoke.mjs   (pictures land in work/shots/)
// Playwright comes from the app's install, so the game does not carry its own browser.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../../app/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

// GAME_URL: where the game is. SMOKE_QUICK=1: phone size only, two holes (what the deploy runs).
const URL_ = (process.env.GAME_URL ?? 'http://localhost:5188/') + '?smoke';
const QUICK = process.env.SMOKE_QUICK === '1';
const out = new URL('../work/shots/', import.meta.url);
mkdirSync(out, { recursive: true });
const shot = (page, name) => page.screenshot({ path: new URL(`${name}.png`, out).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };

for (const [size, viewport, touch] of [['phone', { width: 390, height: 844 }, true], ['desk', { width: 1280, height: 800 }, false]].slice(0, QUICK ? 1 : 2)) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') { console.log(`[${size} console]`, m.text().slice(0, 300)); failed++; } });
  page.on('pageerror', (e) => { console.log(`[${size} pageerror]`, e.message); failed++; });

  await page.goto(URL_);
  await page.waitForSelector('.courses li');
  await page.waitForTimeout(1500);
  await shot(page, `${size}-home`);
  check((await page.locator('.courses li').count()) >= 2, `${size}: home lists courses`);

  const playHole = async (hash, name, after) => {
    await page.evaluate('delete window.__golf');
    await page.goto(URL_ + hash);
    await page.waitForFunction('window.__golf', null, { timeout: 60000 });
    await page.waitForTimeout(3500);
    await shot(page, `${size}-${name}-start`);
    const hint0 = await page.locator('.hint').innerText();
    // Place the setter's pins by clicking where they are.
    const spots = await page.evaluate('window.__golf.hole.ref.pins.map((p) => window.__golf.at(p))');
    for (const [x, y] of spots) { await page.mouse.click(x, y); await page.waitForTimeout(250); }
    await page.waitForTimeout(400);
    await shot(page, `${size}-${name}-planned`);
    const walkBtn = page.getByRole('button', { name: /Walk it/ });
    const can = await walkBtn.isEnabled();
    check(can, `${size}: ${name}: the setter's pins make a line that can be walked (hint was: ${hint0.slice(0, 60)})`);
    if (!can) { console.log('   hint now:', await page.locator('.hint').innerText()); return; }
    await walkBtn.click();
    await page.waitForSelector('.verdict', { timeout: 20000 });
    await page.waitForTimeout(600);
    await shot(page, `${size}-${name}-result`);
    const verdict = (await page.locator('.verdict').innerText()).replace(/\s+/g, ' ');
    const want = await page.evaluate('window.__golf.hole.ref.min');
    console.log(`   ${name}: ${verdict} (setter ${want.toFixed(2)} min)`);
    check(/Birdie|Ace|Par/.test(verdict), `${size}: ${name}: the setter's pins score par or better`);
    await page.getByLabel(/setter's line/).check();
    await page.waitForTimeout(500);
    await shot(page, `${size}-${name}-setter`);
    const out = await page.getByRole('link', { name: /on Spoorsny/ }).getAttribute('href');
    const q = new URL(out ?? 'https://nowhere.invalid/').searchParams;
    check((out ?? '').startsWith('https://spoorsny.app/?') && q.get('place') === (await page.evaluate('window.__golf.hole.title')) && /^-\d+\.\d{5},\d+\.\d{5}$/.test(q.get('at') ?? ''), `${size}: ${name}: the result links to the flag on Spoorsny (${out})`);
    await after?.();
  };
  await playHole('#/course/first-steps/1', 'first');
  if (!QUICK) await playHole('#/course/cape-town/3', 'course3');
  await playHole('#/course/cape-town/5', 'course5');
  // A region added after the game opened, on its own map archives.
  if (!QUICK) await playHole('#/course/drakensberg-north/2', 'berg2');
  await page.goto(URL_ + '#/course/cape-town');
  await page.waitForSelector('ol li');
  await page.waitForTimeout(1200);
  await shot(page, `${size}-scorecard`);
  check((await page.locator('ol li .stars').count()) >= (QUICK ? 1 : 2), `${size}: the scorecard shows the holes played`);
  // A friend's line: the address a walk gives opens the same hole with that walk's time to beat.
  let dare = null;
  await playHole('#/course/cape-town/2', 'dare', async () => {
    check((await page.getByRole('button', { name: 'Challenge a friend' }).count()) === 1, `${size}: a course hole offers to challenge a friend`);
    dare = await page.evaluate('window.__golf.dare()');
  });
  check(/^#\/challenge\/[a-z0-9-]+\/[0-9a-z.-]+$/.test(dare ?? ''), `${size}: a walk gives a challenge address (${dare})`);
  if (dare) {
    await page.evaluate('delete window.__golf');
    await page.goto(URL_ + dare);
    await page.waitForFunction('window.__golf', null, { timeout: 60000 });
    await page.waitForSelector('.rival');
    check(/Your friend walked this in \d+ min/.test(await page.locator('.rival').innerText()), `${size}: the challenge names the friend's time before the walk`);
    await shot(page, `${size}-challenge-start`);
    await page.getByRole('button', { name: /Walk it/ }).click(); // straight at the flag, or stopped: either way no pins
    const walked = await page.waitForSelector('.verdict', { timeout: 8000 }).then(() => true, () => false);
    if (!walked) {
      const spots = await page.evaluate('window.__golf.hole.ref.pins.map((p) => window.__golf.at(p))');
      for (const [x, y] of spots) { await page.mouse.click(x, y); await page.waitForTimeout(250); }
      await page.getByRole('button', { name: /Walk it/ }).click();
      await page.waitForSelector('.verdict', { timeout: 20000 });
    }
    const vs = await page.locator('.vs').innerText();
    check(/friend/.test(vs), `${size}: the result sets the walk against the friend's (${vs})`);
    await page.getByLabel(/friend's line/).check();
    await page.waitForTimeout(500);
    await shot(page, `${size}-challenge-result`);
    check((await page.getByRole('button', { name: 'Send your line back' }).count()) === 1, `${size}: a challenge can be sent back`);
  }
  for (const bad of ['#/challenge/no-such-hole/0', '#/challenge/cape-town-echo-halt-cave/not-pins']) {
    await page.goto(URL_ + bad);
    await page.waitForSelector('.courses li');
    check(new URL(page.url()).hash === '#/', `${size}: a challenge address that makes no sense goes home (${bad})`);
  }
  // The week's course keeps its own scores.
  await page.goto(URL_ + '#/weekly');
  await page.waitForSelector('ol li');
  check((await page.locator('ol li').count()) === 6 && (await page.locator('ol li .stars').count()) === 0, `${size}: the weekly course is six holes, none played`);
  await playHole('#/weekly/1', 'weekly1');
  await page.goto(URL_ + '#/weekly');
  await page.waitForSelector('ol li .stars');
  await page.waitForTimeout(1200);
  await shot(page, `${size}-weekly`);
  check((await page.locator('ol li .stars').count()) === 1, `${size}: the weekly scorecard shows the hole played`);
  await playHole('#/daily', 'daily', async () => {
    check((await page.getByRole('button', { name: 'Challenge a friend' }).count()) === 0, `${size}: the daily hole, with its three walks, offers no challenge`);
  });
  await page.goto(URL_ + '#/');
  await page.waitForSelector('.mine');
  await shot(page, `${size}-home-after`);
  check((await page.getByRole('button', { name: 'Share' }).count()) === 1, `${size}: home offers Share after the daily hole`);
  await page.goto(URL_ + '#/how');
  await page.waitForTimeout(400);
  await shot(page, `${size}-how`);
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} problems` : 'all good');
process.exit(failed ? 1 : 0);
