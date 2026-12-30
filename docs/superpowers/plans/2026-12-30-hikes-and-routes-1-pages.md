# Hikes and Routes to follow, plan 1 of 3: the rule, the pages and the map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The hiker sees one list of Hikes, each with its own line, and one list of Routes to follow, quiet on the map, with no "track" anywhere; every recording is a hike from now on.

**Architecture:** One pure module, `app/src/lib/library/`, states the design's moving rule: given today's hikes and tracks it says which hikes there are, which line each owns, and which tracks are routes to follow. This plan uses it two ways: once to adopt recordings that have no hike (a real private hike with the track's id, written through the existing stores and sync), and always as the read model the new pages and the map draw from. Storage, sync and the server are untouched here; plan 2 moves the data beneath the same read model, plan 3 adds the movable start and end.

**Tech Stack:** SvelteKit, Svelte 5 runes, TypeScript, Vitest, Playwright, MapLibre GL. App-only: no server, no API change.

**Spec:** `docs/superpowers/specs/2026-12-30-hikes-and-routes-to-follow-design.md`

## The three plans

1. **This one.** App-only, ships on its own.
2. **The merge beneath.** Server migration (hike owns its line, `track` becomes `own_route`), `/api/v2`, the phone's stores moved, one sync. Written when this one is merged, from the same rule and its fixtures.
3. **Start and end that can be moved.** The two marks, the cut before hidden ends, the handles on the hike's page. Needs plan 2.

## Global Constraints

- Names shown: **Hikes** and **Routes to follow**. No "Your", no "My". The word "track" appears in nothing a hiker reads; "GPX" only in "Import GPX" and "Export GPX".
- A hike adopted from a recording has **the track's id as its id**, visibility `PRIVATE`, title = the track's name, date = the local day of its first point.
- Adoption never runs for a signed-in hiker before a sync in this session has pulled hikes and tracks: a hike not yet pulled would be taken for a missing one.
- A tombstone never brings anything back. Nothing is deleted by this plan.
- **A recording that runs past its hike's end is not given to that hike in this plan.** Until plan 3 can cut it, attaching it would show friends the way home. Such a recording (the rule's `pair`) is adopted as its own hike that only the hiker sees, as "ended earlier" already does today; plan 3 joins the two and sets the end.
- Hikes on the map: `--ks-accent-fill` (`#2f5d4e`), 2.4 px, opacity 0.7, under the map's labels. Chosen: 4.2 px, opacity 1, pale casing. Routes to follow: `#1b2420`, 2.6 px, dash `[0.8, 2.4]`. `TRACK_COLOUR` (`#7c3aed`) is removed.
- Pages use the open list of the lighter look (`.ks-group` rows on `--ks-page`), no bordered boxes; system type, sentence case; tokens, not hex, in page CSS.
- Every feature has a Playwright test tagged `@core`. Locally: `npx playwright test <spec> --workers=3`, one suite at a time, built by Playwright (never `E2E_REUSE=1` over a hand build).
- Commits carry no Co-Authored-By trailer. Nothing is pushed without the owner's yes.

## Review Focus

- **Two devices adopt the same recording offline.** Both make hike id = track id; after sync there is one hike, not two. (Task 2)
- **A hiker with 400 hikes.** `/hikes` renders rows without drawing 400 full lines: shapes come from the simplified line, capped at 40 points. (Task 3)
- **A track whose points have not downloaded (`needsFile`).** Its hike's row shows figures from the record and a plain mark for the shape; Show on map and Follow are disabled with "Downloading…". (Tasks 3, 5)
- **A recording with no times or one point.** Not adopted, not a route to follow either: it stays out of both lists and is counted in a one-line note on `/routes` ("1 recording could not be read."). (Tasks 1, 6)
- **A hike deleted on another phone after its recording was adopted here.** The tombstone wins: the adopted hike is not made again (its id is the track's, and that id now has a tombstone). (Task 2)

---

## File structure

| File | Responsibility |
|---|---|
| `app/src/lib/library/rule.ts` (new) | The moving rule, pure: `library(hikes, tracks)` |
| `app/src/lib/library/adopt.ts` (new) | Writes the hikes the rule says are missing, once it is safe |
| `app/src/lib/library/list.ts` (new) | Search, filters, grouping, sorting, totals and row text, pure |
| `app/src/lib/library/shape.ts` (new) | A line's small drawing as an SVG path |
| `app/src/lib/library/store.ts` (new) | `ownHikes`, `ownRoutes`, on-the-map actions |
| `app/src/routes/hikes/+page.svelte` (new) | The Hikes list |
| `app/src/routes/routes/+page.svelte` (new, from `tracks/+page.svelte`) | Routes to follow |
| `app/src/routes/tracks/+page.svelte` | Becomes a forward to `/routes` |
| `app/src/routes/hike/+page.svelte` | Gains the line's actions and the edit form |
| `app/src/lib/tracks/layer.ts` | The new look; `kind` on each feature |
| `app/src/lib/tracks/save-recording.ts`, `EndHikeSheet.svelte`, `UnsavedTrack.svelte`, `TrackButton.svelte` | A recording is always a hike |
| `app/src/lib/components/MapToolbar.svelte` | The menu's rows |

---

### Task 1: The moving rule

**Files:**
- Create: `app/src/lib/library/rule.ts`, `app/src/lib/library/rule.test.ts`, `app/src/lib/library/fixtures.ts`

**Interfaces:**
- Consumes: `Hike` (`$lib/data/types`), `SavedTrack` (`$lib/tracks/store`), `byHand` (`$lib/journal/store`).
- Produces:

```ts
export interface OwnHike { hike: Hike; line: SavedTrack | null }
export interface Adoption { id: string; title: string; date: string | null; startedAt: string | null; finishedAt: string | null; trackId: string }
export interface Pairing { hikeId: string; trackId: string }
export interface Library {
  hikes: OwnHike[];        // live hikes, each with the line it owns, newest first
  routes: SavedTrack[];    // imported tracks no live hike owns
  adopt: Adoption[];       // recorded tracks that need a hike made
  pair: Pairing[];         // a hike with no line and its recording, split by "ended earlier"
  unread: number;          // recorded tracks that are neither (no times, or under two points)
}
export function library(hikes: Hike[], tracks: SavedTrack[], tombstones?: ReadonlySet<string>): Library
```

`fixtures.ts` exports `hikeOf(partial)` and `trackOf(partial)` builders and `CASES`, one named case per row of the spec's table; plan 2 runs the same cases against the server.

- [ ] **Step 1: Write the failing tests** in `rule.test.ts`, one per row of the spec's "Moving what exists" table:

```ts
it('a track a live hike points at is that hike’s line, and is nowhere else', () => {
  const lib = library([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1', source: 'recorded' })]);
  expect(lib.hikes).toHaveLength(1);
  expect(lib.hikes[0].line?.id).toBe('t1');
  expect(lib.routes).toEqual([]); expect(lib.adopt).toEqual([]);
});
it('a recorded track no hike points at is adopted under its own id, titled by its name, dated by its first point', () => {
  const t = trackOf({ id: 't2', source: 'recorded', name: 'Tokai morning', startedAt: Date.parse('2026-12-21T06:10:00+02:00'), endedAt: Date.parse('2026-12-21T09:00:00+02:00') });
  expect(library([], [t]).adopt).toEqual([{ id: 't2', trackId: 't2', title: 'Tokai morning', date: '2026-12-21', startedAt: new Date(t.startedAt!).toISOString(), finishedAt: new Date(t.endedAt!).toISOString() }]);
});
it('an imported track no hike points at is a route to follow', () => {
  expect(library([], [trackOf({ id: 't3', source: 'imported' })]).routes.map((r) => r.id)).toEqual(['t3']);
});
it('an imported track a hike points at is that hike’s line, not a route', () => {
  const lib = library([hikeOf({ id: 'h4', trackId: 't4' })], [trackOf({ id: 't4', source: 'imported' })]);
  expect(lib.routes).toEqual([]); expect(lib.hikes[0].line?.id).toBe('t4');
});
it('a live recording whose hike was deleted is adopted; the deleted hike stays deleted', () => {
  const lib = library([hikeOf({ id: 'h5', trackId: 't5', deleted: true })], [trackOf({ id: 't5', source: 'recorded' })]);
  expect(lib.hikes).toEqual([]); expect(lib.adopt.map((a) => a.id)).toEqual(['t5']);
});
it('a tombstone under the track’s own id stops adoption', () => {
  expect(library([hikeOf({ id: 't6', trackId: 't6', deleted: true })], [trackOf({ id: 't6', source: 'recorded' })]).adopt).toEqual([]);
  expect(library([], [trackOf({ id: 't6', source: 'recorded' })], new Set(['t6'])).adopt).toEqual([]);
});
it('a deleted track is nothing, and its hike has no line', () => {
  const lib = library([hikeOf({ id: 'h7', trackId: 't7' })], [trackOf({ id: 't7', deleted: true })]);
  expect(lib.hikes[0].line).toBeNull(); expect(lib.routes).toEqual([]); expect(lib.adopt).toEqual([]);
});
it('of two hikes on one track the older takes the line', () => {
  const lib = library([hikeOf({ id: 'new', trackId: 't8', startedAt: '2026-12-02T08:00:00Z' }), hikeOf({ id: 'old', trackId: 't8', startedAt: '2026-12-01T08:00:00Z' })], [trackOf({ id: 't8' })]);
  expect(lib.hikes.find((h) => h.hike.id === 'old')?.line?.id).toBe('t8');
  expect(lib.hikes.find((h) => h.hike.id === 'new')?.line).toBeNull();
});
it('a hike with no line and a recording of the same day whose times overlap it are paired, not adopted', () => {
  const h = hikeOf({ id: 'h9', trackId: null, date: '2026-12-21', startedAt: '2026-12-21T05:00:00Z', finishedAt: '2026-12-21T07:30:00Z' });
  const t = trackOf({ id: 't9', source: 'recorded', startedAt: Date.parse('2026-12-21T05:01:00Z'), endedAt: Date.parse('2026-12-21T08:10:00Z') });
  const lib = library([h], [t]);
  expect(lib.pair).toEqual([{ hikeId: 'h9', trackId: 't9' }]); expect(lib.adopt).toEqual([]);
});
it('a hike logged by hand is never paired', () => {
  expect(library([hikeOf({ id: 'h10', trackId: null, date: '2026-12-21', startedAt: null, finishedAt: null })], [trackOf({ id: 't10', source: 'recorded', startedAt: Date.parse('2026-12-21T05:01:00Z'), endedAt: Date.parse('2026-12-21T08:10:00Z') })]).pair).toEqual([]);
});
it('a recording with no times or under two points is counted unread, not adopted', () => {
  expect(library([], [trackOf({ id: 't11', source: 'recorded', startedAt: null, endedAt: null })])).toMatchObject({ adopt: [], routes: [], unread: 1 });
});
it('hikes come newest first, by when they started, else their date', () => { /* three hikes, assert ids in order */ });
```

- [ ] **Step 2: Run** `npx vitest run src/lib/library/rule.test.ts` — Expected: FAIL, `library` is not defined.
- [ ] **Step 3: Implement `library` in `rule.ts`.** "Overlap" for pairing: the track's `[startedAt, endedAt]` and the hike's `[startedAt, finishedAt]` share at least one minute, and the track's local day equals `hike.date`. A track is paired with at most one hike (the one whose start is nearest) and a hike with at most one track.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `git add app/src/lib/library && git commit -m "The rule that says which walk owns which line, and which lines are routes to follow"`

### Task 2: Adopting recordings

**Files:**
- Create: `app/src/lib/library/adopt.ts`, `app/src/lib/library/adopt.test.ts`
- Modify: `app/src/lib/journal/store.ts` (add `adoptHike`), `app/src/lib/sync/sync.ts` (call after a pull), `app/src/routes/+layout.svelte` (call when signed out)

**Interfaces:**
- Consumes: `library`, `Adoption`, `Pairing` (Task 1); `hikes`, `updateHike`, `journalLoaded` (`journal/store`); `trackRecords`, `tracksLoaded` (`tracks/store`).
- Produces:

```ts
// journal/store.ts
export async function adoptHike(a: Adoption): Promise<Hike>   // id = a.id, PRIVATE, shareConfirmed true, pending true; a no-op returning the existing hike if that id exists, live or deleted
// library/adopt.ts
export async function adoptRecordings(): Promise<{ adopted: number }>   // adopts the rule's `adopt` and, as private hikes of their own, the tracks in its `pair`
```

- [ ] **Step 1: Write the failing tests** (`adopt.test.ts`, with the stores reset as `tracks/store.test.ts` does):

```ts
it('makes one private hike for a recording that has none, under the track’s id', async () => {
  await seedTrack({ id: 't1', source: 'recorded', name: 'Morning' });
  expect(await adoptRecordings()).toEqual({ adopted: 1 });
  const h = get(hikes).get('t1')!;
  expect(h).toMatchObject({ trackId: 't1', title: 'Morning', visibility: 'PRIVATE', pending: true, deleted: false });
});
it('does nothing the second time', async () => { /* run twice: second returns { adopted: 0 }, hikes size unchanged */ });
it('leaves a split hike without a line, and keeps its recording as a hike only the hiker sees', async () => {
  /* seed hike h9 (FRIENDS, no line) and track t9 as in Task 1; expect get(hikes).get('h9')!.trackId toBeNull() and get(hikes).get('t9') toMatchObject({ trackId: 't9', visibility: 'PRIVATE' }) */
});
it('does not bring back a hike deleted under the track’s id', async () => { /* seed tombstone hike id t6 + track t6: adopted 0 */ });
it('two devices that adopt the same recording offline end as one hike', async () => {
  /* device A and device B (two store instances over fake-indexeddb) each adopt t1; apply A’s hike to B with applyServerHike: get(hikes).size on B stays 1 */
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/library/adopt.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement `adoptHike` and `adoptRecordings`.** `adoptRecordings` waits for `journalLoaded` and `tracksLoaded`, reads `library(...)`, calls `adoptHike` for each `adopt` and for the track of each `pair` (never `updateHike` on the paired hike). It takes the tombstone set from `hikes` (deleted ones are kept in the map).
- [ ] **Step 4: Call it.** In `sync/sync.ts` `runOnce`, after `pull` and `pullTracks` have both succeeded, `await adoptRecordings()` then let the usual push send what it made. In `+layout.svelte`, when there is no session once both stores have loaded. Never elsewhere.
- [ ] **Step 5: Test the guard** in `sync/sync.test.ts`: `it('adopts nothing when the pull of hikes or of tracks failed', ...)` — a fake client whose `GET /tracks` rejects; expect no hike with the track's id.
- [ ] **Step 6: Run** `npx vitest run src/lib/library src/lib/sync src/lib/journal` — Expected: PASS.
- [ ] **Step 7: Commit** `-m "A recording with no hike becomes a hike only you see, once, the same on every device"`

### Task 3: The list's logic and the line's shape

**Files:**
- Create: `app/src/lib/library/list.ts`, `list.test.ts`, `shape.ts`, `shape.test.ts`

**Interfaces:**
- Consumes: `OwnHike` (Task 1); `SHARE_WITH`, `visibilityOf`, `ownTitle` (`journal/store`); `trackRegion` (`tracks/layer`); `simplify` (`tracks/simplify`); `fmtKm`-style formatters already used by `trackLine` (`tracks/store`).
- Produces:

```ts
export interface Row { id: string; title: string; day: string; figures: string; about: string; region: string | null; regionLabel: string; year: number | null; km: number; climbM: number; photos: number; visibility: Visibility; onMap: boolean; hasLine: boolean; waiting: boolean; shape: string | null; search: string }
export interface Filters { text: string; year: number | null; region: string | null; photos: boolean; visibility: Visibility | null }
export type GroupBy = 'date' | 'area';
export type SortBy = 'newest' | 'longest' | 'climb';
export interface Group { key: string; heading: string; note: string; rows: Row[] }
export function rowOf(h: OwnHike, ctx: { routeTitle: (id: string) => string | null; routeRegion: (id: string) => string | null; photos: (hikeId: string) => number }): Row
export function filter(rows: Row[], f: Filters): Row[]
export function group(rows: Row[], by: GroupBy, sort: SortBy): Group[]
export function totals(rows: Row[]): string            // "23 hikes · 214 km · 11,480 m climbed"
export function years(rows: Row[]): number[]; export function regions(rows: Row[]): { id: string; label: string }[]
// shape.ts
export function shapePath(line: [number, number][][], size?: number, maxPoints?: number): string | null   // SVG path in a size×size box (default 54, 40 points), 5 px margin, north up, aspect kept; null under two points
```

- [ ] **Step 1: Write the failing tests.** Assert, with fixtures from Task 1:

```ts
expect(totals(rows)).toBe('3 hikes · 29.4 km · 1,670 m climbed');
expect(totals([byHandRow])).toBe('1 hike');                                   // counts, adds no figures
expect(group(rows, 'date', 'newest').map((g) => [g.heading, g.note])).toEqual([['December 2026', '2 hikes · 19.6 km'], ['November 2026', '1 hike · 9.8 km']]);
expect(group(rows, 'area', 'newest').map((g) => g.heading)).toEqual(['Table Mountain & the Peninsula', 'Cederberg']);  // most hikes first
expect(group([noDateRow], 'date', 'newest')[0].heading).toBe('No date');
expect(group([farRow], 'area', 'newest')[0].heading).toBe('Elsewhere');       // no region
expect(filter(rows, { ...none, text: 'skel' }).map((r) => r.id)).toEqual(['h-skeleton']);   // case-blind, accents folded, over title, route name, area, words
expect(filter(rows, { ...none, photos: true }).every((r) => r.photos > 0)).toBe(true);
expect(rowOf(waitingHike, ctx)).toMatchObject({ waiting: true, shape: null, hasLine: true });
expect(rowOf(recorded, ctx).figures).toBe('11.2 km · 640 m · 3 h 50');         // time is start to end
expect(rowOf(recorded, ctx).about).toBe('Tokai · Friends · 6 photos');
expect(shapePath([[[18.4, -34.0], [18.5, -34.1]]])).toMatch(/^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/);
expect(shapePath([[[18.4, -34.0]]])).toBeNull();
expect((shapePath(longLine)!.match(/L/g) ?? []).length).toBeLessThanOrEqual(39);
```

- [ ] **Step 2: Run** `npx vitest run src/lib/library/list.test.ts src/lib/library/shape.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** A hike's region: its route's region when it has a route, else `trackRegion(line)`, else none. Figures come from the line; a hike with no line uses `hike.summary.actual` where it has one.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `-m "The Hikes list can be searched, filtered, grouped by month or area and sorted, and draws each walk's shape"`

### Task 4: The read model as stores, and the map actions

**Files:**
- Create: `app/src/lib/library/store.ts`, `store.test.ts`

**Interfaces:**
- Consumes: `library` (Task 1); `visibleHikes` (`journal/store`); `savedTracks`, `setTrackVisible` (`tracks/store`).
- Produces:

```ts
export const ownHikes: Readable<OwnHike[]>
export const ownRoutes: Readable<SavedTrack[]>
export const unreadRecordings: Readable<number>
export function setOnMap(lineId: string, on: boolean): Promise<void>
export function showOnMap(lineIds: string[]): Promise<void>    // turns these on, leaves others as they are
export function hideAll(): Promise<void>                       // every hike's line and every route off
export function kindOfLine(id: string): 'hike' | 'route' | null
```

- [ ] **Step 1: Failing tests:** `ownHikes` and `ownRoutes` follow the stores; `hideAll` leaves no `visible` track; `kindOfLine` says `'hike'` for a track a live hike owns and `'route'` for an unowned import.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `-m "Hikes and routes to follow as the pages and the map read them"`

### Task 5: The Hikes page and the menu

**Files:**
- Create: `app/src/routes/hikes/+page.svelte`, `app/src/routes/hikes/page.test.ts`, `app/e2e/hikes.spec.ts`
- Modify: `app/src/lib/components/MapToolbar.svelte:327-334`, `app/src/lib/seo/seo.ts` (noindex list), `app/e2e/lighter-look.spec.ts` (menu rows)

**Interfaces:**
- Consumes: Tasks 3 and 4; `hikeSummaryHref` (`hike/summary-view`); `EmptyState`; `NATIVE`.
- Produces: the address `/hikes`; `?group=area|date`, `?sort=`, `?q=` kept in the address so Back returns to the same list.

- [ ] **Step 1: Write the browser tests** (`hikes.spec.ts`, each tagged `@core`, seeding IndexedDB as `e2e/tracks.spec.ts` does):
  - `the menu lists Hikes with its count and Routes to follow under Planning, and no "My tracks" or "Your hikes"`.
  - `Hikes shows a recorded hike once, with its shape, figures and who sees it` — one hike with a track: exactly one row; `page.getByText('track', { exact: false })` has count 0.
  - `grouping by area folds regions with counts, and by date gives months with totals`.
  - `search narrows the list, and Show these on the map turns on only what is listed`.
  - `the eye puts a hike's line on the map and takes it off` — then on `/`, `map.queryRenderedFeatures` has the line.
  - `with no hikes the page says what a hike is` — and offers "Record" in the app build, and says hikes are logged from a route's page.
- [ ] **Step 2: Run** `npx playwright test e2e/hikes.spec.ts --workers=3` — Expected: FAIL (404).
- [ ] **Step 3: Build the page.** Header `Hikes` and `totals`; `.ks-input` search; chips (All, each of `years`, each of `regions`, With photos, Friends / Only you); a "Group by" pair (Date, Area) and a sort menu; groups as `<section>` with a heading and note, area groups as `<details>`; a row is a link to `hikeSummaryHref` with the shape (`<svg viewBox="0 0 54 54">` and `shapePath`, stroke `var(--ks-accent-fill)`), title, `day · figures`, `about`, and beside it a 44 px eye button (`aria-pressed`, label `Show {title} on the map`). Rows over 60 render in steps of 60 as the list scrolls.
- [ ] **Step 4: The menu.** Under "Your record": `counted('Hikes', '/hikes', $ownHikes.length)` (shown signed in or not) and Places you've been. A new group "Planning": `counted('Routes to follow', '/routes', $ownRoutes.length)`.
- [ ] **Step 5: Run** the spec and `npx vitest run src/routes/hikes` — Expected: PASS. Run `npm run check`.
- [ ] **Step 6: Commit** `-m "Hikes: every walk you did in one list, by month or by area, with its shape and a way to find it"`

### Task 6: Routes to follow

**Files:**
- Create: `app/src/routes/routes/+page.svelte` (moved from `tracks/+page.svelte` with `git mv`), `app/e2e/routes-to-follow.spec.ts`
- Modify: `app/src/routes/tracks/+page.svelte` (a forward), `app/src/lib/tracks/opened.ts` and `app/src/lib/native/start.ts` (land on `/routes`), `app/e2e/tracks.spec.ts` (addresses and words)

**Interfaces:**
- Consumes: `ownRoutes`, `unreadRecordings`, `setOnMap` (Task 4); `rowOf`-style shape via `shapePath` (Task 3); `logHike`.
- Produces: `/routes`, `/routes?id=<id>`; `/tracks` and `/tracks?id=` forward there, and to `/hike?id=` when the id is a hike's line.

- [ ] **Step 1: Browser tests** (`@core`):
  - `an imported GPX is a route to follow, drawn dotted on the map, and is not in Hikes`.
  - `I walked this asks the day and who sees it, makes a hike with the line, and takes it out of Routes to follow`.
  - `/tracks forwards to Routes to follow, and a hike's old track address opens the hike`.
  - `a recording that could not be read is counted in one line` — "1 recording could not be read."
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Build.** The list shows `ownRoutes` only, rows as in Task 5 less day and who-sees. The open route offers Show on map, Follow, Follow in reverse, Export GPX, Delete, and "I walked this" (the present "Add as a hike" form, retitled, with the day asked). The hike form for an owned track is removed from this page (it moves in Task 7). Heading `Routes to follow`; every "track" in the page's words becomes "route".
- [ ] **Step 4: Run** the spec, `e2e/tracks.spec.ts` and `npx vitest run src/routes` — Expected: PASS.
- [ ] **Step 5: Commit** `-m "Routes to follow: the lines you mean to walk, apart from the walks you did"`

### Task 7: One hike's page takes the line's actions

**Files:**
- Modify: `app/src/routes/hike/+page.svelte`, `app/src/lib/components/DeleteHike.svelte`, `app/e2e/hike-page.spec.ts` (create if absent)

**Interfaces:**
- Consumes: `trackOf` (`hike/summary-view`), `trackRequest`, `guidance`, `trackGpx`, `deleteTrack`, `deleteHike`, `updateHike`.
- Produces: nothing new for later tasks.

- [ ] **Step 1: Browser tests** (`@core`):
  - `a hike's page shows its line on the map, follows it again, and exports it as GPX`.
  - `Edit changes the title and the words of a hike off a written route`.
  - `deleting a hike says its line goes too, and both are gone from Hikes and from the map` — the dialog reads "Delete this hike? Its line is deleted too."; after it, `ownRoutes` does not gain the line.
  - `a hike whose line is still downloading says so and cannot be followed yet`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Build.** Under the figures: "Show on map" and "Follow again" (with "in reverse" beside it); then, quiet, "Edit", "Change who sees it", "Export GPX", "Delete". `DeleteHike` deletes the hike and its track together (track tombstone first, then hike), and its text no longer says the track stays.
- [ ] **Step 4: Run** the spec and `npx vitest run src/lib/components/DeleteHike.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `-m "A hike's own page shows it on the map, follows it again, exports it, and deletes its line with it"`

### Task 8: Quiet lines on the map

**Files:**
- Modify: `app/src/lib/tracks/layer.ts`, `layer.test.ts`, `app/src/lib/map/view/tap-gather.ts`, `app/src/lib/map/view/cards.ts`, `app/src/lib/map/view/hiking-layers.ts`, `app/e2e/map-own-lines.spec.ts` (new)

**Interfaces:**
- Consumes: `kindOfLine` (Task 4).
- Produces:

```ts
export function tracksGeoJson(tracks: SavedTrack[], kind: (id: string) => 'hike' | 'route' | null, chosen?: string | null): GeoJSON.FeatureCollection
// each line feature: properties { id, name, kind: 'hike' | 'route', chosen: boolean }
export const OWN_LINE_LAYERS = ['own-hikes-line', 'own-chosen-casing', 'own-chosen-line', 'own-routes-line', 'my-tracks-marks', 'my-tracks-mark-label'] as const
```

- [ ] **Step 1: Unit tests** in `layer.test.ts`: a hike's line has `kind: 'hike'`; a route's `kind: 'route'`; only the chosen id has `chosen: true`; `myTrackLayers()` paints `own-hikes-line` `#2f5d4e` width 2.4 opacity 0.7, `own-routes-line` `#1b2420` with `'line-dasharray': [0.8, 2.4]`, and no layer uses `#7c3aed`.
- [ ] **Step 2: Browser tests** (`@core`): `two hikes switched on are thin green lines and a route to follow is dotted`; `tapping a hike's line thickens it and names it, and the card opens the hike` — card title, `day · distance`, link to `/hike?id=`.
- [ ] **Step 3: Run** both — Expected: FAIL.
- [ ] **Step 4: Implement.** `own-hikes-line` goes before the first symbol layer; the chosen pair above it. A tap on a hike's line sets the chosen id (a store in `map/view/cards.ts`) and shows the card; a tap elsewhere clears it. A route's card says "Route to follow" and opens `/routes?id=`. Remove `TRACK_COLOUR`; update `hiking-layers.ts` to the new layer ids.
- [ ] **Step 5: Run** unit and browser tests, and `e2e/tracks.spec.ts` — Expected: PASS.
- [ ] **Step 6: Commit** `-m "Your lines sit quietly on the map: thin green for hikes, dotted for routes to follow, and the one you tap stands out"`

### Task 9: A recording is always a hike, and the words

**Files:**
- Modify: `app/src/lib/tracks/save-recording.ts`, `save-recording.test.ts`, `app/src/lib/components/EndHikeSheet.svelte`, `UnsavedTrack.svelte`, `TrackButton.svelte`, `HikeLog.svelte:483`, `app/src/routes/settings/+page.svelte`, `app/src/routes/account/+page.svelte`, `app/src/routes/privacy/+page.svelte`, `app/src/lib/map/guidance.ts`, `app/src/lib/hike/recording.ts`, `app/src/lib/hike/unsaved-track.ts`, and their tests and specs

**Interfaces:**
- Consumes: `saveRecording`, `adoptHike` (Task 2).
- Produces: `saveRecording(input)` returns `{ trackId: string; hikeId: string }`: `hikeId` is never null. `SaveRecordingInput.asHike` is removed; with no hike form filled in, the hike is `PRIVATE` and titled by the recording's default name.

- [ ] **Step 1: Unit tests** in `save-recording.test.ts`: `it('saves a hike only the hiker sees when no hike was asked for', ...)` expects `hikeId` set, visibility `PRIVATE`, `trackId` linked; `it('a hike said to have ended earlier is saved without a line, and what was recorded is a second hike only the hiker sees', ...)` (today's `apart`, kept until plan 3 can cut).
- [ ] **Step 2: A words test**, `app/src/words.test.ts`: reads every `.svelte` and `.ts` under `src/` that is not a test and fails on the strings `My tracks`, `Your hikes`, and on `track` inside text a hiker reads in the files listed above (a list of allowed identifiers and code comments is kept in the test).
- [ ] **Step 3: Run** `npx vitest run src/lib/tracks/save-recording.test.ts src/words.test.ts` — Expected: FAIL.
- [ ] **Step 4: Implement.** `EndHikeSheet`'s `NO_LINE` text `alone` goes (nothing is filed "on its own" any more); `apart` stays as it reads, and `kept` says "stays there for you to save as a hike or clear". `UnsavedTrack` reads "{figures}. Save it as a hike, or clear it?". `TrackButton` saves a hike. "Your hikes here" becomes "Hikes here". Settings' "Your hikes and notes" becomes "Hikes and notes". The privacy policy says hikes and routes to follow.
- [ ] **Step 5: Browser test** (`@core`, in `e2e/recorder.spec.ts` or the spec that saves a recording today): `a recording saved without the hike form is one hike in Hikes, seen only by you, and is not in Routes to follow`.
- [ ] **Step 6: Run** `npm test`, `npm run check`, then `npx playwright test --grep "@core" --workers=3` — Expected: PASS.
- [ ] **Step 7: Commit** `-m "Every recording is a hike, and nothing the app says calls a walk a track"`

---

## After the last task

- Run the whole unit suite and the `@core` suite once more on the finished branch.
- Build the Android app (`npm run build:native` in the main checkout, which has the fonts and maps) and check on the emulator: Hikes, Routes to follow, a recording saved as one hike.
- Ask the owner before pushing; pushing `main` publishes the site. No server deploy is needed for this plan.
