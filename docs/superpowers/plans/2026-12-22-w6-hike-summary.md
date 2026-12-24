# W6 Hike summary — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After Finish, a summary of the hike worth keeping and sharing: planned against actual, moving and stopped time, the track over the route with its height profile, photos, landmarks passed with times, and a shareable image; stored with the hike and synced to the account.

**Architecture:** A pure `lib/hike/summary.ts` builds a `HikeSummary` from the recorded track, W3's hike plan and passes, at Finish. It is saved on the `Hike` record (a new optional field, synced like the rest of the hike, a JSONB column on the server). A new page `routes/hike/[id]` draws it; a canvas renderer makes the share image. `hideEnds` trims the track's ends and the times of landmarks passed near them, in both the page and the image.

**Tech Stack:** SvelteKit 2 + Svelte 5, Canvas 2D, `@capacitor/share` (existing) or the Web Share API, Spring Boot 3 + Flyway + JPA, Vitest, Playwright, Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 3 Privacy, 5.D6, 6 row W6, 7 answer 10).

**Branch:** `hike-summary`, wave 3, cut from `main` after `photos` and W3 (`hiking-mode`) have merged. Touches `HikeLog.svelte` (`finish()`) only where W3 left its Finish hand-off. Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- **Privacy:** a summary is private to the hike's visibility; when `hideEnds` is set, the page, the share image and the synced record hide the track's ends **and the times of landmarks passed near the ends** (within the hidden distance), so times can't give away where the hike began or ended. Signed out, the summary stays on the phone.
- The hidden distance is `HIDDEN_END_M = 300` (the radius `hideEndsDefault` already uses), exported from `lib/tracks/hide-ends.ts`; if plan 5 has defined its own constant by then, use that one instead.
- Colours only from the fynbos palette tokens in `app/src/app.css` (the share image reads them from computed styles, never literal hex in the renderer); no cream or terracotta. The Spoorsny wordmark as in the app's icon set.
- Offline: the summary is built and shown with no signal; sharing and syncing need a connection.
- Flyway: the next free migration number on `main` at build time (V15 if `photos`' V14 is the last); check `server/src/main/resources/db/migration` first.
- Svelte 5 trims edge whitespace: compare normalised text. Playwright only with `--workers=2`.
- **The owner's yes before `fly deploy`** (the migration runs on deploy) and before any push.

## Review Focus

- **A hike finished with no recording ("Don't record")**: the summary shows the plan's figures and time taken from start to finish, no map track, no moving time; nothing breaks. Test in Task 1.
- **A track with a 40-minute lunch stop and GPS drift around it**: stopped time counts it; moving distance doesn't gain the drift. Test in Task 1.
- **`hideEnds` set, a landmark passed 150 m from the start**: its time is hidden (name kept); the image's track starts 300 m in. Test in Task 1 and Task 4.
- **An older hike in My tracks with no summary**: its link reads "Make a summary" and builds one from the saved track; no crash on a hike with no route. Test in Task 3.
- **Syncing a summary to a server not yet migrated** (the app updated before the deploy): the server ignores the unknown field or the client retries later; the hike itself still syncs. Test in Task 2.

---

### Task 1: The summary, pure

**Files:**
- Create: `app/src/lib/hike/summary.ts`
- Modify: `app/src/lib/tracks/hide-ends.ts` (export `HIDDEN_END_M = 300` and `trimEnds(points, m)`)
- Test: `app/src/lib/hike/summary.test.ts`, `app/src/lib/tracks/hide-ends.test.ts`

**Interfaces:**
- Consumes: W3's `HikePlan`, `Pass`; `naismithS`, `paceFactor`, `formatDuration` (`trip-progress.ts`); `totalDistanceM`, `totalAscentM` (`profile.ts`); `TrackPoint`.
- Produces:
  ```ts
  export interface HikeSummary {
    version: 1;
    planned: { distanceM: number; ascentM: number; naismithS: number } | null;   // null for a free walk
    actual: { distanceM: number; ascentM: number | null; elapsedS: number; movingS: number | null; stoppedS: number | null };
    pace: number | null;                                                          // against Naismith
    passed: { name: string; kind: string; at: number | null }[];                 // at null when hidden
    shape: [number, number][];                                                    // simplified track (≤ 300 points), ends trimmed when hidden
    routeLine: [number, number][] | null;                                         // simplified plan line
    profile: { distanceM: number; elevationM: number }[] | null;
  }
  export const STOP_SPEED_MS = 0.3, STOP_MIN_S = 120;
  export function buildSummary(input: { plan: HikePlan | null; track: TrackPoint[]; passes: Pass[]; startedAt: number; finishedAt: number; hideEnds: boolean }): HikeSummary;
  ```
  Moving time excludes spans slower than 0.3 m/s lasting 2 minutes or more; drift inside a stop doesn't add distance.

- [ ] **Step 1: Failing tests** — a synthetic 5 km track at 4 km/h with a 40-minute stop (points jittering ±10 m) gives `stoppedS ≈ 2400`, `distanceM` within 2% of 5000; with no track: `shape: []`, `movingS: null`, `elapsedS` from start/finish; with `hideEnds`, a pass 150 m from the first point has `at: null` and `shape`'s first point is ≥ 300 m along; `planned.naismithS` equals `naismithS(distance, ascent)` of the plan line.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/hike/summary.test.ts src/lib/tracks/hide-ends.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike summary: planned against actual, moving and stopped, passes, ends hidden"`

### Task 2: Stored with the hike, synced

**Files:**
- Create: `server/src/main/resources/db/migration/V15__hike_summary.sql` (`ALTER TABLE hike ADD COLUMN summary jsonb;` — renumber to the next free version)
- Modify: `server/src/main/java/za/kaapspoor/server/hike/Hike.java`, `HikeDtos.java`, `HikeService.java` (accept and return `summary`, at most 64 KB, rejected with 400 when larger), `server/openapi.json`, `app/src/lib/api/schema.d.ts`, `app/src/lib/data/types.ts` (`Hike.summary?: HikeSummary`), `app/src/lib/journal/store.ts` (`setSummary(hikeId, s)`), `app/src/lib/journal/io.ts` (export/import carry it), the hike sync mapping in `app/src/lib/sync/`
- Test: `server/src/test/java/za/kaapspoor/server/hike/HikeSummaryTest.java`, `app/src/lib/journal/store.test.ts`, `app/src/lib/journal/io.test.ts`

**Interfaces:**
- Produces: `setSummary(hikeId: string, summary: HikeSummary): Promise<Hike>` (marks the hike pending for sync). Server: `summary` on the hike create/update DTO and on every read of a hike the viewer may see (the same `canSee` rule); friends' pages show it once plan 5 draws friends' hikes.

- [ ] **Step 1: Failing tests** — server (Testcontainers): PUT a hike with a summary, GET returns it equal; a 70 KB summary is 400; a hike without one is unchanged. App: `setSummary` stores it and sets `pending`; export then import round-trips it; signed out, nothing is sent.
- [ ] **Step 2: Run** `cd server && ./mvnw test -Dtest=HikeSummaryTest` and `cd app && npx vitest run src/lib/journal` → FAIL.
- [ ] **Step 3: Implement**; regenerate `openapi.json` and `schema.d.ts`.
- [ ] **Step 4: Run** → PASS (`./mvnw test` in full).
- [ ] **Step 5: Commit** — `git commit -m "Hikes carry their summary, synced to the account"`. Do not deploy without the owner's yes.

### Task 3: The summary page

**Files:**
- Create: `app/src/routes/hike/[id]/+page.svelte`, `+page.ts`
- Modify: `app/src/routes/tracks/+page.svelte` (a "Summary" link on a hike with one, "Make a summary" on one with a track and none)
- Test: `app/src/routes/hike/hike-summary.test.ts`

**Interfaces:**
- Consumes: `HikeSummary`, `buildSummary`, the photos store from `photos` (its list of a hike's photos with pins), `RouteProfile.svelte`, `LocatorMap.svelte` (the small map: the track over the route line; it is a page of its own, no hidden map), W2's `Chip`/`CardBody` for the figures.
- Page: title (route name or the hike's own), date; chips Distance (actual of planned), Climb, Time (moving · stopped), Pace (`1.1× Naismith`); the small map; the profile; photos (thumbnails in pin order); Landmarks passed (name and time, or name only when hidden); Share.

- [ ] **Step 1: Failing tests** — renders the chips with normalised text `Distance 5.2 km of 5.6 km planned`; landmarks list shows `Breakfast Rock 09:42`, and `Breakfast Rock` without a time when `at` is null; no photos section when the hike has none; a hike with a track and no summary shows Make a summary, which calls `buildSummary` and `setSummary`.
- [ ] **Step 2: Run** `npx vitest run src/routes/hike` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hike summary page: figures, the track on a small map, profile, photos and passes"`

### Task 4: The share image

**Files:**
- Create: `app/src/lib/hike/share-image.ts`
- Test: `app/src/lib/hike/share-image.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ShareCardInput { title: string; date: string; distance: string; climb: string; time: string; shape: [number, number][]; colours: { page: string; ink: string; accent: string; mark: string } }
  export function shareLayout(input: ShareCardInput, size: { w: number; h: number }): { track: [number, number][]; texts: { text: string; x: number; y: number; size: number }[] };
  export async function renderShareCard(input: ShareCardInput): Promise<Blob>;   // 1080×1350 PNG
  export async function shareHike(blob: Blob, title: string): Promise<void>;     // @capacitor/share on the phone, navigator.share on the web, download otherwise
  ```
  The track is the summary's `shape` (already trimmed when `hideEnds`), fitted into the card with a margin. Colours are read from the `app.css` tokens by the page and passed in.

- [ ] **Step 1: Failing tests** — `shareLayout` fits the track inside the margins and keeps its aspect; the texts include the title, date and the three figures; no colour in `share-image.ts` is a hex literal (grep in the test); `shareHike` uses `navigator.share` when present on the web and falls back to a download link.
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/share-image.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Share a hike: an image of the route's shape and figures, ends hidden when set"`

### Task 5: Finish leads to the summary

**Files:**
- Modify: `app/src/routes/+page.svelte` (W3's Finish: after `endHike()`, `buildSummary`, `setSummary`, then go to `/hike/<id>`), `app/src/lib/components/HikeLog.svelte` (`finish()` for a hike finished from the route page does the same)
- Test: `app/src/routes/home-hiking.test.ts`, `app/src/lib/components/HikeLog.test.ts`

- [ ] **Step 1: Failing tests** — Finish in hiking mode calls `setSummary` with a summary whose `passed` came from `endHike()` and navigates to `/hike/<id>`; HikeLog's Finish does the same.
- [ ] **Step 2: Run** `npx vitest run src/routes/home-hiking.test.ts src/lib/components/HikeLog.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Finish opens the hike's summary"`

### Task 6: End to end

**Files:**
- Create: `app/e2e/hike-summary.spec.ts`

- [ ] **Step 1: Write the spec**: start a hike on Skeleton Gorge (web, positions stepped as in W3's spec), pass Breakfast Rock, Finish → the summary page shows Distance, Time and `Breakfast Rock` with a time; Share on the web offers the image (stub `navigator.share`, assert a PNG `File`); with hide-the-ends on, the passed time near the start is absent.
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/hike-summary.spec.ts e2e/hikes.spec.ts e2e/tracks.spec.ts --workers=2` → PASS.
- [ ] **Step 3: Commit** — `git commit -m "e2e: a finished hike's summary and its share image"`
