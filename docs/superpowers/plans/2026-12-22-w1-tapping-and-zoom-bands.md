# W1 Tapping and zoom bands — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tap on the map always opens what the hiker meant, or a short "What's here?" list when several things are genuinely in reach; each zoom band emphasises one kind of thing.

**Architecture:** The hand-ordered click chain in `MapView.svelte` (waypoint → landmark → `closeCard()` → owned lines → plain features → places) is replaced by one gather-rank-decide step. Gathering (MapLibre queries) lives in a new `lib/map/view/tap-gather.ts`; ranking and deciding are pure, in a new `lib/map/tap-pick.ts`, tested from lists of hits. `oncePerTap` stays, so every layer-scoped handler gets the same decision. Zoom-band emphasis is drawn by opacity expressions in `style.ts`/`area-style.ts`.

**Tech Stack:** SvelteKit 2 + Svelte 5, MapLibre GL 6, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 1 "The tap", 4.1, 5.B, 6 row W1, 8).

**Branch:** `tap-pick`, wave 1, cut from `main` after `places`, `hike-fixes` and `ui-fixes` have merged. **Merges before W3 and before W8's label step.** Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- Colours only from the fynbos palette tokens in `app/src/app.css` (green on stone, `--ks-mark` waymark yellow used small); no cream, no terracotta; `app/src/palette.test.ts` must stay green. Warn tones never use the accent.
- Map drawing stays cartographic: emphasis is opacity and width on existing layers, per the map-style notes (layer zoom-scoping); no new floating band or panel over the map.
- Svelte 5 trims edge whitespace in text nodes: component tests compare normalised text (`textContent.replace(/\s+/g, ' ').trim()`).
- Playwright only with `--workers=2` (`npx playwright test e2e/<file> --workers=2`).
- The owner's yes before any push, server deploy, tile upload, or bucket/secret change.
- **`MapView.svelte` is the hotspot**: this workstream rewrites its click handler. Keep every new piece of logic out of it (in `tap-gather.ts`, `tap-pick.ts`, `cards.ts`); W3 rebases onto this branch.
- Phone tap radius: about 22 px. Zoom bands: Out below 11, Mid 11 to below 14, Close 14 and over (starting numbers, checked on a phone per spec section 8).

## Review Focus

- **Tap on empty ground inside Kirstenbosch at z13 (mid band)**: closes the card; at z10 (out band) opens Kirstenbosch. Test in Task 1 (`decideTap` with only a fill-inside hit).
- **A route's pin and its line both under the finger**: one route, not a two-row list. Test in Task 1 (`dedupe`).
- **A cluster under the finger with a landmark beside it**: the cluster zooms; no list. Test in Task 1.
- **A row picked in "What's here?", then Back**: the list comes back, not the previous panel; a new tap on the map clears the list. Test in Task 4.
- **The base-map trails archive on a phone that has not updated its download** (no `parks` layer): gathering skips missing layers and never throws. Test in Task 3 (`gatherHits` with a map stub whose `getLayer` returns undefined).

---

### Task 1: The pure decision, `tap-pick.ts`

**Files:**
- Create: `app/src/lib/map/tap-pick.ts`
- Test: `app/src/lib/map/tap-pick.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type TapKind =
    | 'waypoint' | 'hike-mark' | 'explore-place' | 'landmark' | 'gate' | 'water' | 'trailhead'
    | 'route' | 'cluster' | 'hike-day' | 'hike-all' | 'trip-day' | 'track'
    | 'path' | 'waterway' | 'cliff' | 'place';
  export interface TapHit {
    kind: TapKind;
    /** Identity for de-duplication: a route's pin and line share it ('route:<id>'), a place's label and outline share it. */
    key: string;
    name: string;
    /** The MapLibre layer that drew it (for the layer-scoped handlers). */
    layer: string;
    /** Drawn under the finger itself (each layer's own hit size), not only within the tap radius. */
    under: boolean;
    /** True for a place hit only through its fill (open ground inside it). */
    fillOnly?: boolean;
    /** One fact for the list row: '5.6 km, +700 m', 'Paid entry, gates 08:00–19:00'. */
    fact?: string;
    /** Whatever the opener needs (feature properties, ids, lngLat). */
    data: unknown;
  }
  export type ZoomBand = 'out' | 'mid' | 'close';
  export function zoomBand(z: number): ZoomBand;
  export const BAND_KINDS: Record<ZoomBand, TapKind[]>;
  export function dedupe(hits: TapHit[]): TapHit[];
  export function rankHits(hits: TapHit[], band: ZoomBand): TapHit[];
  export type TapDecision = { kind: 'open'; hit: TapHit } | { kind: 'choose'; hits: TapHit[] } | { kind: 'none' };
  export function decideTap(hits: TapHit[], band: ZoomBand): TapDecision;
  export const KIND_LABEL: Record<TapKind, string>; // 'Route', 'Garden'... used by the list rows
  ```
  `BAND_KINDS`: out → `['place']`; mid → `['route', 'cluster', 'hike-all', 'hike-day', 'trip-day']`; close → `['path', 'landmark', 'explore-place', 'gate', 'water', 'waterway', 'trailhead']`. Rank for everything else follows the present `TAP_ORDER` (`area-layers.ts`), mapped onto kinds, then plain features, then place.

- [ ] **Step 1: Write the failing tests**

```ts
const h = (kind: TapKind, key: string, under = true, extra: Partial<TapHit> = {}): TapHit =>
  ({ kind, key, name: key, layer: kind, under, data: null, ...extra });

it('bands by zoom', () => {
  expect([zoomBand(10.9), zoomBand(11), zoomBand(13.9), zoomBand(14)]).toEqual(['out', 'mid', 'mid', 'close']);
});
it('a route pin and its line are one route', () => {
  expect(dedupe([h('route', 'route:skeleton', true, { layer: 'pins' }), h('route', 'route:skeleton', false, { layer: 'area-trails' })]))
    .toEqual([expect.objectContaining({ key: 'route:skeleton', under: true, layer: 'pins' })]);
});
it('one thing in reach opens directly', () => {
  expect(decideTap([h('landmark', 'lm:breakfast-rock', false)], 'close')).toEqual({ kind: 'open', hit: expect.objectContaining({ key: 'lm:breakfast-rock' }) });
});
it('an emphasised thing alone under the finger opens, with others only near', () => {
  const d = decideTap([h('route', 'route:a'), h('landmark', 'lm:x', false)], 'mid');
  expect(d).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
});
it('several under the finger give a list of at most five, emphasised first', () => {
  const hits = [h('place', 'place:kirstenbosch'), h('path', 'path:smuts'), h('route', 'route:skeleton'),
    h('landmark', 'lm:1'), h('landmark', 'lm:2'), h('path', 'path:contour')];
  const d = decideTap(hits, 'mid');
  expect(d.kind).toBe('choose');
  if (d.kind === 'choose') { expect(d.hits).toHaveLength(5); expect(d.hits[0].key).toBe('route:skeleton'); }
});
it('open ground inside a place closes the card except in the out band', () => {
  const fill = h('place', 'place:kirstenbosch', true, { fillOnly: true });
  expect(decideTap([fill], 'mid')).toEqual({ kind: 'none' });
  expect(decideTap([fill], 'out')).toMatchObject({ kind: 'open', hit: { key: 'place:kirstenbosch' } });
});
it('a cluster under the finger with a landmark beside it zooms, no list', () => {
  expect(decideTap([h('cluster', 'cluster:1'), h('landmark', 'lm:x', false)], 'mid')).toMatchObject({ kind: 'open', hit: { kind: 'cluster' } });
});
it('nothing is nothing', () => { expect(decideTap([], 'close')).toEqual({ kind: 'none' }); });
```

- [ ] **Step 2: Run to see them fail** — `cd app && npx vitest run src/lib/map/tap-pick.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** the exports above. Rule for "clearly ahead": the top-ranked hit is `under` and either in the band's kinds or a `cluster`, and no other non-`fillOnly` hit is `under`. Fill-only places count only in the out band. Rank key: `under` desc, in-band desc, `TAP_ORDER`-derived index asc, then input order.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git add app/src/lib/map/tap-pick.* && git commit -m "Tap: one pure gather-rank-decide rule, with zoom bands"`

### Task 2: Zoom-band emphasis on the map

**Files:**
- Modify: `app/src/lib/map/style.ts` (paths, parks/own-places fill/outline/label opacity), `app/src/lib/map/area-style.ts` (`areaTrailPaint`, wash opacity), `app/src/lib/map/view/pin-layers.ts` (pin opacity)
- Test: `app/src/lib/map/style.test.ts`, `app/src/lib/map/area-style.test.ts`

**Interfaces:**
- Produces: `export const BAND_ZOOM = { mid: 11, close: 14 } as const;` and `export function bandOpacity(strong: number, faint: number, emphasisedIn: ZoomBand[]): ExpressionSpecification` in `style.ts` (an `interpolate`/`step` on `zoom` giving `strong` in the named bands, `faint` elsewhere, with a 0.5-zoom ease at each boundary).
- Consumes: `ZoomBand` from Task 1.

- [ ] **Step 1: Failing tests** — `bandOpacity(1, 0.35, ['mid'])` evaluated (with MapLibre's `expression.createExpression`, as `style.test.ts` already does for other paint) gives `0.35` at z10, `1` at z12, `0.35` at z15; the `area-trails` line-opacity is ≥ 0.6 at z15 ("route lines stay readable"); the `parks-outline` and label stay visible at z15 while `parks-fill` opacity at z15 is ≤ the fill's z10 value.
- [ ] **Step 2: Run** `npx vitest run src/lib/map/style.test.ts src/lib/map/area-style.test.ts` → FAIL.
- [ ] **Step 3: Implement** `bandOpacity` and apply: places (fill, outline, label) strong out, faint mid, outline+name only close; route pins/lines strong mid, faint out, readable close (0.7); paths strong close, faint mid. Starting faint value 0.35.
- [ ] **Step 4: Run** → PASS; `npm run check` clean.
- [ ] **Step 5: Commit** — `git commit -m "Map: each zoom band draws one kind strong and the rest faint"`

### Task 3: Gathering hits, `tap-gather.ts`

**Files:**
- Create: `app/src/lib/map/view/tap-gather.ts`
- Test: `app/src/lib/map/view/tap-gather.test.ts`

**Interfaces:**
- Consumes: `TapHit`, `TapKind` (Task 1); `placeHit` (`places.ts`); `landmarkFor` facts via the region data passed in.
- Produces:
  ```ts
  export interface TapSource {
    layers: readonly string[];
    /** Builds the hit from a rendered feature; null to skip it (a place with no name, an unknown kind). */
    hit(f: MapGeoJSONFeature): Omit<TapHit, 'under' | 'layer'> | null;
    /** Box half-size for "near" (default the tap radius); 0 = only under the finger. */
    nearPx?: number;
  }
  export const TAP_SOURCES: TapSource[];       // other workstreams append (W5: trailheads)
  export const TAP_RADIUS_PX = 22;
  export function gatherHits(map: Pick<MapLibreMap, 'getLayer' | 'queryRenderedFeatures'>,
    point: { x: number; y: number }, sources?: TapSource[], radiusPx?: number): TapHit[];
  ```
  `TAP_SOURCES` covers: `waypoints-dot`; `HIKE_MARKS`; `EXPLORE_LAYER`; base landmarks (the `BASE_LANDMARK_LAYERS` list moves here from `MapView.svelte`, gates and water as their own kinds by the `kind` property); `pins` and `TRAIL_LAYERS` (key `route:<id>`, fact from the entry's distance and climb); `pins-cluster`; `hike-day-line`, `hike-all-line`; `trip-line`; `my-tracks-line`; `paths`, `paths-bike-only`, `waterways`, `cliffs`, `cliffs-teeth` (fact from `featureInfo`); `parks-label`/`own-places-label`/`parks-outline`/`own-places-outline` (key `place:<osmId|id>`) and the place fills (`fillOnly: true`).
  Layers hidden (`visibility: none`) are not rendered, so they are never gathered: this is how hiking mode (W3) limits taps to what it draws.

- [ ] **Step 1: Failing tests** with a stub map: `getLayer` answers only for listed ids; `queryRenderedFeatures(pointOrBox, {layers})` returns canned features per layer and per geometry (point vs box). Assert: a feature found at the point is `under: true`, one only in the box is `under: false`; a pin and an `area-trails` feature of the same route give hits sharing `key: 'route:skeleton-gorge'`; a missing `parks-label` layer is skipped without throwing; a fill hit is `fillOnly: true`.
- [ ] **Step 2: Run** `npx vitest run src/lib/map/view/tap-gather.test.ts` → FAIL.
- [ ] **Step 3: Implement**: one point query and one box query (radius) over all present layers, mapped through each source's `hit`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Tap: gather every tappable thing in reach, one query each way"`

### Task 4: "What's here?" and opening any hit

**Files:**
- Create: `app/src/lib/map/whats-here.ts` (store), `app/src/lib/components/WhatsHere.svelte`
- Modify: `app/src/lib/map/view/cards.ts` (add `openHit`, `showWhatsHere`), `app/src/lib/components/InfoCard.svelte` (mount the list, about three lines)
- Test: `app/src/lib/components/WhatsHere.test.ts`, `app/src/lib/map/view/cards.test.ts` (create if absent)

**Interfaces:**
- Produces:
  ```ts
  // whats-here.ts
  export const whatsHere: Writable<{ hits: TapHit[]; at: [number, number] } | null>;
  // cards.ts, added to cardsOn's return
  openHit(hit: TapHit, at: [number, number]): void;  // dispatches by kind to showWaypoint, showLandmark, showPlace, showInfo, openTrackCard, tripDay, openDayCard, openHikeMark, setSelected (route), easeTo (cluster)
  showWhatsHere(hits: TapHit[], at: [number, number]): void;
  ```
  `cardsOn` gains a `select(routeId: string): void` and `zoomTo(at, dz)` in its `Parts` (MapView passes `setSelected` and an easeTo) so route and cluster hits open from here.
  InfoCard rule: the list shows when `$whatsHere` is set and `$infoCard` is null; picking a row opens its card and leaves `whatsHere` set, so the card's close/Back shows the list again; the list's own close clears it. W2 rewrites InfoCard's body and **must keep this block**.
- Row text: `KIND_LABEL[kind] · name · fact` ("Route · Skeleton Gorge · 5.6 km, +700 m").

- [ ] **Step 1: Failing tests** — WhatsHere renders one button per hit with normalised text `Route · Skeleton Gorge · 5.6 km, +700 m`; clicking it calls `openHit` with that hit; with `whatsHere` set and a card open, closing the card (`closeCard()`) shows the list again; the list's Close clears `whatsHere`. Each row is at least 44 px tall (style assertion on the class).
- [ ] **Step 2: Run** `npx vitest run src/lib/components/WhatsHere.test.ts` → FAIL.
- [ ] **Step 3: Implement** the store, component (page vocabulary `.ks-btn` rows, fynbos tokens) and `openHit`/`showWhatsHere`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "What's here?: a short list when a tap reaches several things"`

### Task 5: The click handler in `MapView.svelte` uses the decision

**Files:**
- Modify: `app/src/lib/components/MapView.svelte` (the general `map.on('click')` in `registerHandlers`, `decideTaker`/`takerAt`, `waypointAt`, `landmarkAt`, `nearTook`), `app/src/lib/map/area-layers.ts` (trail and area-fill click handlers in `wireAreaEvents` ask the decision), `app/src/lib/map/places.ts` (`plainTap` removed once unused)
- Test: `app/src/lib/map/area-layers.test.ts`, `app/e2e/tap.spec.ts` (create)

**Interfaces:**
- Consumes: `gatherHits`, `decideTap`, `zoomBand`, `openHit`, `showWhatsHere`.
- `takerAt = oncePerTap((p) => decideTap(gatherHits(map, p), zoomBand(map.getZoom())))`. Layer-scoped handlers (pins, clusters, hike lines and marks, trip line, my tracks, trail layers, region outline) answer only when the decision is `open` with `hit.layer` among their layers; the general handler answers `open` for every other kind, `choose` with `showWhatsHere`, and `none` with `closeCard()` plus `whatsHere.set(null)`. Any tap clears a previous list before acting.
- `tapTaker`, `TAP_ORDER` and `NEAR_TARGETS` stay exported only as long as `tap-pick.ts` reads `TAP_ORDER`; delete the rest.

- [ ] **Step 1: Failing e2e** (`app/e2e/tap.spec.ts`, Cape Town, phone viewport 390×844):
  - at z15 over a Kirstenbosch landmark label → its landmark card opens (title equals the landmark's name);
  - at z10 on Kirstenbosch's name → the Kirstenbosch place card;
  - at z12.5 on the Skeleton Gorge line where it crosses a named path inside Kirstenbosch → "What's here?" lists `Route · Skeleton Gorge` first; picking `Garden · Kirstenbosch` opens its card; Back shows the list;
  - at z13 on open ground inside Table Mountain National Park → no card.
  Find screen points with `map.project` on `document.querySelector('[data-testid="map"]').__maplibreMap`, as `e2e/places.spec.ts` does.
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/tap.spec.ts --workers=2` → FAIL.
- [ ] **Step 3: Implement** the handler change. MapView's net change should be a deletion: the helper functions move out.
- [ ] **Step 4: Run** the new spec plus `e2e/places.spec.ts e2e/landmarks.spec.ts e2e/explore.spec.ts e2e/multi-day.spec.ts e2e/tracks.spec.ts e2e/map.spec.ts --workers=2` and `npx vitest run` → all PASS. Fix older specs only where they asserted the old order (say which in the commit).
- [ ] **Step 5: Commit** — `git commit -m "Map: one tap decision for every handler; the old chain is gone"`

### Task 6: Check the bands on a phone viewport

**Files:**
- Modify (only if the check moves numbers): `app/src/lib/map/tap-pick.ts` (`zoomBand`), `app/src/lib/map/style.ts` (`BAND_ZOOM`, faint opacity), `TAP_RADIUS_PX`
- Test: `app/e2e/tap.spec.ts` (screenshots at z10, z12.5, z15 over Kirstenbosch, attached to the report)

- [ ] **Step 1:** Run the screenshot test at the overview, mid and close zooms (`--workers=2`) and look at each: the emphasised kind reads first, route lines stay readable at z15, place names stay at z15.
- [ ] **Step 2:** Adjust numbers if needed; re-run Task 1 and Task 5 tests → PASS.
- [ ] **Step 3: Commit** — `git commit -m "Tap: band edges and faint opacity checked at three zooms"`
