# W7 First run and empty states — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Someone new gets going without help: three skippable first-run screens (what Spoorsny is, pick your area and download its map, why location is asked), and every screen with nothing in it says what to do next in one sentence and one action.

**Architecture:** A `FirstRun.svelte` overlay mounted in `routes/+layout.svelte` (never in `routes/+page.svelte`), shown once, controlled by a small store in `lib/first-run.ts`. A shared `EmptyState.svelte` (one sentence, one action, page vocabulary) is used across tracks, friends, purposes, search, filter, hiking history and downloaded maps; W5 uses it for "no forecast saved".

**Tech Stack:** SvelteKit 2 + Svelte 5, Capacitor (`@capacitor/geolocation` permission request), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 2 goal 6, 5.D7, 6 row W7 and the `+page.svelte` overlap note); launch bar in `2026-12-21-launch-design.md` ("a plain explanation before each permission prompt"); UI audit items S5, S6, S12, F8.

**Branch:** `first-run`, wave 1, cut from `main` after `places`, `hike-fixes` and `ui-fixes` merge. Merge early in wave 1 so W5 can use `EmptyState`. Does not touch `MapToolbar.svelte` (W5's) or `routes/+page.svelte` (W3's). Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- Colours only from the fynbos palette tokens in `app/src/app.css`; page vocabulary (`.ks-btn`, `.ks-btn-primary`); no cream or terracotta. Type sizes from `--ks-text-*`.
- First run: three screens, skippable from each, shown once; screen 2 shows the download size before downloading; screen 3 explains location before the system prompt and asks only on the hiker's tap.
- Empty states: one sentence and one action each; a filter that hides everything says it is the filter (audit F8).
- First run lives in `+layout.svelte`, never in `routes/+page.svelte`.
- Svelte 5 trims edge whitespace: compare normalised text. Playwright only with `--workers=2`.
- The owner's yes before any push, server deploy, tile upload, or bucket/secret change.

## Review Focus

- **Every existing Playwright spec**: the first-run overlay must not cover them; the config sets the done flag for all specs but the first-run one. Test in Task 2.
- **First run opened from a shared link (`/route/<id>` or `/f/<code>`)**: the hiker lands where the link points; first run waits until they next open the home page. Test in Task 2.
- **Download chosen on first run with no signal**: the screen says the map will download when there's a connection, and Skip still works. Test in Task 2.
- **Location refused at the system prompt**: first run ends normally; the map works without position. Test in Task 2.
- **The web (no region packs)**: screen 2 is "pick your area" only, no download line. Test in Task 2.

---

### Task 1: `EmptyState.svelte`

**Files:**
- Create: `app/src/lib/components/EmptyState.svelte`
- Test: `app/src/lib/components/EmptyState.test.ts`

**Interfaces:**
- Produces: props `{ text: string; action?: { label: string; href?: string; run?: () => void } }`. Renders a `<p>` and, when given, one `.ks-btn-primary` (a link with `href`, else a button).

- [ ] **Step 1: Failing tests** — text renders; an `href` action renders an `<a class="ks-btn ks-btn-primary">`; a `run` action renders a button that calls it; no action renders no button.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/components/EmptyState.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "EmptyState: one sentence and one action"`

### Task 2: First run

**Files:**
- Create: `app/src/lib/first-run.ts`, `app/src/lib/components/FirstRun.svelte`
- Modify: `app/src/routes/+layout.svelte` (mount it), `app/playwright.config.ts` (and `playwright.subpath.config.ts`, `playwright.published.config.ts`: `use.storageState` with the done flag), `app/e2e/first-run.spec.ts` (create; clears the flag)
- Test: `app/src/lib/first-run.test.ts`, `app/src/lib/components/FirstRun.test.ts`

**Interfaces:**
- Consumes: `offeredRegions`, `manifest()`, `downloadRegionPack`, `regionPacksAvailable` (`region-packs.ts`); `currentRegion` (`region.ts`); `startLive` (`lib/position/live.ts`, with `ask` from the tap).
- Produces:
  ```ts
  export const FIRST_RUN_KEY = 'ks-first-run-done';
  export function shouldShowFirstRun(path: string, stored: string | null): boolean; // home page only, not yet done
  export function finishFirstRun(): void;
  ```
  Screens: (1) "Spoorsny: local, sourced write-ups, and safety first." with three one-line points; (2) Pick your area (the offered regions) and, in the app, `Download its map (48 MB)`; (3) "Your position shows where you are on the trail. It stays on your phone unless you share a hike." with `Allow location` (starts the system prompt) and `Not now`. Skip on every screen.

- [ ] **Step 1: Failing tests** — `shouldShowFirstRun('/', null)` true; `('/route/x', null)` false; `('/', '1')` false; FirstRun steps through three screens; Skip calls `finishFirstRun`; screen 2 in the app shows the size from the manifest before any download call, and on the web shows no download line; Allow location calls `startLive` only on the tap; a refused prompt still finishes.
- [ ] **Step 2: Run** `npx vitest run src/lib/first-run.test.ts src/lib/components/FirstRun.test.ts` → FAIL.
- [ ] **Step 3: Implement**, including the Playwright configs' storage state (a file under `app/e2e/` with the flag set).
- [ ] **Step 4: Run** → PASS; `npx playwright test e2e/first-run.spec.ts e2e/map.spec.ts e2e/search.spec.ts --workers=2` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "First run: what Spoorsny is, your area and its map, and why location is asked"`

### Task 3: Empty states across the app

**Files:**
- Modify: `app/src/routes/tracks/+page.svelte` ("No tracks yet. Record a hike or import a GPX file." · Import GPX; in the app Record), `app/src/routes/friends/+page.svelte` (signed out: "Sign in to see your friends' hikes." · Sign in, audit S12), `app/src/lib/components/PurposeList.svelte` / `purpose-views.ts` (nothing in this region: the other region that has some, audit S5, S6; keep `ui-fixes`' wording where it already does this), `app/src/lib/components/SearchBox.svelte` ("Nothing called "x" here." · Search all regions), `app/src/lib/components/FilterControl.svelte` and its list ("Your filter hides every route." · Clear filter, audit F8), `app/src/lib/components/HikeLog.svelte` (no hikes on this route: "You haven't logged this route yet." · Log a past hike), `app/src/lib/components/DownloadedMaps.svelte` ("No maps on this phone yet." · Download Cape Town (48 MB))
- Test: the matching `*.test.ts` beside each

- [ ] **Step 1: Failing tests** — each state renders its sentence (normalised) and exactly one primary action; the filter state's action clears the filter; search's action widens to all regions.
- [ ] **Step 2: Run** `npx vitest run src/routes/tracks src/routes/friends src/lib/components` → FAIL on the new assertions.
- [ ] **Step 3: Implement** with `EmptyState`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Empty screens say what to do next, in one sentence and one action"`

### Task 4: End to end

**Files:**
- Modify: `app/e2e/first-run.spec.ts`, `app/e2e/tracks.spec.ts`, `app/e2e/search.spec.ts`

- [ ] **Step 1: Extend the specs** — a fresh profile sees first run on `/`, can Skip, and doesn't see it again after reload; `/route/<id>` fresh shows no first run; My tracks empty shows Import GPX; a search with no result shows the empty state.
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/first-run.spec.ts e2e/tracks.spec.ts e2e/search.spec.ts e2e/purposes.spec.ts --workers=2` → PASS.
- [ ] **Step 3: Commit** — `git commit -m "e2e: first run once, and the empty states"`
