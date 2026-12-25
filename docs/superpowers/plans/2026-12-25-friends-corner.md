# Friends Corner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A green friends button with a count in the map's top right corner, 3D as a switch inside Layers, and a menu that holds tools and the hiker's record only.

**Architecture:** All in the app (`app/`), no server change. The count is derived from stores the layout already refreshes (`incomingCount`, `acceptedCount`, `newsCount`). `MapToolbar.svelte` loses its forecast block and its 3D button; three small new components take their place (`FriendsCorner`, `ForecastPanel`, `FriendsWelcome`). Layers keeps its component and moves under the corner, shifting below a strip when one is up.

**Tech Stack:** SvelteKit, Svelte 5 runes, TypeScript, Vitest (`npm test`), Playwright (`e2e/`).

**Spec:** `docs/superpowers/specs/2026-12-25-friends-corner-design.md`

## Global Constraints

- Work from `app/` in this worktree, on branch `friends-corner`. No push, no deploy.
- Colours from tokens only (`--ks-accent-fill`, `--ks-mark`, `--ks-ink`, `--ks-surface`); never cream or terracotta; no hex literals except as `var()` fallbacks already used beside them.
- Corner button: 48 px, against the bar's `--ks-bar-h` (44 px). Badge: number up to 9, then `9+`; none at 0.
- The friends button never shows while a hike is on, including during a peek at the whole map.
- The bar must fit at 320 px wide with Larger text on and the region "Mpumalanga Escarpment".
- My tracks and Places you've been stay reachable from the menu signed out.
- Every feature needs a Playwright test tagged `@core`. Run specs with `E2E_PORT=4243 npx playwright test <spec> --workers=2`.
- Commit messages are one plain sentence saying what a hiker now gets, in the style of `git log`. Never a Co-Authored-By trailer or any mention of Claude.
- Generated folders are git-ignored and never edited by hand. Copy `app/static/tiles` and `app/static/fonts` from `../social-news/app/static/` if missing, and run `npm ci` if `node_modules` is missing.

## Review Focus

1. **More than nine new things:** the badge reads `9+` and the accessible name still gives the true number. (Task 2)
2. **Longest region name on a 320 px phone with Larger text:** menu, region chip, search and the corner button stay on one row, none clipped, each at least 44 px to tap. (Task 3)
3. **Peek during a hike:** the bar returns, the friends button does not, and Layers sits in the corner with the hike strip not covering it. (Task 3)
4. **Layers list opened while it sits below a strip:** the list stays inside the screen, and "Done" is reachable. (Task 3)
5. **No forecast saved and no signal:** the menu's line reads "No forecast saved", and the panel still offers "Update forecast" and says "No signal: no forecast saved yet." after a failed try. (Task 4)

---

### Task 1: 3D becomes a switch in Layers

**Files:**
- Modify: `src/lib/components/LayersSheet.svelte`, `src/lib/components/MapToolbar.svelte` (remove the `TerrainToggle` import and use)
- Delete: `src/lib/components/TerrainToggle.svelte`, `src/lib/components/TerrainToggle.test.ts`
- Test: `src/lib/components/LayersSheet.test.ts`; `e2e/map-lost.spec.ts:132`, `e2e/backdrop.spec.ts:216`, `e2e/large-text.spec.ts:399`

**Interfaces:**
- Consumes: `terrain3d` from `$lib/map/terrain` (a writable boolean).
- Produces: in the open Layers list, a first section with a switch whose accessible name is `3D terrain`. An e2e helper `turnOn3D(page)` exported from `e2e/helpers.ts` (create the file if there is no shared helper file; otherwise add to the existing one): opens Layers, checks the switch, presses Done.

- [ ] **Step 1: Write the failing unit tests** in `LayersSheet.test.ts`:

```ts
it('lists 3D terrain first, as a switch that follows the map', async () => {
  terrain3d.set(false);
  render(LayersSheet);
  await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
  const switches = screen.getAllByRole('switch');
  expect(switches[0]).toHaveAccessibleName('3D terrain');
  expect(switches[0]).not.toBeChecked();
  await fireEvent.click(switches[0]);
  expect(get(terrain3d)).toBe(true);
});
it('shows 3D as on when the map is already in 3D', async () => {
  terrain3d.set(true);
  render(LayersSheet);
  await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
  expect(screen.getByRole('switch', { name: '3D terrain' })).toBeChecked();
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/components/LayersSheet.test.ts`. Expected: both fail (no such switch).
- [ ] **Step 3: Add the section** at the top of `.sheet` in `LayersSheet.svelte`, above "Map style": a `label.layer` in the same markup as the layer rows, name "3D terrain", help text "Tilt the map to see the shape of the ground.", a `.ks-switch` checkbox bound to `$terrain3d`. No swatch.
- [ ] **Step 4: Remove the 3D button.** Delete `TerrainToggle.svelte` and its test; remove its import and `<TerrainToggle />` from `MapToolbar.svelte`. Move any assertion from `TerrainToggle.test.ts` that is not covered by Step 1 into `LayersSheet.test.ts`.
- [ ] **Step 5: Update the browser tests.** Add `turnOn3D`; use it in `map-lost.spec.ts` and `backdrop.spec.ts` in place of the 3D button click. In `large-text.spec.ts:399` drop `'3D'` from the list (Task 3 rewrites that test).
- [ ] **Step 6: Run** `npx vitest run src/lib/components` and `npm run check`. Expected: pass, 0 errors. Run `E2E_PORT=4243 npx playwright test e2e/backdrop.spec.ts -g "3D" --workers=2`. Expected: pass.
- [ ] **Step 7: Commit.** "3D is a switch at the top of the Layers list"

### Task 2: The friends button and its count

**Files:**
- Create: `src/lib/friends/corner.ts`, `src/lib/friends/corner.test.ts`, `src/lib/components/FriendsCorner.svelte`, `src/lib/components/FriendsCorner.test.ts`

**Interfaces:**
- Consumes: `incomingCount` (`$lib/friends/friends`), `acceptedCount`, `newsCount` (`$lib/friends/news`), `session` (`$lib/account/session`).
- Produces:
  - `friendsNew: Readable<number>`: the sum of the three counts, 0 when signed out.
  - `badgeText(n: number): string`: `''` for 0 or less, `'1'`…`'9'`, then `'9+'`.
  - `cornerName(n: number): string`: `'Friends'` at 0, else `` `Friends, ${n} new` `` with the true number.
  - `FriendsCorner.svelte`: no props. A link to `{base}/friends`, classes `corner ks-hit`, accessible name from `cornerName`, a `span.badge` (aria-hidden) with `badgeText` only when it is not empty.

- [ ] **Step 1: Write the failing tests.**

```ts
// corner.test.ts
it.each([[0, ''], [-1, ''], [1, '1'], [9, '9'], [10, '9+'], [42, '9+']])('badgeText(%i) is %s', (n, t) => expect(badgeText(n)).toBe(t));
it('names the true number', () => { expect(cornerName(0)).toBe('Friends'); expect(cornerName(1)).toBe('Friends, 1 new'); expect(cornerName(12)).toBe('Friends, 12 new'); });
it('adds requests, accepted requests and hike news, and is 0 signed out', ...); // set the three source stores to 1, 2 and 3: 6 signed in, 0 with session null
// FriendsCorner.test.ts
it('is a link to Friends with no badge when nothing is new', ...); // href ends '/friends', no .badge
it('shows 9+ and names 12 when twelve things are new', ...);       // .badge text '9+', accessible name 'Friends, 12 new'
```

Follow `MapToolbar.test.ts` for how these stores are set in tests.

- [ ] **Step 2: Run** `npx vitest run src/lib/friends/corner.test.ts src/lib/components/FriendsCorner.test.ts`. Expected: fail (modules missing).
- [ ] **Step 3: Implement** `corner.ts` and `FriendsCorner.svelte`. Look: 48 px circle, `background: var(--ks-accent-fill)`, white icon, `box-shadow: 0 3px 14px rgb(12 20 16 / 0.28)`; badge at top right, `background: var(--ks-mark)`, `color: var(--ks-ink)`, 2 px ring. Icon: two figures, the nearer one solid and the further at 70% opacity (drawing in the mockup `corner-button-v3.html`, symbol `i-people`, if present on this PC; otherwise draw one).
- [ ] **Step 4: Run** the same command. Expected: pass.
- [ ] **Step 5: Commit.** "A friends button counts what is new, up to nine and then 9+"

### Task 3: The corner in the bar, Layers under it, and the strips

**Files:**
- Modify: `src/lib/components/MapToolbar.svelte`, `src/routes/+page.svelte:718`, `src/lib/components/GuideStrip.svelte:88-101`, `src/lib/components/HikeStrip.svelte`, `src/lib/map/guidance.ts`
- Test: `src/lib/components/MapToolbar.test.ts`, `e2e/large-text.spec.ts`

**Interfaces:**
- Consumes: `FriendsCorner` (Task 2); `guideStripHeight` (`$lib/map/guidance`).
- Produces:
  - `MapToolbar` prop `social: boolean` (default `true`). `+page.svelte` passes `social={!hiking}`.
  - `hikeStripHeight: Writable<number>` exported from `$lib/map/guidance`, set by `HikeStrip` to its height while it is in a peek and 0 otherwise, as `GuideStrip` sets `guideStripHeight`.
  - `.right` is always a column at the right edge: the corner (when `social`), then Layers. Layers gets `margin-top` of `max($guideStripHeight, $hikeStripHeight) + 8` px when that is above 0 and the strip would otherwise cover it.

- [ ] **Step 1: Write the failing unit tests** in `MapToolbar.test.ts`:
  - with `social` true: a link named `Friends` is in the bar, and comes before the `Layers` button in the document;
  - with `social: false`: no link named `/^Friends/`, and `Layers` is still there;
  - there is no button named `3D`.
- [ ] **Step 2: Run** `npx vitest run src/lib/components/MapToolbar.test.ts`. Expected: the first two fail.
- [ ] **Step 3: Implement.** Add the prop and the column; remove the `@container (max-width: 15em)` stacking rule and its comments in `MapToolbar.svelte`, and the matching rule and comment in `GuideStrip.svelte:88,101`. Publish `hikeStripHeight` from `HikeStrip`. The Layers list (`.sheet` in `LayersSheet.svelte`) must keep its `max-height` inside the screen from its new top: subtract the same offset.
- [ ] **Step 4: Rewrite the large-text browser test** that begins "while guiding at the largest size" (`e2e/large-text.spec.ts`, around line 399) to assert, at 320 px wide with Larger text and the region set to Mpumalanga Escarpment: (a) menu, region chip, search and the friends link share one row and each box is inside the viewport and at least 44 px high; (b) while guiding, `Stop guiding` and `Layers` do not overlap (compare bounding boxes) and both can be clicked; (c) with Layers open, the `Done` button is inside the viewport. Add one test in the same file, tagged `@core`: start a hike, press the control that shows the whole map, and expect no link named `/^Friends/`, a visible `Layers` button, and no overlap between it and the hike strip.
- [ ] **Step 5: Run** `npx vitest run src/lib/components` then `E2E_PORT=4243 npx playwright test e2e/large-text.spec.ts --workers=2`. Expected: pass.
- [ ] **Step 6: Commit.** "The map's top right corner is the friends button, with Layers beneath it and clear of the strips"

### Task 4: The menu: one forecast line, a record group, no Friends row

**Files:**
- Create: `src/lib/components/ForecastPanel.svelte`, `src/lib/components/ForecastPanel.test.ts`
- Modify: `src/lib/map/forecast.ts`, `src/lib/map/forecast.test.ts`, `src/lib/components/MapToolbar.svelte`, `src/lib/components/MapToolbar.test.ts`

**Interfaces:**
- Produces:
  - `forecastLine(days: ForecastDay[], now?: Date): string` in `forecast.ts`. With no upcoming day: `'No forecast saved'`. Otherwise for the first upcoming day: `` `${label} ${min}–${max}°, rain ${rain} mm, wind ${wind} km/h` `` where `label` is `Today` when that day is today's date and otherwise its short weekday, and the numbers are rounded exactly as the table rounds them today (`Math.round`, rain to one decimal).
  - `ForecastPanel.svelte`: props `{ onclose: () => void }`. A dialog (`role="dialog"`, `aria-label="Forecast"`) holding exactly today's `section.fc` content and behaviour, moved out of `MapToolbar` with the forecast state (`updating`, `failed`, `refresh`, `shown`, `days`) it needs, plus a `Done` button that calls `onclose`. Escape closes it. The region-change effect that loads and auto-refreshes the saved forecast stays in `MapToolbar`, so the line is right before the panel is ever opened.
  - Menu order: Emergency; the forecast line (a `menuitem` button, accessible name `` `Forecast: ${forecastLine(...)}` ``, which closes the menu and opens the panel); the battery and sunset line; Battery saver; Free walk in hiking mode; a group headed "Your record" with `Your hikes` (href `/profile`, only signed in), `My tracks`, `Places you've been`; Settings; Account; Contour Golf (web only).

- [ ] **Step 1: Write the failing tests.**

```ts
// forecast.test.ts
const day = (date: string) => ({ date, minC: 11.6, maxC: 23.5, rainMm: 0.44, maxWindKmh: 19.6 });
it('gives today in one line', () => expect(forecastLine([day('2026-12-25')], new Date('2026-12-25T09:00:00'))).toBe('Today 12–24°, rain 0.4 mm, wind 20 km/h'));
it('names the day when the first one is not today', () => expect(forecastLine([day('2026-12-26')], new Date('2026-12-25T23:30:00'))).toMatch(/^Sat 12–24°/));
it('says so when there is none', () => expect(forecastLine([], new Date())).toBe('No forecast saved'));
```

  In `MapToolbar.test.ts`: the open menu has no item named `/^Friends/` and no `Your profile`; signed in it has `Your hikes` linking to `/profile`; signed out it has `My tracks` and `Places you've been` and no `Your hikes`; the item named `/^Forecast:/` opens a dialog named `Forecast` and the menu is closed; the menu holds no table.
  In `ForecastPanel.test.ts`: move the existing forecast assertions from `MapToolbar.test.ts` (table rows, "Updated …", "Update forecast", "No signal: showing the saved one.", the empty state) and add: with no forecast and a failed update it shows "No signal: no forecast saved yet." and still offers "Update forecast"; `Done` and Escape call `onclose`.

- [ ] **Step 2: Run** `npx vitest run src/lib/map/forecast.test.ts src/lib/components/MapToolbar.test.ts src/lib/components/ForecastPanel.test.ts`. Expected: the new ones fail.
- [ ] **Step 3: Implement** `forecastLine`, `ForecastPanel`, and the menu changes. Remove the menu's Friends row with its dot and label logic, and the now unused imports. Style the panel with the page vocabulary on `--ks-surface`, centred, `max-width: 26rem`, `box-shadow: var(--ks-shadow-pop)`.
- [ ] **Step 4: Run** the same command, then `npm run check`. Expected: pass, 0 errors.
- [ ] **Step 5: Commit.** "The menu gives the forecast as one line that opens in full, and groups your hikes, tracks and places as your record"

### Task 5: The Friends page: your picture, and a welcome when signed out

**Files:**
- Create: `src/lib/components/FriendsWelcome.svelte`, `src/lib/components/FriendsWelcome.test.ts`
- Modify: `src/routes/friends/+page.svelte:273-275`, `src/routes/account/+page.svelte` (read `?create` once), the friends page's test file

**Interfaces:**
- Consumes: `Avatar.svelte` (`person`, `size`); the signed-in person as the profile page gets it (follow `src/routes/profile/`).
- Produces:
  - `FriendsWelcome.svelte`, no props, with exactly this copy: heading "Hike with friends"; a list of three lines: "See where your friends have walked." / "Say well done, and leave a comment." / "You choose who sees each hike: just you, your friends, or everyone."; a primary link "Sign in" to `{base}/account` and a link "Create an account" to `{base}/account?create`.
  - `/account?create` opens the account page with `mode = 'create'`; without it, behaviour is unchanged.
  - Signed in, the Friends heading row ends with a link named "Your profile" holding the hiker's `Avatar` at size 36, to `{base}/profile`.

- [ ] **Step 1: Write the failing tests:** `FriendsWelcome.test.ts` asserts the heading, the three lines verbatim and both links' hrefs; the friends page test asserts that signed out the page shows "Hike with friends" and not "Sign in to see your friends' hikes.", and that signed in there is a link named "Your profile" to `/profile`; an account page test asserts `?create` shows the create form.
- [ ] **Step 2: Run** those three test files. Expected: fail.
- [ ] **Step 3: Implement.** Check each line of the welcome against `src/routes/privacy/+page.svelte`: if any is not true as written there (for example what "everyone" can see), stop and report instead of changing either.
- [ ] **Step 4: Run** the three files again and `npm run check`. Expected: pass.
- [ ] **Step 5: Commit.** "Friends opens with what it is for when you are signed out, and with your picture leading to your profile when you are in"

### Task 6: The core browser test, the sweep, and the full check

**Files:**
- Create: `e2e/friends-corner.spec.ts`
- Modify: whatever the sweep finds (`e2e/friends.spec.ts`, `e2e/profile.spec.ts`, `e2e/reactions-comments.spec.ts`, `src/lib/components/FirstRun.svelte`, others)

- [ ] **Step 1: Write `e2e/friends-corner.spec.ts`,** each test tagged `@core`, using the account helpers `e2e/friends.spec.ts` uses:
  - signed out on the map: the link named `Friends` is visible, has no badge, and opens a page headed "Hike with friends";
  - signed in with one waiting friend request and one well done on a shared hike: the link is named `Friends, 2 new` and shows `2`; clicking it opens Friends; going back shows the map with the same region in the region chip;
  - the menu, signed out, lists `My tracks` and `Places you've been`, no `Friends`, and its forecast item opens a dialog named `Forecast`;
  - `3D terrain` switched on from Layers puts the map in 3D (assert as `map-lost.spec.ts` does, `!!map.getTerrain()`).
- [ ] **Step 2: Sweep.** `git grep -n -i "your profile\|menuitem.*Friends\|name: 'Friends'\|name: /Friends\|open the menu\|in the menu\|3D" -- src e2e` and fix every test or sentence that still assumes the Friends or profile menu rows, the menu forecast table, or a 3D button. Words shown to hikers that say where to find friends must now say the friends button.
- [ ] **Step 3: Run everything:** `npm run build`; `npm test`; `npm run check`; `npm run tiles:verify`; `E2E_PORT=4243 npx playwright test --grep @core --workers=2`; then `e2e/friends.spec.ts`, `e2e/profile.spec.ts`, `e2e/reactions-comments.spec.ts`, `e2e/large-text.spec.ts`, `e2e/map-lost.spec.ts`, `e2e/backdrop.spec.ts`. Expected: all pass. A test that times out is rerun alone with `--workers=1` and both results reported.
- [ ] **Step 4: Screenshots** at 360 × 740 to `C:\Users\keega\Documents\friends-corner-check\`: the map signed in with a count; the map signed out; Layers open; the menu open; the forecast panel; Friends signed out; guiding with Layers below the strip; a peek during a hike.
- [ ] **Step 5: Commit.** "Browser tests hold the friends button, its count, 3D from Layers and the lighter menu"
