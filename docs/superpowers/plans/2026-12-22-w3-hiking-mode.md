# W3 Hiking mode — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start hike puts the map into hiking mode: only what the hike needs is drawn, and a top strip says distance done and left along the route (by the hike's shape), the next landmarks, "close to" notices, off route, and the turn-back time before sunset.

**Architecture:** Hiking mode is a state of the home page, not a new screen: the one `MapView` is told `mode="hiking"` and makes one call into a new `lib/map/view/hiking-layers.ts`, which sets layer visibility and draws the done/to-go line and the off-route line. Every figure comes from pure, unit-tested modules in a new `lib/hike/` (`plan`, `progress`, `ahead`, `notables`, `turnaround`), driven by a session store that survives a reload or Android killing the WebView (`/?hike=<hikeId>`). New components `HikeStrip`, `HikeNotice`, `HikeBar` and `StartHikeSheet` carry the chrome. The existing multi-day "Follow this day" and "Follow a track" guidance start hiking mode rather than living beside it.

**Tech Stack:** SvelteKit 2 + Svelte 5, MapLibre GL 6, `pmtiles` (existing), `@mapbox/vector-tile` + `pbf` (new, pinned exact versions) to read landmarks from the downloaded trails archive, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 1 "On the trail", 3, 4.2, 5.A, 5.D1, 6 row W3, 7 answers 1–5 and Claude's calls, 8).

**Branch:** `hiking-mode`, wave 2, cut from `main` **after W1 (`tap-pick`) has merged** (and after W8 so the strip can use its tokens). Merge **before** W5's last task (it mounts `ReadyCheck` in this plan's `StartHikeSheet`), W4 and W6. Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- Colours only from the fynbos palette tokens in `app/src/app.css`; no cream or terracotta (`palette.test.ts` stays green). `GUIDE_COLOUR` (`guidance.ts`, `#c2410c`) is orange: hiking mode's route uses the accent green for "to go" and a quieter mix for "done"; warnings use the warn tone, never the accent. Type sizes from `--ks-text-*` tokens (W8); the strip uses the largest.
- Map drawing stays cartographic: hiking mode hides layers and restyles the route; it adds no new floating band. Everything lives in the top strip, the bottom bar or a card.
- **`MapView.svelte`: one prop (`mode: 'planning' | 'hiking'`) and one call (`hikingLayersOn(host, () => mode)`), nothing else.** All logic lives in `lib/hike/*` and `lib/map/view/hiking-layers.ts`.
- No second MapLibre instance and nothing that depends on a map behind a hidden view (hidden-tab rAF trap).
- Offline: everything here works with no signal (downloaded pack, route lines, landmarks, position, recording).
- Battery: no animation loops; the position updates at the recorder's rate; battery saver (`power.ts`, 40 m / 30 s) still applies.
- Background fixes arrive in WebView batches about 34 s late: the page jumps to the newest fix and never replays notices one by one.
- No vibration or notification from the page (pocket alerts are W4, native, off by default).
- Starting numbers (builder tunes, spec section 8): off route 40 m with the existing hysteresis (`OFF_ROUTE_M`); landmark "near the route" 60 m; notice window 50–150 m ahead; at most one notice per 500 m walked; turnaround reached within 50 m of the far end or after 150 m of steady fall from the furthest point; joining routes within 100 m; loop when the line ends within 200 m of its start; turn back 30 min before sunset.
- Svelte 5 trims edge whitespace: compare normalised text. Playwright only with `--workers=2`.
- The owner's yes before any push, server deploy, tile upload, or bucket/secret change.
- Route data fields go through the importer's override files, never hand edits to `data/routes.json`.

## Review Focus

- **A burst of 30 late fixes after the screen was off for 10 minutes, passing two landmarks**: the strip jumps to the newest fix, and one notice says "Passed while your screen was off: Breakfast Rock, Waterfall". Test in Task 4.
- **An out-and-back where the hiker turns early (never reaches the end)**: after 150 m of steady fall the strip switches to "to the start" and says "Heading back" once; GPS jitter of ±30 m at the furthest point does not trigger it. Test in Task 3.
- **Starting in the car park 400 m from the line**: "Head to the start · 400 m NE" until first on the line; joining 1 km along counts done from there. Test in Task 3.
- **A reload (or Android killing the WebView) mid-hike**: `/?hike=<id>` comes back to hiking mode with the same plan, furthest point and notices already shown (none repeated). Test in Task 7.
- **A route whose turn-back time is already past at Start** (late afternoon): the strip says "Turn back now to be down before dark" in the warn tone, never a time in the past. Test in Task 5.

---

### Task 1: Route `shape`, from an override file

**Files:**
- Create: `data/route-shapes.json` (`{ "comment": "...", "shapes": { "<routeId>": "loop" | "out-and-back" | "one-way" } }`)
- Modify: `app/scripts/transform.ts` (read and validate the file, as it does `route-titles.json`; throw on an unknown id), `app/src/lib/data/types.ts` (`RouteEntry.shape?: RouteShape`; W2's `routeChips` already draws a Shape chip once the field exists)
- Create: `app/src/lib/hike/shape.ts`
- Test: `app/src/lib/hike/shape.test.ts`, `app/scripts/transform.test.ts`

**Interfaces:**
- Produces: `export type RouteShape = 'loop' | 'out-and-back' | 'one-way'; export const LOOP_CLOSE_M = 200; export function inferShape(coords: Point3[]): RouteShape;` (end within 200 m of start → loop; else out-and-back). The build writes the override's value or nothing; the app calls `inferShape` where unset.

- [ ] **Step 1: Failing tests** — `inferShape` of a line ending 150 m from its start is `loop`, 2 km away is `out-and-back`; transform with `{ shapes: { 'no-such-route': 'loop' } }` throws naming the id; a route listed as `one-way` comes out with `shape: 'one-way'`.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/hike/shape.test.ts scripts/transform.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Seed `route-shapes.json` with the Cape Town routes whose write-ups say they end elsewhere (one-way), citing nothing new: shapes come from the existing write-ups and lines.
- [ ] **Step 4: Run** → PASS; `npm run build:data` succeeds.
- [ ] **Step 5: Commit** — `git commit -m "Routes carry a shape: loop, out-and-back or one-way"`

### Task 2: The hike's line, `lib/hike/plan.ts`

**Files:**
- Create: `app/src/lib/hike/plan.ts`
- Test: `app/src/lib/hike/plan.test.ts`

**Interfaces:**
- Consumes: `assemble` (`lib/data/plan.ts`), `followCoords` (`lib/tracks/follow.ts`), `haversineM` (`snap.ts`), `nearestOnLine` (`profile.ts`), `RouteShape`.
- Produces:
  ```ts
  export type HikeSourceKind = 'route' | 'joined' | 'track' | 'day' | 'free';
  export interface HikePlan {
    source: HikeSourceKind;
    routeIds: string[];          // [] for a track, day or free walk
    label: string;               // 'Skeleton Gorge', 'Up Skeleton Gorge, down Nursery Ravine'
    shape: RouteShape | null;    // null for a free walk
    coords: Point3[];            // the outbound line ([] for a free walk)
    regionId: string;
  }
  export type StartChoice = 'back-same-way' | 'finish-elsewhere' | { joinRouteId: string };
  export const JOIN_M = 100;
  export function joinableRoutes(first: Point3[], candidates: { id: string; coords: Point3[] }[]): { id: string; gapM: number; atM: number }[]; // nearest first, gap ≤ 100 m from first's end or any point of it
  export function joinLines(first: Point3[], second: Point3[], atM: number): Point3[]; // first up to atM, then second (reversed if its end is the nearer)
  export function planFor(route: { id: string; title: string; shape?: RouteShape }, coords: Point3[], choice: StartChoice, regionId: string,
    joined?: { id: string; title: string; coords: Point3[]; atM: number }): HikePlan;
  ```
  Shape by choice: back-same-way → out-and-back (or loop when the line ends within 200 m of its start); finish-elsewhere → one-way; join → loop.

- [ ] **Step 1: Failing tests** — Skeleton up + Nursery down (fixture lines from `data/route-lines.geojson`, trimmed) join with `gapM < 100` and `planFor(...)` gives `shape: 'loop'` and label `Up Skeleton Gorge, down Nursery Ravine`; a candidate 300 m away is not offered; `back-same-way` on Skeleton gives `out-and-back`; `finish-elsewhere` gives `one-way`.
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/plan.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike plan: one line from a route, two joined routes, a track or a day"`

### Task 3: Distance done and left, `lib/hike/progress.ts`

**Files:**
- Create: `app/src/lib/hike/progress.ts`
- Test: `app/src/lib/hike/progress.test.ts`

**Interfaces:**
- Consumes: `routeStatus`, `OFF_ROUTE_M` (`lib/position/route-status.ts`), `locateOnLine`, `nearestOnLine`, `totalDistanceM` (`profile.ts`), `pointReadout` (`guidance.ts`), `HikePlan`, `Fix`.
- Produces:
  ```ts
  export type Phase = 'to-start' | 'out' | 'back' | 'free';
  export interface HikeProgress {
    phase: Phase;
    doneM: number;                       // walked along the plan (both legs on an out-and-back); free walk: breadcrumb length
    leftM: number | null;                // null on a free walk
    leftLabel: 'to the turnaround' | 'to the start' | 'to the end' | null;
    alongM: number | null;               // position on the outbound line
    furthestM: number;                   // furthest alongM reached
    joinedAtM: number | null;            // where the hiker first came on to the line
    offM: number | null; off: boolean;   // from routeStatus, with its hysteresis
    toStart: { metres: number; bearing: string; deg: number } | null; // phase 'to-start'
    toRoute: { point: [number, number]; side: 'left' | 'right' } | null; // when off
    turnedNow: boolean;                  // true on the one step the phase became 'back'
    status: RouteStatus | null;
  }
  export const TURN_END_M = 50, TURN_FALL_M = 150;
  export function stepProgress(prev: HikeProgress | null, fix: Fix, plan: HikePlan, now: number, walkedM?: number): HikeProgress;
  ```
  Rules: before first on the line (within `OFF_ROUTE_M`) the phase is `to-start`; once on, `doneM` counts from `joinedAtM`. Loop/one-way: left = total − along. Out-and-back: `out` with left = total − along "to the turnaround", then `back` with left = along "to the start" and done = (furthest − joined) + (furthest − along). Turn when within 50 m of the far end, or along has fallen 150 m below `furthestM` across at least three consecutive on-route fixes. A rough fix (`kind: 'rough'`) changes nothing.

- [ ] **Step 1: Failing tests** (a straight 2 km fixture line and synthetic fixes):
  - car park 400 m north-east of the start → `phase: 'to-start'`, `toStart.metres ≈ 400`, `toStart.bearing` a compass point;
  - out-and-back at along 1200 → `leftM ≈ 800`, label `to the turnaround`; at 1980 → `phase: 'back'`, `turnedNow: true` once, then false;
  - early turn: furthest 1500, then three fixes at 1400, 1360, 1340 → `back`; jitter 1500 → 1470 → 1510 → stays `out`;
  - after turning at furthest 1980 (joined at 0), back at along 500 → `doneM ≈ 1980 + (1980 − 500)`, label `to the start`, `leftM ≈ 500`;
  - joining at along 1000 → `joinedAtM ≈ 1000`, `doneM` 0 there;
  - one-way → label `to the end`; free plan → `leftM: null`, `doneM === walkedM`;
  - 60 m off → `off: true`, `toRoute.side` correct for a point east of a north-going line (`right`).
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/progress.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike progress: done and left by shape, the turnaround, joining partway, head to the start"`

### Task 4: What's ahead, and the notices, `lib/hike/ahead.ts`

**Files:**
- Create: `app/src/lib/hike/ahead.ts`
- Test: `app/src/lib/hike/ahead.test.ts`

**Interfaces:**
- Consumes: `locateOnLine`, `HikeProgress`. `Candidate` is defined here; Task 5 fills it from the archive, and these tests build candidates by hand.
- Produces:
  ```ts
  export type NotableKind = 'viewpoint' | 'waterfall' | 'cave' | 'peak' | 'water' | 'junction' | 'gate';
  export interface Candidate { id: string; name: string; kind: string; own: boolean; lon: number; lat: number }
  export interface AheadItem extends Candidate { alongM: number; offM: number; side: 'left' | 'right' }
  export const NEAR_ROUTE_M = 60, NOTICE_NEAR_M = 50, NOTICE_FAR_M = 150, NOTICE_SPACING_M = 500;
  export const NOTICE_ORDER: string[]; // own landmarks first, then viewpoint, waterfall, cave, peak, water, junction
  export function aheadItems(coords: Point3[], candidates: Candidate[]): AheadItem[]; // within 60 m, sorted by alongM, deduped by name within 30 m
  export function nextAhead(items: AheadItem[], p: HikeProgress, n?: number): { item: AheadItem; inM: number }[]; // reversed order on the way back
  export interface NoticeState { shownIds: string[]; lastNoticeAtWalkedM: number | null; passed: Pass[] }
  export interface Pass { id: string; name: string; kind: string; at: number; alongM: number }
  export type Notice =
    | { kind: 'close'; item: AheadItem; inM: number; text: string }            // 'Breakfast Rock, 50 m ahead, on your left'
    | { kind: 'passed'; item: AheadItem; text: string; until: number }        // 'Passed Breakfast Rock · Read about it', 30 s
    | { kind: 'passed-while-off'; items: AheadItem[]; text: string };         // 'Passed while your screen was off: A, B'
  export function stepNotices(state: NoticeState, items: AheadItem[], prev: HikeProgress | null, next: HikeProgress,
    now: number, opts: { burst: boolean }): { state: NoticeState; notice: Notice | null };
  ```
  Side: sign of the cross product of the line's direction at `alongM` and the item's offset, flipped on the way back. Spacing: a new `close` notice needs `doneM − lastNoticeAtWalkedM ≥ 500` unless none shown yet; in one 500 m stretch the item with the lowest `NOTICE_ORDER` index wins. Passes are recorded for every item whose `alongM` the hiker crosses (W6 reads `passed`). `burst` is true when the newest fix is more than 20 s newer than the previous processed one (the screen was off); then no `close` notice is raised, and items crossed in the burst give one `passed-while-off`.

- [ ] **Step 1: Failing tests** — candidates 40 m and 90 m off the line: only the first kept; a landmark east of a north-going line is `right`, and `left` on the way back; at 120 m before an own landmark the notice text is exactly `Breakfast Rock, 120 m ahead, on your right` (rounded to 10 m); a viewpoint and an own landmark 200 m apart: only the own landmark gets a notice; after passing, `Passed Breakfast Rock · Read about it` with `until = now + 30_000`; burst crossing two items gives `Passed while your screen was off: Breakfast Rock, Waterfall` and both appear in `passed`; a reload restoring `shownIds` never repeats a notice.
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/ahead.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike ahead: landmarks along the route, close-to and passed notices, one per 500 m"`

### Task 5: Notable features from the downloaded archive, `lib/hike/notables.ts`

**Files:**
- Create: `app/src/lib/hike/notables.ts`
- Modify: `app/package.json` (add `@mapbox/vector-tile` and `pbf`, exact versions)
- Test: `app/src/lib/hike/notables.test.ts` (fixture: a small MVT tile built in the test with `pbf`, or one saved under `app/src/lib/hike/fixtures/`)

**Interfaces:**
- Consumes: `openArchive` (`lib/map/tiles.ts`), `tileArchiveUrl('trails', base, region)` (`style.ts`), the region's written landmarks (`data/landmarks-<region>.json`, as `regionDataOn` loads them).
- Produces:
  ```ts
  export type TileFetch = (z: number, x: number, y: number) => Promise<ArrayBuffer | null>;
  export function tilesCovering(coords: Point3[], z: number, padM?: number): [number, number, number][];
  export function notablesFromTile(buf: ArrayBuffer, z: number, x: number, y: number, routeNames: string[]): Candidate[];
  export async function hikeCandidates(coords: Point3[], fetchTile: TileFetch, own: Landmark[], routeNames: string[]): Promise<Candidate[]>;
  ```
  Read at the archive's max zoom (14) over the route's tiles, padded by 60 m: `pois` features of kinds viewpoint, waterfall, cave, water (and `gate` where the tiles carry it), `peaks` with a name, and **named junctions**: a `paths` line with a `name` not among `routeNames` that has a vertex within 15 m of the route and continues more than 40 m away from it (one candidate per name per crossing, kind `junction`, name `Smuts Track`). Own landmarks become candidates with `own: true`. Reading the archive directly keeps this off the map instance (no hidden-map trap) and offline. A missing layer (old download) yields nothing, never an error.

- [ ] **Step 1: Failing tests** — a fixture tile with a viewpoint, an unnamed waterfall, a peak named "Maclear's Beacon", a path "Smuts Track" crossing the route and a path "Skeleton Gorge" along it: candidates are the viewpoint, the waterfall (name from its kind, `Waterfall`), the peak and `Smuts Track` (junction) only; a tile with no `pois` layer returns `[]`; `tilesCovering` of a 2 km line at z14 returns the expected handful of tiles.
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/notables.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike: viewpoints, water, peaks and named junctions read from the trails archive"`

### Task 6: Turn back by, `lib/hike/turnaround.ts`

**Files:**
- Create: `app/src/lib/hike/turnaround.ts`
- Test: `app/src/lib/hike/turnaround.test.ts`

**Interfaces:**
- Consumes: `sunset`, `hhmm` (`sun.ts`), `naismithS`, `paceFactor` (`trip-progress.ts`), `profilePoints`, `totalAscentM`, `reverseCoords` (`profile.ts`), `HikeProgress`, `HikePlan`.
- Produces:
  ```ts
  export const SUNSET_MARGIN_MIN = 30;
  export function climbBackM(coords: Point3[], joinedAtM: number, alongM: number): number; // ascent of the done stretch walked in reverse
  export function turnaroundLine(input: { plan: HikePlan; progress: HikeProgress; now: Date; pace: number; at: [number, number] })
    : { text: string; tone: 'normal' | 'warn' } | null;
  ```
  `turnBackBy = sunset − 30 min − timeBack`, `timeBack = naismithS(doneM, climbBackM) × pace` before the out-and-back turnaround; for loop and one-way (and after turning), finish = now + `naismithS(leftM, climb left) × pace`. Texts: `Turn back by 14:40`; warn when within 30 min of it; past it, `Turn back now to be down before dark`; after the turnaround `Back at the start about 16:10 · sunset 19:58`; loop/one-way `Finish about 16:10 · sunset 19:58`, warn when the finish is after sunset − 30 min. Null on a free walk, or where `sunset` is null.

- [ ] **Step 1: Failing tests** (Cape Town, 22 Dec, fixed clock; sunset from `sun.ts` for the fixture point): out-and-back with 2 km done and 300 m climb back at pace 1 gives `Turn back by <sunset − 30 − 0:54>`; the same at 30 min before that time is `warn`; at 10 min after is `Turn back now to be down before dark` (`warn`); after turning, `Back at the start about …`; loop gives `Finish about … · sunset …`; free walk gives null.
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/turnaround.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike: turn back by, from sunset, the hiker's pace and the way back"`

### Task 7: The hike session, `lib/hike/session.svelte.ts`

**Files:**
- Create: `app/src/lib/hike/session.svelte.ts`
- Test: `app/src/lib/hike/session.test.ts`

**Interfaces:**
- Consumes: Tasks 2–6; `livePosition`, `startLive`, `stopLive` (`lib/position/live.ts`); `startTrack`, `stopTrack`, `trackState` (`lib/track/recorder.ts`); `startHike`, `finishHike` (`lib/journal/store.ts`); `paceFactor`.
- Produces:
  ```ts
  export interface HikeSession {
    hikeId: string; plan: HikePlan; record: boolean; startedAt: number;
    progress: HikeProgress | null; items: AheadItem[]; notices: NoticeState;
    notice: Notice | null; crumbs: TrackPoint[]; peek: boolean;
  }
  export const hikeSession: Readable<HikeSession | null>;
  export const HIKE_SESSION_KEY = 'ks-hike-session';
  export async function beginHike(plan: HikePlan, opts: { routeId: string | null; record: boolean; candidates: Candidate[] }): Promise<string>; // returns hikeId
  export function onFix(fix: Fix, now: number): void;   // called for every live fix
  export function setPeek(on: boolean): void;
  export async function endHike(): Promise<{ hikeId: string; passed: Pass[] }>;  // stops recording (if started here) and live position, finishes the journal hike
  export function restoreHike(hikeId: string): boolean; // from localStorage after a reload
  ```
  Persisted on every step (JSON in localStorage under `HIKE_SESSION_KEY`, crumbs decimated to 15 m). `beginHike` starts recording unless `record` is false ("Don't record"), on the web never. A free walk (`source: 'free'`) keeps only `doneM`. W6 reads `passed` from `endHike`'s result and stores it with the hike.

- [ ] **Step 1: Failing tests** (fake stores, fake clock): `beginHike` with `record: true` calls `startTrack` once and `startHike` once; with `record: false` never calls `startTrack`; fixes advance `progress`; `restoreHike` after clearing in-memory state returns the same `furthestM` and `notices.shownIds`; `endHike` calls `stopTrack` and `finishHike`, clears the key, and returns the passes.
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/session.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike session: starts recording, survives a reload, ends cleanly"`

### Task 8: The map in hiking mode, `hiking-layers.ts` and MapView's prop

**Files:**
- Create: `app/src/lib/map/view/hiking-layers.ts`
- Modify: `app/src/lib/components/MapView.svelte` (one prop `mode`, one call `hikingLayersOn(host, () => mode)`)
- Test: `app/src/lib/map/view/hiking-layers.test.ts`

**Interfaces:**
- Consumes: `MapHost` (`view/host.ts`), `hikeSession`, the layer ids in `style.ts`, `area-layers.ts`, `pin-layers.ts`, `explore-layer.ts`, `tracks/layer.ts`.
- Produces:
  ```ts
  export const HIDDEN_WHEN_HIKING: readonly string[]; // pins, pins-cluster, area washes (WASH_LAYERS), area trails, parks fill, own-places fill, EXPLORE_LAYER, my-tracks-line, hike-all-line, …
  export const FAINT_WHEN_HIKING: readonly string[];  // paths, parks/own-places label
  export function hikingLayersOn(host: MapHost, mode: () => 'planning' | 'hiking'): void;
  ```
  In hiking mode: the hiked line as its own source (`hike-line-done` quieter, `hike-line-togo` bold, with the existing direction arrows), the off-route line from position to `toRoute.point`, base landmarks filtered to `items`' names (a `filter` on the landmark layers), everything in `HIDDEN_WHEN_HIKING` set to `visibility: none` and restored exactly when the mode returns to planning (the peek passes `planning`). Because hidden layers are not rendered, W1's `gatherHits` already limits taps to what hiking mode draws.

- [ ] **Step 1: Failing tests** with a stub map recording `setLayoutProperty`/`setPaintProperty`/`setFilter`: hiking hides every id in `HIDDEN_WHEN_HIKING` that exists, planning restores each to its previous value (not blindly `visible`: a layer the Layers sheet had off stays off); a missing layer is skipped; the done/to-go sources get split at `progress.alongM`.
- [ ] **Step 2: Run** `npx vitest run src/lib/map/view/hiking-layers.test.ts` → FAIL.
- [ ] **Step 3: Implement**; the MapView diff is the prop and the call only (check with `git diff --stat`, a handful of lines).
- [ ] **Step 4: Run** → PASS; `npx vitest run src/lib/components/MapView.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Map: hiking mode hides what the hike doesn't need and draws done and to go"`

### Task 9: The strip, the notice and the bar

**Files:**
- Create: `app/src/lib/components/HikeStrip.svelte`, `HikeNotice.svelte`, `HikeBar.svelte`
- Test: `app/src/lib/components/HikeStrip.test.ts`, `HikeNotice.test.ts`, `HikeBar.test.ts`

**Interfaces:**
- Consumes: `hikeSession`, `nextAhead`, `turnaroundLine`, `formatDistance`, W2's `CardBody` (`short`) for an ahead item tapped, `EmergencySheet.svelte`, MapView's existing Mark this spot action (exposed through the page).
- Produces: `HikeStrip` props `{ onopen: (item: AheadItem) => void }`; `HikeNotice` props `{ onread: (item: AheadItem) => void }`; `HikeBar` props `{ onfinish: () => void; onmark: () => void; onwholemap: () => void; onemergency: () => void; peeking: boolean; onback: () => void }`.
  Strip lines: (1) `2.1 km done · 1.4 km to the turnaround` (or `Head to the start · 400 m NE`, or `Off route by 60 m · the route is to your right` in the warn tone, or `2.1 km done` on a free walk; `Heading back` once on turning); (2) `Breakfast Rock 320 m · Waterfall 1.1 km · Top 2.0 km`, each a button; (3) the turnaround line. Large type (`--ks-text-xl`/`--ks-text-lg`), readable at arm's length; `role="status"` with polite announcements for line 1 changes only.

- [ ] **Step 1: Failing tests** — strip text for each progress phase above (normalised); the three ahead names are buttons and clicking one calls `onopen`; the turnaround line has `data-tone="warn"` when warn; the notice renders `Breakfast Rock, 50 m ahead, on your left` and, for `passed`, a `Read about it` button calling `onread`; the bar has Finish, Mark this spot, Whole map, Emergency, each ≥ 44 px; while `peeking`, Whole map reads `Back to hike`.
- [ ] **Step 2: Run** `npx vitest run src/lib/components/Hike*.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hiking mode: the top strip, the close-to notice and the bottom bar"`

### Task 10: Start hike: the sheet on the route page

**Files:**
- Create: `app/src/lib/components/StartHikeSheet.svelte`
- Modify: `app/src/lib/components/HikeLog.svelte` (`start()` opens the sheet instead of starting directly; the sheet's Start calls `beginHike` and navigates to `/?hike=<id>`)
- Test: `app/src/lib/components/StartHikeSheet.test.ts`, `app/src/lib/components/HikeLog.test.ts`

**Interfaces:**
- Consumes: `planFor`, `joinableRoutes`, `beginHike`, `hikeCandidates`, `NATIVE` (`lib/native/flag.ts`).
- Produces: `StartHikeSheet` props `{ route: RouteEntry; coords: Point3[]; candidates: { id: string; title: string; coords: Point3[] }[]; ready?: Snippet }`. W5 passes `ready` with `<ReadyCheck>`; until then nothing renders there. Choices: `Back the same way` (default when `shape` is out-and-back), `Finish somewhere else`, `Join another route` (lists `joinableRoutes`, nearest first; hidden when none), a `Don't record` checkbox (hidden on the web), and on the web the line `On the website, hiking mode guides you but doesn't record or alert in your pocket.` Never blocks: Start is always enabled.

- [ ] **Step 1: Failing tests** — Skeleton Gorge offers Nursery Ravine under Join another route; choosing it and Start calls `beginHike` with a plan of shape `loop` and `record: true`; ticking Don't record passes `record: false`; with `NATIVE` false the checkbox is absent and the web line shows; HikeLog's Start hike opens the sheet rather than calling `startHike`.
- [ ] **Step 2: Run** `npx vitest run src/lib/components/StartHikeSheet.test.ts src/lib/components/HikeLog.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Start hike: choose back the same way, elsewhere or a joined route, and whether to record"`

### Task 11: The home page in hiking mode

**Files:**
- Modify: `app/src/routes/+page.svelte` (read `hike` from the URL; `restoreHike`; pass `mode` to MapView; swap toolbar, sheet, purpose chip and search for `HikeStrip`/`HikeNotice`/`HikeBar` while hiking; the Whole map peek returns after 30 s without a touch or on Back to hike, and an open card pauses the return until it closes), `app/src/lib/components/ActiveHikeBanner.svelte` ("Back to your hike", linking to `/?hike=<id>`)
- Test: `app/src/routes/home-hiking.test.ts` (create), `app/src/lib/components/ActiveHikeBanner.test.ts`

**Interfaces:**
- Consumes: `hikeSession`, `setPeek`, `endHike`, `infoCard`.
- Finish: `endHike()`, then to the route page (W6 replaces this with the summary page).

- [ ] **Step 1: Failing tests** — with `?hike=<id>` and a stored session the page renders `HikeStrip` and no `MapToolbar`/`SearchBox`/`PurposeChip`; Whole map sets peek and shows the toolbar with the strip still there; 30 s with fake timers returns to hiking; with a card open at 30 s it stays until `closeCard()`; ActiveHikeBanner text is `Back to your hike` with that href.
- [ ] **Step 2: Run** `npx vitest run src/routes/home-hiking.test.ts src/lib/components/ActiveHikeBanner.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Home page: hiking mode takes the screen until Finish, with a whole-map peek"`

### Task 12: Followed tracks and multi-day days start hiking mode

**Files:**
- Modify: `app/src/lib/map/view/guide.svelte.ts` (`followTrack`, `followDay` build a `HikePlan` with `source: 'track'`/`'day'` and call `beginHike` with `routeId: null`, rather than setting `guidance`), `app/src/lib/components/GuideStrip.svelte` (kept for `navigateTo` point guidance only), `app/src/lib/map/trip-progress.ts` (`dayProgress`'s climb-left reused by `turnaroundLine` for days)
- Test: `app/src/lib/map/view/guide.test.ts` (create), `app/src/lib/map/trip-progress.test.ts`

- [ ] **Step 1: Failing tests** — `followDay('d2', 'Day 2')` begins a hike whose plan has `source: 'day'`, the day's coords and shape `one-way`; `followTrack(t, true)` begins one with the reversed track; `guidance` is not set for either; "Navigate here" still sets point guidance.
- [ ] **Step 2: Run** `npx vitest run src/lib/map/view/guide.test.ts src/lib/map/trip-progress.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Following a track or a day is hiking mode, not a strip beside it"`

### Task 13: End to end, Skeleton Gorge out and back

**Files:**
- Create: `app/e2e/hiking-mode.spec.ts`

- [ ] **Step 1: Write the spec** (390×844, `context.grantPermissions(['geolocation'])`, `context.setGeolocation` stepped along the Skeleton Gorge line read from `data/route-lines.geojson`, as `e2e/live-position.spec.ts` does): Start hike → Back the same way → Start; the strip reads `… done · … to the turnaround`; pins and other routes are hidden (`queryRenderedFeatures` on `pins` returns 0); near Breakfast Rock the notice says `… ahead, on your …`; at the top `Heading back` then `to the start`; 80 m off the line shows `Off route by`; reload keeps hiking mode; Whole map shows pins and returns; Finish ends it.
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/hiking-mode.spec.ts e2e/live-position.spec.ts e2e/trail-guidance.spec.ts e2e/multi-day.spec.ts --workers=2` → PASS.
- [ ] **Step 3: Commit** — `git commit -m "e2e: a Skeleton Gorge out-and-back in hiking mode"`
