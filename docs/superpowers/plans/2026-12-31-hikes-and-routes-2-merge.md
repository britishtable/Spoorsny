# Hikes and Routes to follow, plan 2: one record per walk

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hike owns its line on the server, in sync and on the phone; what is left of tracks is routes to follow; everything that exists today is moved by one rule that gives the same ids everywhere.

**Architecture:** The server gets one migration (V34) that puts the line columns on `hike`, moves rows by the moving rule and renames `track` to `own_route`; the hiker's own hikes and routes sync through `/api/v2`, and the old sync addresses answer 410. The phone gets new stores beside the old ones in the `kaapspoor` database, filled once by the same rule and checked before the app switches to them; one sync for hikes (file, then record) and one for routes. Plan 1's pages stay; the code that joined two records at run time goes.

**Tech Stack:** Spring Boot 3.5, Java 21, PostgreSQL + PostGIS, Flyway, Testcontainers; SvelteKit, Svelte 5, TypeScript, IndexedDB (fake-indexeddb in tests), Vitest, Playwright, openapi-typescript.

**Spec:** `docs/superpowers/specs/2026-12-30-hikes-and-routes-to-follow-design.md`. A survey of the code as it stood at `1f34ca10`, with file and line references for everything named below, is at `.superpowers/sdd/plan-2-survey.md` (git-ignored; read the section a task points at).

## Global Constraints

- Branch `hikes-merge`. Nothing is pushed, deployed or run against the live database by any task. Task 11 only writes the steps.
- The word "track" appears in nothing a hiker reads, the server's error messages included. "GPX" stays on Import GPX and Export GPX. Names in code may keep it.
- A day is the South African day (`saDate`, `Africa/Johannesburg`), on the phone and in SQL. Never the device's or the server's.
- The moving rule is `app/src/lib/library/rule.ts` as it is; its cases are `CASES` in `app/src/lib/library/fixtures.ts`. A recording the rule pairs with a hike split by "ended earlier" becomes a hike of its own, private, as `library/adopt.ts` does today. Joining the two is plan 3's.
- An id made by the move is the track's id. A hike's file keeps its storage key: `tracks/{userId}/{fileId}.json.gz`, with `fileId` the old track's id. No object is moved or copied.
- Sync rules that stay exactly as they are: the later `updatedAt` wins; a tombstone always wins and never brings anything back; figures are replaced only by a greater mark; a height read from part of a map is never marked complete; times are compared as times (the server keeps microseconds, the app milliseconds); a record from the server never drops points a phone holds.
- Whether a line is drawn on the map (`visible`) is this device's own and is never synced.
- Server tests need Docker. Run the classes a task names with `./mvnw test -Dtest=A,B` from `server/`, and `./mvnw verify` once before the task's last commit where the task says the whole suite passes.
- App: `npm test` and `npm run check` from `app/`. Playwright only where a task says so, one run at a time, `--workers=2`, built by Playwright (never `E2E_REUSE=1`).
- Never `git stash` in this repository. Do not touch `app/android/app/capacitor.build.gradle`, `app/android/capacitor.settings.gradle` or the untracked folders at the root.
- Commit messages are one plain sentence saying what is now true, as in `git log`. No Co-Authored-By trailer.
- Palette, type and wording follow the pages plan 1 built: sentence case, no new colours.

## Rulings made while planning

These settle what the spec leaves open or what the code has made untrue since it was written.

1. **Split hikes stay two** in this plan (see Global Constraints). The spec's row that joins them needs the end mark, which is plan 3.
2. **One set of figures.** `distanceM`, `ascentM`, `movingS` and the mark leave `summary.actual` and live on the hike (columns `distance_m`, `ascent_m`, `moving_s`, `figures_mark`). `summary.actual` keeps `elapsedS` and `stoppedS`. The move takes the summary's figures when the summary has them and its mark is not less than the track's (no mark counts as less than any), else the track's. A hike with no line keeps the summary's, with no mark.
3. **Others are told distance and climb only for a hike that has a line on the account** (`file_id is not null`), as today's "no live track, no figures".
4. **The line is taken only when its file is on the account.** A hike write that carries a line whose object is not in storage saves everything else, leaves the stored line as it was and answers with the line it has (or none). The phone keeps `uploaded: false` and tries again.
5. **The server's mark rule:** a write whose mark is less than the stored one keeps the stored `distance_m`, `ascent_m`, `moving_s`, `figures_mark`; and a write that is older than the stored copy but has a greater mark gives just those four, with a new revision. `summary` stays last-write-wins.
6. **A hike made for a recording that another live hike's line already is** (a hike with no line whose id is another live hike's `fileId`) is kept and not listed, as now.
7. **A recording that cannot be read as a walk** (no times, or under two points) becomes a route to follow of source `recorded`, as one with a tombstone under its own id does. Nothing is dropped.
8. **Routes to follow have no hide zones.** `own_route` loses the zone columns and trigger; a zone no hike uses forgets its anchor, as the trigger does today.
9. **"I walked this" is one write:** a hike put with a `fileId` that a live route of the same person has takes the file and tombstones the route in the same transaction.
10. **Every stored map picture is marked stale** by the migration, so they are drawn again in the new line colour.
11. **Deleting on a phone before it moved still deletes.** A hike that pointed at a track which is a local tombstone waiting to sync moves with `lineRemoved` set; a waiting tombstone of a recorded track no hike points at also makes a hike tombstone under the same id.

## Review Focus

1. A phone moved offline, with edits made after, meets the server's moved copy under the same ids: the later `updatedAt` wins, no walk appears twice, no points are dropped. (Task 6)
2. A hike edited on a device whose copy of the file has not come down: the line and its figures are still on the account afterwards. (Tasks 2, 6)
3. The upload is refused (email not verified, file over 5 MB, quota full): the hike still syncs, says it has no line on the account, and the line follows after the cause is gone. (Tasks 3, 6)
4. The app is closed halfway through the move, or the check fails: the old stores are untouched, nothing syncs, the pages offer Try again and Export everything, and a second run finishes. (Task 5)
5. After the migration every hike is cut at the same hide zones as before, and a hike whose zones could not be made shows its line to nobody but its owner. (Task 1)

---

### Task 1: The move, in SQL, proved on the rule's cases

The riskiest piece on its own: the migration file is written and tested, but not yet where Flyway runs it, so the server still builds and passes as it is.

**Files:**
- Create: `app/scripts/moving-cases.ts`, `app/src/lib/library/move.ts`, `app/src/lib/library/move.test.ts`, `app/src/lib/library/moving-cases.test.ts`
- Create: `server/src/test/resources/moving-rule/cases.json` (generated, committed)
- Create: `server/src/test/resources/pending/V34__hikes_own_their_lines.sql`
- Create: `server/src/test/java/za/kaapspoor/server/hike/HikeLinesMigrationTest.java`
- Modify: `app/package.json` (script `moving:cases`)

**Interfaces:**
- Produces (app), in `library/move.ts`, pure, no IndexedDB:

```ts
/** A hike as it is before the move: today's `Hike`, with `trackId`. */
export type OldHike = Omit<Hike, 'line' | 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn' | 'visible' | 'lineRemoved'> & { trackId: string | null };
export interface Points { id: string; segments: TrackPt[][]; marks: ParsedTrack['marks']; mapHeights?: (number | null)[][] }
export interface Moved { hikes: Hike[]; routes: OwnRoute[]; points: Points[] }
/** `tombstones`: ids of deleted hikes not among `hikes`. */
export function moveOf(hikes: OldHike[], tracks: SavedTrack[], tombstones?: ReadonlySet<string>): Moved;
```

  `Hike` (new shape) and `OwnRoute` are added to `app/src/lib/data/types.ts` in this task as **new exported types `MovedHike` and `OwnRoute`**; Task 5 renames `MovedHike` to `Hike` when the app switches. Use `MovedHike` wherever this block says `Hike` until then.

```ts
export interface HikeLine {
  fileId: string;                       // the old track's id: the storage key on the account, and the key of its points here
  source: 'recorded' | 'imported';
  startedAt: number | null; endedAt: number | null;
  bbox: [number, number, number, number];
  heightsFrom?: 'map'; terrain?: number; // of the heights held on this device
  uploaded: boolean; needsFile?: boolean; nextTryAt?: number; attempts?: number;
}
// MovedHike = today's Hike without trackId, with:
//   line: HikeLine | null; lineRemoved?: true;
//   distanceM: number | null; ascentM: number | null; movingS: number | null; measuredOn?: number;
//   visible: boolean;
//   summary.actual narrowed to { elapsedS, stoppedS }
export interface OwnRoute {
  id: string; name: string; source: 'imported' | 'recorded'; addedAt: number;
  distanceM: number; ascentM: number | null; bbox: [number, number, number, number];
  heightsFrom?: 'map'; terrain?: number; measuredOn?: number;
  visible: boolean; updatedAt: string; deleted: boolean; owner: string | null; pending: boolean;
  uploaded: boolean; needsFile?: boolean; syncError?: string; nextTryAt?: number; attempts?: number;
}
```

- Produces (server): `cases.json`, an array of `{ name, hikes: [...], tracks: [...], tombstones: [...], moved: { hikes: [{ id, fileId, date, title, deleted }], routes: [id] } }`, the inputs in the server's terms (`hikes`: id, trackId, date, startedAt, finishedAt, deleted, title, summary, updatedAt; `tracks`: id, source, name, startedAt, endedAt, addedAt, deleted, distanceM, ascentM, movingS, terrain, hasLine) and `moved` taken from `moveOf` run on that case.

- [ ] **Step 1: Write `move.test.ts`, failing.** For every case in `CASES`: `moveOf(c.hikes, c.tracks, new Set(c.tombstones))` gives live hikes whose `{id, line?.fileId ?? null}` equal `c.expected.hikes` plus one hike per `c.expected.adopt` and per `c.expected.pair` (id the track's id, `line.fileId` the same id, `visibility: 'PRIVATE'`, the date of the adoption, or `saDate` of the track's start for a pair), and routes whose ids are `c.expected.routes` plus every recording the rule counts as unread. Further tests, each named for what it says:
  - `the summary's figures are the hike's when its mark is not less than the track's` and `the track's figures are the hike's when its mark is greater` (ruling 2), and `a hike with no line keeps its summary's figures with no mark`.
  - `summary.actual keeps only the times` (`elapsedS`, `stoppedS`).
  - `a recording named by the old default is a hike named by the new one` (`Track 17 Dec 2026` gives `Hike 17 Dec 2026`).
  - `visible carries over from the track to its hike or route`.
  - `the points of every live track are kept once, under the track's id`, and `a track still to download keeps needsFile and has no points`.
  - `a hike whose track is a tombstone waiting to sync moves with lineRemoved`, `a waiting tombstone of a recorded track nobody points at is also a hike tombstone` (ruling 11), `a waiting tombstone of an imported track stays a route tombstone`.
  - `a made hike is dated by its track's end time so a human edit wins` (`updatedAt` as `adoptionOf` gives).
  - `uploaded, owner and pending carry over`: a moved hike is `pending` when its hike or its track was.
- [ ] **Step 2: Run** `npx vitest run src/lib/library/move.test.ts` from `app/`. Expected: fails, `moveOf` not found.
- [ ] **Step 3: Implement `moveOf`** on `library()` from `rule.ts` (do not copy the rule). `adoptionOf` gives the made hikes.
- [ ] **Step 4: Run it again.** Expected: passes.
- [ ] **Step 5: Write `scripts/moving-cases.ts`** (run with `tsx`, as the other scripts are): writes `cases.json` from `CASES` and `moveOf`. Add `"moving:cases": "tsx scripts/moving-cases.ts"`. Write `moving-cases.test.ts`: the committed file equals what the script would write (compare parsed JSON), so the two sides cannot drift. Run `npm run moving:cases`, then the test. Expected: passes.
- [ ] **Step 6: Write `HikeLinesMigrationTest`, failing.** In the style of `PremiumMigrationTest` (survey section 3): a fresh database migrated to target `33`; for each case one person, the case's hikes and tracks inserted by SQL in the old shape (a track with `hasLine` gets a two-point line and so its hide zones, by V25's trigger); then the pending file is executed. Assertions, a test each:
  - `everyCaseMovesAsThePhoneMovesIt`: per case, live hikes' `(id, file_id, hiked_on, title)` and tombstones equal `moved.hikes`; live `own_route` ids equal `moved.routes`.
  - `aMovedLineKeepsItsHideZones`: `hike.start_zone_id` and `end_zone_id` are the track's own from before, id for id; no new `hide_zone` row was made.
  - `aZoneOnlyRoutesUsedForgetsItsAnchor` (ruling 8).
  - `everyHikeItChangesHasANewRevision`: each changed or made hike's `revision` is greater than the person's `hike_revision` before, and `app_user.hike_revision` is the greatest.
  - `theFiguresAreTheSummarysOrTheTracksByTheMark` and `summaryActualKeepsOnlyTheTimes` (ruling 2).
  - `aMadeHikeIsPrivateAndDatedInSouthAfrica`: a track starting `2026-12-01T22:30:00Z` is dated `2026-12-02`.
  - `storedMapPicturesAreStale` (ruling 10).
  - `noColumnOrTriggerStillNamesTrackId`: `hike.track_id` is gone and `pg_trigger`/`pg_proc` bodies do not mention `track_id` or a table `track`.
  - `aLineWrittenAfterwardsGetsZonesFromTheHikeTrigger`: after the file ran, `update hike set line = ...` on a hike with none fills both zone ids; and with `hide_zone_for` made to raise, the hike is saved with null zones.
- [ ] **Step 7: Run** `./mvnw test -Dtest=HikeLinesMigrationTest`. Expected: fails, file missing.
- [ ] **Step 8: Write the migration** as one transaction (Flyway's default). In this order:
  1. `hike` gains `line geography(MultiLineString,4326)`, `line_bbox double precision[]`, `line_source text check (line_source in ('IMPORTED','RECORDED'))`, `line_started_at timestamptz`, `line_ended_at timestamptz`, `distance_m double precision`, `ascent_m integer`, `moving_s integer`, `figures_mark integer`, `file_id uuid`, `file_bytes bigint not null default 0`, `start_zone_id bigint references hide_zone (id)`, `end_zone_id bigint references hide_zone (id)`; indexes on the two zone columns.
  2. Hikes made for recordings (the rule's adoptions and pairs), then lines given to their hikes (claim order: a hike whose id is not its `track_id` first, then the earlier walk by `coalesce(started_at, hiked_on at midnight +02:00)` with unknown last, then id), zones copied with them, figures by ruling 2, `summary` narrowed.
  3. Rows of `track` that a hike now owns are deleted; the rest stay.
  4. V31's three functions and triggers that name `track` or `track_id` are dropped and made again on `hike`'s own columns (`line`, the zone ids, `deleted_at`, `hide_ends`, `user_id`); `hike_map_picture_of_zone` joins `hike` alone.
  5. `track_hide_zones` and its trigger are dropped; `hike_hide_zones()` and `create trigger hike_hide_zones before insert or update of line on hike` do the same on `hike` (V25's body, with the anchor clean-up looking at `hike`).
  6. `alter table track rename to own_route`; it drops `start_zone_id`, `end_zone_id`, `started_at`, `ended_at`, `moving_s`; its indexes are renamed to match; anchors forgotten per ruling 8.
  7. `hike.track_id` is dropped. `create unique index hike_file_idx on hike (user_id, file_id) where file_id is not null and deleted_at is null`.
  8. Revisions by V20's pattern for every hike changed or made; `update hike_map_picture set stale = true`.
- [ ] **Step 9: Run the test again.** Expected: passes. Run `./mvnw verify`. Expected: the whole suite passes (nothing else changed).
- [ ] **Step 10: Commit** `git add app/scripts/moving-cases.ts app/src/lib/library/move.ts app/src/lib/library/move.test.ts app/src/lib/library/moving-cases.test.ts app/src/lib/data/types.ts app/package.json server/src/test` with "The move of hikes and tracks to one record is written for the phone and for the server, and both pass the same cases".

### Task 2: The server reads and writes a hike with its line

**Files:**
- Move: `server/src/test/resources/pending/V34__hikes_own_their_lines.sql` to `server/src/main/resources/db/migration/`
- Modify: `hike/Hike.java`, `hike/HikeDtos.java`, `hike/HikeService.java`, `hike/HikeOpenApi.java`, `hike/SharedLines.java`, `hike/SharedHikeService.java`, `hike/HiddenEnds.java`, `visit/VisitTicker.java`, `visit/VisitAccess.java`, `hikemap/MapPictures.java`, `media/MediaSweep.java`, `account/AccountDeletionService.java`, `account/ClaimedAccount.java`
- Rename: `track/Track*.java` to `route/OwnRoute*.java` (package `za.kaapspoor.server.ownroute`; entity `OwnRoute` on table `own_route`)
- Modify: `HikeLinesMigrationTest` (migrates to 34 in place of running the file), every test and fixture the survey's section 3 lists as writing `track` by SQL or posting a track before a hike (`ShareFixtures`, `TestData.wipe`, `HiddenZonesTest`, `MapPictureApiTest`, `TrackApiTest`, `AccountDeletionApiTest`, `SharedHikeApiTest`, `PasswordResetApiTest`, `MediaSweepTest`, `HikeApiTest`, `SharedLinesTest`, `VisitAccessTest`, `VisitFixtures`), and the three that run an old migration over the present schema (`HideEndsMigrationTest`, `NurseryRavineMigrationTest`, `HiddenZonesTest.tracksFromBeforeZonesGetTheirsWhenTheMigrationRuns`: move each to the fresh-database-at-an-older-version style, or delete the last if V34's test covers it and say so)

**Interfaces:**
- Consumes: Task 1's migration and columns.
- Produces: the records, in `HikeDtos` (paths are still `/api/v1` after this task; Task 3 moves them):

```java
public record HikeLineWrite(@NotNull UUID fileId, @NotNull String source, Instant startedAt, Instant endedAt,
        List<Double> bbox, List<List<List<Double>>> line) {}
public record HikeLine(UUID fileId, String source, Instant startedAt, Instant endedAt, List<Double> bbox,
        List<List<List<Double>>> line, long fileBytes) {}
// HikeWrite: trackId goes; added: HikeLineWrite line, Boolean lineRemoved, Double distanceM, Integer ascentM,
//            Integer movingS, Integer figuresMark
// Hike:      trackId goes; added: HikeLine line, Double distanceM, Integer ascentM, Integer movingS, Integer figuresMark
```

  `OwnRouteWrite`: name, source, addedAt, distanceM, ascentM, bbox, line, terrain, updatedAt, deleted. `OwnRoute`: those plus id, fileBytes, revision.
  Storage key stays `TrackService.key(userId, fileId)` under whatever name the class now has.

- [ ] **Step 1: Write the tests first, failing**, in `HikeApiTest` (new or changed), by name:
  - `aHikeIsSavedWithItsLineOnceTheFileIsThere`: file uploaded under `fileId`, hike put with `line`; the answer's `line.fileBytes` is the object's size and `distanceM` is as sent.
  - `aLineWhoseFileIsNotThereIsNotTaken`: the hike is saved, `line` is null in the answer; put again after the upload and it has it (ruling 4).
  - `aWriteThatSaysNothingOfTheLineKeepsIt`: put with `line` absent after a line was stored: line, figures and zones unchanged.
  - `lineRemovedTakesTheLineAndItsFile`, `deletingAHikeTakesItsLineAndItsFile` (object deleted after commit).
  - `figuresWithALesserMarkDoNotReplaceBetterOnes`, `anOlderWriteWithAGreaterMarkGivesOnlyItsFigures` (ruling 5; the second also gets a new revision and leaves the title).
  - `twoLiveHikesCannotHaveOneFile` (409, "Another hike has that line.").
  - `aHikeTakesTheFileOfARouteAndTheRouteIsGone` (ruling 9): the route is a tombstone with a new route revision, the object is still in storage.
  - `aHikeWithNoRouteNeedsATitleOrALine` (the message says line, not track).
  And: `MediaSweepTest.aLiveHikesFileIsKeptAndAnOrphanIsSwept`; `AccountDeletionApiTest.deletingTheAccountRemovesHikeFilesByFileId`; `SharedHikeApiTest.othersAreToldDistanceOnlyForAHikeWithALine` (ruling 3); `HiddenZonesTest` and `SharedLinesTest` rewritten on hikes with their present assertions unchanged.
- [ ] **Step 2: Run** the named classes. Expected: they do not compile or fail.
- [ ] **Step 3: Implement.** Move the migration file into place. `Hike` entity: the new columns (line read through a formula as `Track` did at survey 2, written by SQL after the save as `TrackService` did). `HikeService.upsert`: rulings 4, 5 and 9, the limits `TrackService` had on name, distance, climb, moving time, mark range and 2,000 line points. Every query in the survey's table "Every query joining hike to track" reads the hike's own columns; `HiddenEnds` takes the hike's alias. `MediaSweep` and account deletion know live files as `hike.file_id` of live hikes and `own_route.id` of live routes. Quota is the sum of `file_bytes` over both. Deleting a route deletes its object unless a live hike has that file. `OwnRouteService` is `TrackService` less times, moving time and zones.
- [ ] **Step 4: Run** `./mvnw verify`. Expected: the whole suite passes except `OpenApiSnapshotTest`, which Task 3 settles; run it with `-Dopenapi.update=true` at the end of Task 3 only.
- [ ] **Step 5: Commit** in two or three commits by subject (schema and entities; what others see; files and deletion), each a sentence.

### Task 3: The new addresses, and 410 for the old sync

**Files:**
- Modify: `hike/HikeController.java`, `ownroute/OwnRouteController.java`, `web/RequestSizeLimit.java`, `web/SecurityConfig.java` and any rate-limit configuration that names `/api/v1/tracks`
- Create: `web/RetiredSyncController.java`, `hike/HikeLineController.java`
- Modify: `server/openapi.json`; tests that call the moved addresses

**Interfaces:**
- Produces:

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/v2/hikes?since&limit` | | `HikeChanges` |
| `PUT /api/v2/hikes/{id}` | `HikeWrite` | `Hike` |
| `POST /api/v2/hikes/{id}/line/upload` | `LineUploadRequest(long bytes, UUID fileId)` | `Signed` |
| `GET /api/v2/hikes/{id}/line/file` | | `Signed` |
| `GET /api/v2/routes?since&limit` | | `OwnRouteChanges(routes, next, hasMore)` |
| `PUT /api/v2/routes/{id}` | `OwnRouteWrite` | `OwnRoute` |
| `POST /api/v2/routes/{id}/upload` | `UploadRequest(bytes)` | `Signed` |
| `GET /api/v2/routes/{id}/file` | | `Signed` |
| `GET /api/v1/hikes`, `PUT /api/v1/hikes/{id}`, anything under `/api/v1/tracks` | | 410, detail "This version of the app can no longer sync. Update it and nothing is lost." |

  The other `/api/v1/hikes/...` addresses stay where they are.

- [ ] **Step 1: Tests first, failing.** `RetiredSyncApiTest`: each retired address answers 410 with that detail when signed in, and `GET /api/v1/hikes/{id}/shared` still answers 200. `HikeLineApiTest`: the upload link is refused with 403 for an unverified address, 400 over 5,000,000 bytes, 409 over the account's quota (hikes' and routes' bytes together), 409 when `fileId` is another live hike's; and after each refusal `PUT /api/v2/hikes/{id}` with the line still saves the hike without it (Review Focus 3). `the file link is the owner's alone` (404 for anyone else). Existing hike and route tests call the v2 paths.
- [ ] **Step 2: Run them.** Expected: fail.
- [ ] **Step 3: Implement.** `RetiredSyncController` is hidden from the contract (`@Hidden`). The upload keeps the 30-an-hour limit the track upload had. Error messages that a hiker can be shown say hike, line or route, never track (grep the server's message strings).
- [ ] **Step 4: Update the contract:** `./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true`, read the diff of `server/openapi.json` (no `/api/v1/tracks`, no v1 hike list or put, no `trackId`), then `./mvnw verify`. Expected: passes whole. Do **not** run `npm run gen:api` here: Task 6 does, when the app is ready for it.
- [ ] **Step 5: Commit** "Hikes and routes to follow sync at new addresses, and an app from before answers that it must be updated".

### Task 4: The phone's new stores, filled by the move and checked

Nothing reads the new stores yet: the app behaves as before, with the move done beside it.

**Files:**
- Modify: `app/src/lib/journal/db.ts` (version 6), `app/src/lib/journal/db.test.ts`
- Create: `app/src/lib/library/move-stores.ts`, `app/src/lib/library/move-stores.test.ts`

**Interfaces:**
- Consumes: `moveOf`, `Moved`, `Points` (Task 1).
- Produces: in `kaapspoor` version 6, stores `walks` (key `id`, index `byRoute` on `routeId`), `ownRoutes` (key `id`), `points` (key `id`); the old `hikes` store and the whole `spoorsny-tracks` database are not written to. And:

```ts
export type MoveState = 'unknown' | 'done' | 'failed';
export const moveState: Readable<MoveState>;
/** Runs the move if it has not been done. Safe to call again; never throws. */
export function moveStores(): Promise<MoveState>;
/** Meta key holding `{ version: 1, at }` once the check has passed. */
export const MOVED_KEY = 'libraryMoved';
```

- [ ] **Step 1: Tests first, failing** (fake-indexeddb, as `journal/db.test.ts`):
  - `an upgrade from version 5 keeps every hike and adds the empty stores`.
  - `the move writes every walk, route and set of points, and then says done`: counts equal `moveOf`'s, and the meta key is set.
  - `the check counts walks and points`: live hikes plus made hikes equal the walks written; for every line the number of points in `points` equals the track's; a mismatch (inject by a `moveOf` stand-in that drops one) leaves the meta key unset, empties the three new stores, reports to Sentry once and gives `failed`.
  - `a move cut short starts clean`: new stores half filled and no meta key, then `moveStores()` gives `done` with exactly the right counts.
  - `a second call does nothing` once done.
  - `the old stores are as they were` after a move, record for record.
  - `tombstones known to this phone are given to the rule` (deleted hikes in the old store).
  - `nothing to move is done`: a new install gives `done` with empty stores.
- [ ] **Step 2: Run them.** Expected: fail.
- [ ] **Step 3: Implement.** The new stores are written in one transaction; the meta key in the same one, after the check. Reading the old tracks uses `tracks/store.ts`'s own database opening, read-only.
- [ ] **Step 4: Run** `npm test` and `npm run check`. Expected: pass.
- [ ] **Step 5: Commit** "The phone moves its hikes and tracks to one record beside the old ones, and checks the count before it trusts them".

### Task 5: The app lives on the new stores

The switch. After this task the app reads and writes only the new shape; both old syncs are off until Tasks 6 and 7 bring the new ones.

**Files:**
- Modify: `app/src/lib/data/types.ts` (`MovedHike` becomes `Hike`; the old one becomes `OldHike` in `library/move.ts`), `app/src/lib/journal/store.ts`, `app/src/lib/tracks/store.ts`, `app/src/lib/library/store.ts`, `app/src/lib/library/list.ts`, `line-actions.ts`, `pages.ts`, `app/src/lib/tracks/save-recording.ts`, `app/src/lib/hike/*` and every reader in the survey's section 8 table
- Create: `app/src/lib/library/routes.ts` (the routes-to-follow store), `app/src/lib/library/points.ts`, `app/src/lib/library/figures.ts`
- Delete: `app/src/lib/library/adopt.ts`, `remove.ts`, `app/src/lib/tracks/being-saved.ts` and their tests; the old `sync/sync.ts` hike phases and `tracks/sync.ts` are switched off (their tests deleted), not rewritten here
- Modify: `app/src/routes/+layout.svelte`, `routes/hikes/+page.svelte`, `routes/routes/+page.svelte`, `routes/hike/+page.svelte`

**Interfaces:**
- Consumes: `moveStores`, `moveState` (Task 4).
- Produces:

```ts
// library/points.ts
export function pointsOf(fileId: string): Promise<Points | null>;
export function putPoints(p: Points): Promise<void>;
export function deletePoints(fileId: string): Promise<void>;
// library/figures.ts
export interface Figures { distanceM: number | null; ascentM: number | null; movingS: number | null; mark: number | undefined }
export function figuresOf(hike: Hike): Figures;
// library/routes.ts
export const ownRouteRecords: Readable<OwnRoute[]>;      // tombstones included
export function addRoutes(parsed: ParsedTrack[], source?: OwnRoute['source']): Promise<OwnRoute[]>;
export function renameRoute(id: string, name: string): Promise<void>;
export function deleteRoute(id: string): Promise<void>;
export function setRouteVisible(id: string, visible: boolean): Promise<void>;
/** Makes the route a hike with its line and takes it out of the routes, in one transaction. */
export function walkedRoute(id: string, day: string, visibility: Visibility): Promise<Hike>;
// journal/store.ts
export function setHikeVisible(id: string, visible: boolean): Promise<void>;   // no stamp, not synced
export function removeLine(id: string): Promise<void>;                          // sets lineRemoved, deletes the points
// tracks/store.ts keeps `savedTracks: Readable<SavedTrack[]>` as a view: one entry per live line, a hike's
// (id = line.fileId, name = the hike's title) or a route's, with its points, so the map layer, following,
// photo pins and pace read as they do now. `kindOfLine(id)` and `pageOfLine(id)` say whose it is.
```

- [ ] **Step 1: Tests first, failing.** Rewrite the unit tests of the files above for the new shape. New ones by name:
  - `journal/store.test.ts`: `a hike is read from the walks store`, `deleting a hike deletes its points`, `removing a line leaves the hike and says so to the account`, `a hike made for a recording whose line another hike has is not listed` (ruling 6, in `library/store.test.ts`).
  - `tracks/save-recording.test.ts`: `a saved recording is one hike with its line and its points`, `a recording kept without the form is a private hike titled by its day`, `a failed save leaves the recording in the recorder`.
  - `library/routes.test.ts`: `I walked this makes one hike and no route, in one go` (a throw halfway leaves the route).
  - `library/figures.test.ts`: `a hike's figures are its own, whatever its summary once said`.
  - `routes/hikes` and `routes/routes` page tests: `the pages say the update could not be finished, and offer Try again and Export everything` when `moveState` is `failed`; `recording still works while the move has failed, and its recording waits`.
- [ ] **Step 2: Run them.** Expected: fail.
- [ ] **Step 3: Implement.** `+layout.svelte` runs `moveStores()` before `hydrate()`; on `failed`, nothing is hydrated from the new stores and sync does not start. Readers of `hike.trackId` read `hike.line?.fileId`; readers of `summary.actual.distanceM`, `ascentM`, `movingS`, `terrain` read `figuresOf(hike)`. `guidance` in local storage keeps its `{kind: 'track', id}` shape: the id is a line's `fileId` or a route's id, as before. A new recording's `fileId` is its hike's id. `finish()` with an earlier end (`session.svelte.ts:392`) still saves the recording as a private hike of its own (plan 3 changes that).
- [ ] **Step 4: Run** `npm test`, `npm run check`. Expected: pass. Run `npx playwright test e2e/hikes.spec.ts --workers=2`; where a spec fails only because it writes the old stores or mocks the old sync, leave it for Task 9 and list it in the report.
- [ ] **Step 5: Commit** in commits by subject (stores; recording; pages), each a sentence.

### Task 6: One sync for hikes

**Files:**
- Modify: `app/src/lib/api/schema.d.ts` (`npm run gen:api`), `app/src/lib/sync/sync.ts`, `app/src/lib/sync/figures.ts`, `app/src/lib/sync/sync.test.ts`
- Create: `app/src/lib/sync/hike-line.ts` (upload and download of a hike's file), `app/src/lib/sync/two-devices.test.ts`, `app/src/lib/sync/fake-account.ts` (the fake server, with the real accept rules: later `updatedAt`, tombstones, rulings 4, 5 and 9)

**Interfaces:**
- Consumes: Task 3's addresses, Task 5's stores.
- Produces: `toWrite(hike: Hike): HikeWrite` and `fromServer(server, local): Hike` for the new shape; `uploadLine(hike): Promise<'uploaded' | 'later' | 'refused'>`; `downloadLine(hike): Promise<void>`; `repairFigures(me)` over hikes and routes with one `repairSent` each.

- [ ] **Step 1: Tests first, failing.**
  - `sync.test.ts`: `the file goes up before the record`; `a refused upload still sends the hike, without a line, and tries the file later` (403, 400, 409 quota; Review Focus 3); `a hike edited before its file came down keeps its line on the account` (Review Focus 2: the write carries no `line`); `a record from the account never drops points held here`; `a pulled hike with a line it has not got is marked needsFile and the file is fetched`; `a pulled tombstone removes the points`; `lineRemoved is sent once and then forgotten`; `visible is never sent`; `figures from the account replace these only with a greater mark`; `a height read from part of a map is never marked complete`; `times are compared as times` (microseconds against milliseconds).
  - `two-devices.test.ts`, each with both orders of who syncs first: `one phone moved offline and one online meet with the same ids and no walk twice` (Review Focus 1); `a phone moved offline with a later edit wins that edit`; `a recording saved on one phone is one hike on the other, with its file`; `a hike deleted on one phone is gone on the other, line and points`; `I walked this on one phone is a hike and no route on the other`.
  - `figures.test.ts`: `one repair for a hike's figures, sent once for a copy`.
- [ ] **Step 2: Run them.** Expected: fail.
- [ ] **Step 3: Implement.** Run `npm run gen:api` first. The run order in `runOnce` becomes: re-queued writes, upload hike files, push hikes, push routes (Task 7 fills it), visits, photos, outbox, pull hikes then fetch files, pull routes, visits, photos, notes, repair. The adoption phase and its timer are gone. A 410 from any sync address stops the run with the status message "This version can no longer sync. Update the app." (it cannot happen to this build; it is for the next time).
- [ ] **Step 4: Run** `npm test`, `npm run check`. Expected: pass.
- [ ] **Step 5: Commit** "Hikes sync as one record, the file first and the record after".

### Task 7: One sync for routes to follow

**Files:**
- Create: `app/src/lib/library/routes-sync.ts`, `routes-sync.test.ts` (from `tracks/sync.ts` and its test, less the hike parts)
- Delete: `app/src/lib/tracks/sync.ts`, `tracks/sync.test.ts`
- Modify: `app/src/lib/sync/sync.ts`, `app/src/routes/account/+page.svelte` (the counts say hikes and routes to follow)

**Interfaces:**
- Consumes: `/api/v2/routes` (Task 3), `library/routes.ts` (Task 5), `fake-account.ts` (Task 6).
- Produces: `pushRoutes(me)`, `pullRoutes(me)`, `downloadRouteFile(route)`; cursor meta key `routeCursor:{me}`, starting from `trackCursor:{me}` when that exists.

- [ ] **Step 1: Tests first, failing:** the cases of `tracks/sync.test.ts` that are about a line no hike owns, carried over by name with "route" for "track"; and `a route the account made a hike's line goes from here when its tombstone comes`, `a route's cursor carries on from the track cursor`.
- [ ] **Step 2: Run them.** Expected: fail. **Step 3: Implement.** **Step 4:** `npm test`, `npm run check`: pass.
- [ ] **Step 5: Commit** "Routes to follow sync on their own".

### Task 8: Export and import

**Files:**
- Modify: `app/src/lib/journal/io.ts`, `io.test.ts`, `app/src/routes/settings/+page.svelte`

**Interfaces:**
- Produces: export **version 4**: `{ version: 4, exportedAt, hikes: [hike fields..., gpx?], routes: [{ id, name, source, addedAt, gpx }], routeNotes, visits, comments, reactions, premium }`. A hike's `gpx` is its whole recording. `parse` reads versions 1 to 4; 1 to 3 go through `moveOf`.

- [ ] **Step 1: Tests first, failing:** `an export and its import give the same hikes, lines and routes` (ids, figures, points counts); `a version 3 file is read through the moving rule` (a file with a hike, its track, a lone recording and an imported track gives two hikes and one route); `importing a hike already here by id does not double its line`; `Replace deletes the lines of hikes it removes`; `Export everything works while the move has failed` (it reads the old stores and writes version 3).
- [ ] **Step 2: Run.** Fail. **Step 3: Implement.** The Replace question's sentence becomes: "Hikes not in the file are deleted from this phone, with their lines." **Step 4:** `npm test`, `npm run check`: pass.
- [ ] **Step 5: Commit** "The export holds each hike with its line, and an older export is still read".

### Task 9: The browser tests

**Files:**
- Modify: `app/e2e/helpers.ts` (`keepLines` and the database writes), and the specs the survey's trap 21 lists (finish-hike, friends-corner, friends-fixtures, hand-logged, hike-summary, hikes, lighter-look, map-picture, photos, reactions-comments, share-picture) plus any Task 5 reported

- [ ] **Step 1: Update helpers and mocks** to the new stores (`walks`, `ownRoutes`, `points`, the moved meta key) and the v2 addresses.
- [ ] **Step 2: Add `@core` tests** in the spec of each feature: `a recording saved is one hike, with its line, and nothing in Routes to follow`; `a phone from before the update opens with its hikes and lines where they were` (seed the old stores, open the app, see the same rows and a line on the map); `the update could not be finished: Try again finishes it` (first move made to fail by a seeded bad record); `I walked this moves a route to Hikes`; `a hike's file goes up before its record` (order of the mocked requests).
- [ ] **Step 3: Run** each changed spec, then `npx playwright test --grep "@core" --workers=2 --reporter=line`. Expected: all pass.
- [ ] **Step 4: Commit** "The browser tests stand on one record per walk".

### Task 10: The words

**Files:**
- Modify: `app/src/routes/privacy/+page.svelte` (or where the policy is), `routes/settings/+page.svelte`, `routes/account/+page.svelte`, `server/README.md`, `CLAUDE.md` (the `neon.ts` row says what the file is), `README.md` where it describes hikes and tracks

- [ ] **Step 1:** grep the app's templates and the server's messages for "track" in text a hiker reads; each becomes hike, line or route to follow. A unit test `no page a hiker reads says track` already exists from plan 1 if the survey shows one; extend it to the server's messages file, else add it.
- [ ] **Step 2:** `npm test`, `npm run check`, `./mvnw verify`: pass.
- [ ] **Step 3: Commit** "Nothing a hiker reads says track".

### Task 11: The release steps, written down and rehearsed locally

**Files:**
- Create: `docs/runbooks/hikes-merge-release.md`, `server/scripts/trial-migration.sh`

- [ ] **Step 1: Write the script:** given a Postgres address (a Neon branch of the live database), it prints the counts before (live hikes, live tracks by source, tracks a hike points at, tombstones, hide zones, files' bytes), runs the server image's Flyway migration against that address only, prints the counts after (live hikes, hikes with a line, routes, zones, bytes) and the five checks: no live hike lost; every track accounted for as a line, a made hike or a route; every moved line's zones unchanged; bytes equal; no hike with a line and no `file_id`. It refuses an address whose host is the live one.
- [ ] **Step 2: Rehearse** it against a local Postgres seeded with `cases.json` (the migration test's seeding, as a main in test scope or a SQL dump). Expected: all five checks say yes.
- [ ] **Step 3: Write the runbook** in the spec's release order: the way-back branch; the trial; the server; the site and app straight after (the server's deploy needs the site's index files, so the order of the two workflows on one push is stated, with the re-run that `server/README.md` describes); the phone; what to look at; how to go back (point the server at the way-back branch and redeploy the commit before).
- [ ] **Step 4: Commit** "The steps for releasing the merge are written, with a trial run that counts before and after".
