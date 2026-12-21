# Hikes and tracks on the account — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every track in My tracks, and every hike (with or without a route), is backed up to the person's account, and a new phone gets them all back.

**Architecture:** Tracks become a second synced entity beside hikes, using the same revision-based, last-write-wins sync. The full track goes from the phone straight to a private R2 bucket through a short-lived signed URL. The server keeps the record, a simplified line and the stats, never the file's bytes. Hikes lose their required route and gain a title, a description, a hide-the-ends flag and a link to a track.

**Two departures from the spec's wording, both builder's calls:**
- The distance, climb, moving time and box live on the **track**, and a hike shows its track's. That avoids keeping two copies in step.
- The upload queue is the sync engine's own pending flags, with backoff, which already survive restarts. The "Wi-Fi only" setting arrives with photos in plan 3, where the files are big enough to matter.

**Tech Stack:** Spring Boot 3 + Flyway + PostGIS + hibernate-spatial (JTS), AWS SDK v2 S3 presigner against R2; SvelteKit + idb + openapi-fetch; Vitest; Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-21-accounts-friends-photos-design.md` (plan 1 of 5 in its Build order).

## Global Constraints

- The server never carries file bytes: uploads and downloads go straight to R2 with signed URLs (PUT 15 minutes, GET one hour).
- Bucket `spoorsny-media`, private, in the `studenttrove` Cloudflare account (cf profile `studenttrove`). It is kept apart from `spoorsny-tiles`.
- Track object key: `tracks/<userId>/<trackId>.json.gz`. Largest accepted file: 5 MB.
- Simplified line: Douglas–Peucker at 5 m, at most 2,000 points in total, raising the tolerance until it fits.
- Library tracks are always private: only their owner sees their record, line or file.
- New hikes default to **Friends**, or the person's own default. **Hikes that already exist keep their visibility**: nothing already saved becomes more visible.
- Journal notes are always private: the server stores `notes_visibility = 'PRIVATE'` whatever is sent.
- `hide_ends` default: on when the start or the end is more than 300 m from every known route point and every loaded written place.
- The phone keeps its copy of a track until the server has confirmed the record. Nothing in this plan deletes a local track except the person.
- Never add `Co-Authored-By: Claude` to commits. Pushing `main` deploys the site and the server: ask the owner first.

## Review Focus

1. **A track recorded offline on the mountain, synced days later.** The upload and the record must land, the hike that points to the track must not be refused, and nothing is lost in between. Tests: Task 2 accepts a hike whose `trackId` the server doesn't know yet; Task 6 queues and retries.
2. **An old journal opened by the new app.** Existing hikes must keep their visibility (not become Friends), keep their route, and sync without a 400. Test in Task 5.
3. **Signing in on a phone that already has tracks from before the update.** They upload once each, with no duplicates on a second sign-in. Test in Task 6.
4. **A shared phone.** Tracks owned by another account must not show, upload or export while someone else is signed in. Test in Task 6.
5. **A deleted track or account.** The R2 object must go, and must not come back on the next pull. If the delete call to R2 fails, the sweep removes the object later. Tests in Task 4.

---

### Task 1: Media store on the server

**Files:**
- Modify: `server/pom.xml` (add `software.amazon.awssdk:s3` and `software.amazon.awssdk:url-connection-client` with a pinned BOM; exclude `netty-nio-client` and `apache-client`)
- Create: `server/src/main/java/za/kaapspoor/server/media/MediaStore.java`, `R2MediaStore.java`, `MediaConfig.java`, `MediaProperties.java`
- Modify: `server/src/main/resources/application.yml`, `server/src/test/resources/application-test.yml`
- Create: `server/src/test/java/za/kaapspoor/server/media/InMemoryMediaStoreConfig.java`, `R2MediaStoreTest.java`

**Interfaces:**
- Produces:
  ```java
  public interface MediaStore {
      record Signed(String url, Map<String, String> headers, Instant expiresAt) {}
      record StoredObject(String key, long bytes, Instant lastModified) {}
      Signed signPut(String key, String contentType, Duration ttl);
      Signed signGet(String key, Duration ttl);
      Optional<StoredObject> head(String key);
      void delete(String key);              // no error when absent
      List<StoredObject> list(String prefix); // every page
  }
  ```
  `InMemoryMediaStoreConfig.InMemoryMediaStore` (`@Primary` test bean) has `put(String key, long bytes, Instant lastModified)` for planting objects, `keys()`, and `boolean failing` so deletes throw.
- Config `kaapspoor.media.*`: `endpoint` (`https://<account>.r2.cloudflarestorage.com`), `bucket` (default `spoorsny-media`), `access-key-id`, `secret-access-key`. If they're unset, the `R2MediaStore` bean still starts, and every call throws `IllegalStateException("media storage is not configured")`.

- [ ] **Step 1:** Write `R2MediaStoreTest`. Using a fixed endpoint, bucket and keys (no network), `signPut("tracks/u/t.json.gz", "application/gzip", 15 min)` returns a URL whose host is the endpoint's, whose path ends `/spoorsny-media/tracks/u/t.json.gz` (path-style), which carries `X-Amz-Expires=900`, and whose `headers` contain `Content-Type: application/gzip`. `signGet` gives `X-Amz-Expires=3600` for one hour. An unconfigured store throws on `signPut`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=R2MediaStoreTest` and expect a compile FAIL.
- [ ] **Step 3:** Implement `R2MediaStore` with `S3Presigner` and `S3Client` built for region `auto`, path-style access, and `UrlConnectionHttpClient`. `list` follows continuation tokens. Implement the test bean.
- [ ] **Step 4:** Run the test and expect PASS. Then run the whole suite `./mvnw verify` (Docker Desktop running, `JAVA_HOME` set to JDK 21) and expect PASS.
- [ ] **Step 5:** Commit: `Media store: signed R2 uploads and downloads for the server`.

### Task 2: Tracks on the server

**Files:**
- Create: `server/src/main/resources/db/migration/V8__track_and_hike_fields.sql`
- Create: `server/src/main/java/za/kaapspoor/server/track/` with `Track.java`, `TrackRepository.java`, `TrackDtos.java`, `TrackService.java`, `TrackController.java`, `TrackOpenApi.java`, `TrackLines.java`
- Test: `server/src/test/java/za/kaapspoor/server/track/TrackApiTest.java`

**Interfaces:**
- Consumes: `MediaStore` (Task 1).
- Migration V8 (it also carries Task 3's hike columns, so there's one migration):
  ```sql
  alter table app_user add column track_revision bigint not null default 0;
  alter table app_user add column default_hike_visibility text not null default 'FRIENDS'
      check (default_hike_visibility in ('PRIVATE','FRIENDS','PUBLIC'));
  create table track (
      id uuid primary key, user_id uuid not null references app_user (id),
      name text not null, source text not null check (source in ('IMPORTED','RECORDED')),
      added_at timestamptz not null, started_at timestamptz, ended_at timestamptz,
      distance_m double precision not null, ascent_m integer, moving_s integer,
      bbox double precision[], line geography(MultiLineString, 4326),
      file_bytes bigint not null, client_updated_at timestamptz not null,
      deleted_at timestamptz, revision bigint not null, received_at timestamptz not null);
  create index track_user_revision_idx on track (user_id, revision);
  alter table hike alter column route_id drop not null;
  alter table hike add column title text not null default '',
      add column description text not null default '',
      add column hide_ends boolean not null default false,
      add column track_id uuid;           -- no FK: a hike may arrive before its track
  update hike set notes_visibility = 'PRIVATE';
  ```
- Produces, under `/api/v1/tracks`:
  - `POST /{id}/upload` → `Signed` for key `tracks/<me>/<id>.json.gz`, content type `application/gzip`. Returns 409 when the id belongs to another user, and 409 when it's a tombstone.
  - `PUT /{id}` with body `TrackWrite(name, source, addedAt, startedAt, endedAt, distanceM, ascentM, movingS, bbox[4], line: double[][][] (segments of [lon,lat]), updatedAt, deleted)` → `TrackDtos.Track` (the same fields plus `id, fileBytes, revision, deleted`). It's always 200 with the server's state, using the same LWW, tombstone-is-final and per-user-revision rules as `HikeService.upsert`, with the revision taken from `app_user.track_revision`.
  - `GET ?since=&limit=` → `TrackChanges(tracks, next, hasMore)`, with a page of at most 500, as for hikes.
  - `GET /{id}/file` → `Signed` (GET, one hour). Owner only; any other caller or a tombstone gets 404.
- `TrackLines.toGeography(double[][][]) : MultiLineString` and back. JTS SRID 4326.

- [ ] **Step 1: Write failing tests in `TrackApiTest`**, using the `HikeApiTest` setup and `InMemoryMediaStore`:
  - `putWithoutFileIs409`: a PUT before any object exists → 409, detail `"Upload the track file first."`
  - `putAfterUploadStoresRecordAndBytes`: plant `tracks/<me>/<id>.json.gz` at 120_000 bytes → 200, `fileBytes == 120000`, `revision == 1`, and the line round-trips.
  - `fileOverFiveMbIsRefusedAndRemoved`: plant 5_000_001 bytes → 400, and the object has gone from the store.
  - `lineOver2000PointsIs400`, `segmentOfOnePointIs400`, `lonLatOutOfRangeIs400`.
  - `uploadUrlForSomeoneElsesIdIs409` and `fileUrlIsOwnerOnly` (another user gets 404).
  - `changesPageBySinceLikeHikes`: three writes, `since=1&limit=1` → one track, `hasMore` true.
  - `olderWriteLoses` and `tombstoneIsFinal`, mirroring the hike tests.
  - `tombstoneScrubsAndDeletesObject`: a delete → `name ''`, null line, null stats, and the object has gone.
- [ ] **Step 2:** Run `./mvnw test -Dtest=TrackApiTest` and expect FAIL.
- [ ] **Step 3:** Implement the migration, entity, service and controller. Validation limits: name up to 120 characters, `distanceM` 0–1,000,000, `ascentM` 0–20,000, `movingS` 0–30 days, `addedAt` and `updatedAt` clamped to now as hikes do. The object's delete on a tombstone happens after commit (`TransactionSynchronization.afterCommit`); a failure there is logged and left to the sweep (Task 4).
- [ ] **Step 4:** Run the test and expect PASS. Run `./mvnw verify` and expect PASS, except `OpenApiSnapshotTest`, which is refreshed in Task 3.
- [ ] **Step 5:** Commit: `Tracks on the account: records, simplified lines and signed file links`.

### Task 3: Hikes without a route, and the share default

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/hike/Hike.java`, `HikeDtos.java`, `HikeService.java`
- Modify: `server/src/main/java/za/kaapspoor/server/account/AppUser.java`, `MeController.java`
- Modify: `server/openapi.json` (snapshot), `app/src/lib/api/schema.d.ts` (generated)
- Test: `server/src/test/java/za/kaapspoor/server/hike/HikeApiTest.java`, `server/src/test/java/za/kaapspoor/server/account/MeApiTest.java` (new)

**Interfaces:**
- `HikeWrite` gains `title` (string, optional, default `""`, up to 120), `description` (optional, default `""`, up to 5,000), `hideEnds` (boolean, optional, default false) and `trackId` (uuid or null). `routeId` becomes optional (string or null). `notesVisibility` becomes optional and is ignored.
- `HikeDtos.Hike` gains the same four fields. `routeId` is nullable. `notesVisibility` is always `PRIVATE`.
- `GET /me` and `PATCH /me` gain `defaultHikeVisibility` (`PRIVATE` | `FRIENDS` | `PUBLIC`). `PATCH` accepts `displayName` and/or `defaultHikeVisibility`, each optional.

- [ ] **Step 1: Write failing tests:**
  - `hikeWithoutRouteNeedsATitleOrTrack`: no route, blank title, no track → 400 `"A hike needs a route, a title or a track."`. No route but a title → 200.
  - `unknownRouteStill400`.
  - `trackIdOfSomeoneElsesTrackIs400`; `trackIdNotYetOnServerIsAccepted`.
  - `notesVisibilityIsAlwaysPrivate`: send PUBLIC → the response says PRIVATE.
  - `oldClientBodyStillAccepted`: the body from `HikeApiTest.body(...)` (no new fields) → 200, with title `""` and `hideEnds` false.
  - `MeApiTest.defaultVisibilityStartsFriendsAndCanChange`.
  - Existing deletion tests that select hike columns still pass.
- [ ] **Step 2:** Run `./mvnw test -Dtest='HikeApiTest,MeApiTest'` and expect FAIL.
- [ ] **Step 3:** Implement. Also, in `HikeService.validate`, drop `routeId` and `notesVisibility` from the required list, and check `routes.existsById` only when `routeId` isn't null. Deleting a hike also clears `title` and `description`.
- [ ] **Step 4:** Run the tests and expect PASS. Run `./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true`, then `cd app && npm run gen:api`, then `./mvnw verify` and expect PASS.
- [ ] **Step 5:** Commit: `Hikes without a route, with a title, a description, a track and hidden ends; new hikes default to friends`.

### Task 4: Deleting files, and the sweep

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/account/AccountDeletionService.java`
- Create: `server/src/main/java/za/kaapspoor/server/media/MediaSweep.java`; enable scheduling in `KaapSpoorServerApplication.java`
- Test: `server/src/test/java/za/kaapspoor/server/media/MediaSweepTest.java`, `server/src/test/java/za/kaapspoor/server/account/AccountDeletionApiTest.java`

**Interfaces:**
- `MediaSweep.sweep(): int` (the number of objects deleted). It's `@Scheduled(initialDelay = 10 min, fixedDelay = 24 h)`. It deletes each object under `tracks/` whose key is not `tracks/<user_id>/<id>.json.gz` of a track row with `deleted_at is null` **and** whose `lastModified` is more than 24 hours old. Unparseable keys older than 24 hours are deleted too.

- [ ] **Step 1: Write failing tests:**
  - `sweepKeepsLiveAndFreshObjects`: a live track's object stays; an orphan two hours old stays.
  - `sweepRemovesOldOrphansAndTombstones`: an orphan 25 hours old goes; an old object of a tombstoned track goes; the count is 2.
  - `accountDeletionRemovesTracksAndTheirFiles`: after `POST /me/deletion` there are no track rows for the user and their objects have gone. With `InMemoryMediaStore.failing = true`, deletion still succeeds (the rows go), and a later `sweep()` with `failing = false` removes the objects.
  - Tracks go even when `removeContributions` is false: they're private.
- [ ] **Step 2:** Run the tests and expect FAIL.
- [ ] **Step 3:** Implement. Account deletion: `delete from track where user_id = ?` inside the transaction, then after commit delete each `tracks/<user>/<id>.json.gz` key it collected, best effort. Also null `hike.track_id` for that user's kept, reviewed hikes.
- [ ] **Step 4:** Run the tests and expect PASS. Run `./mvnw verify` and expect PASS.
- [ ] **Step 5:** Commit: `Deleted tracks and accounts take their files with them; a daily sweep catches the rest`.

### Task 5: The phone's journal learns the new hike fields

**Files:**
- Modify: `app/src/lib/data/types.ts` (`Hike`), `app/src/lib/journal/db.ts` (version bump with upgrade), `app/src/lib/journal/store.ts`, `app/src/lib/journal/convert.ts` (unchanged defaults: old hikes stay PRIVATE), `app/src/lib/sync/sync.ts` (`toWrite`, `fromServer`), `app/src/lib/journal/io.ts` (accepts and writes the new fields; export version 3)
- Modify: `app/src/lib/components/HikeLog.svelte` (remove the notes-visibility picker; the notes label says "Private notes")
- Modify: every `Hike.routeId` reader to handle `null`: `journal/store.ts` (`doneRouteIds` skips nulls), `routes/account/+page.svelte`, `routes/settings/+page.svelte`, `components/MapView.svelte`, `components/ActiveHikeBanner.svelte` (shows `title` when there's no route). Find the rest with `npm run check`.
- Modify: `app/src/routes/settings/+page.svelte` (a "Share new hikes with" select, signed in only) and `app/src/lib/account/session.ts` (holds `defaultHikeVisibility` from `/me`, and sets it by PATCH)
- Test: `journal/db.test.ts`, `journal/store.test.ts`, `sync/sync.test.ts`, `journal/io.test.ts`, `account/session.test.ts`

**Interfaces:**
- `Hike` gains `routeId: string | null; title: string; description: string; hideEnds: boolean; trackId: string | null`.
- `logHike(input)` gains `routeId: string | null`, `title?`, `description?`, `hideEnds?`, `trackId?`. Its visibility default is `get(defaultHikeVisibility)`.
- `session.ts` exports `defaultHikeVisibility: Readable<Visibility>` (it's `'FRIENDS'` when signed out or not yet known) and `setDefaultHikeVisibility(v: Visibility): Promise<void>`.

- [ ] **Step 1: Write failing tests:**
  - `db upgrade keeps old hikes' visibility and route and adds title '', description '', hideEnds false, trackId null`.
  - `logHike defaults to FRIENDS, or to the account's default once known`.
  - `startHike also uses the default`, so a planned hike is still never shown, because the server only shows finished hikes (plan 5).
  - `sync round-trips a hike with no route and a trackId`.
  - `notesVisibility is always sent as PRIVATE`.
  - `export version 3 includes the new fields; import of version 2 still works`.
  - `doneRouteIds ignores hikes with no route`.
- [ ] **Step 2:** Run `cd app && npx vitest run src/lib/journal src/lib/sync src/lib/account` and expect FAIL.
- [ ] **Step 3:** Implement. Then run `npm run check` and fix every type error it reports at a `routeId` use.
- [ ] **Step 4:** Run the tests and expect PASS. Run `npm test` and `npm run check` and expect PASS.
- [ ] **Step 5:** Commit: `The journal keeps hikes without a route; new hikes share with friends by default`.

### Task 6: Tracks sync from the phone

**Files:**
- Create: `app/src/lib/tracks/simplify.ts`, `app/src/lib/tracks/file.ts`, `app/src/lib/tracks/sync.ts` (+ tests beside each)
- Modify: `app/src/lib/tracks/store.ts` (sync fields, DB version 2, owner filtering), `app/src/lib/sync/sync.ts` (calls the track push before the hike push, and the pull after), `app/src/routes/account/+page.svelte` (sync status counts tracks)

**Interfaces:**
- `SavedTrack` gains `updatedAt: string; deleted: boolean; owner: string | null; pending: boolean; uploaded: boolean; needsFile?: boolean; syncError?: string; nextTryAt?: number; movingS: number | null`. DB upgrade v1→v2: existing tracks get `updatedAt = new Date(addedAt).toISOString()`, `deleted false`, `owner null`, `pending true` and `uploaded false`.
- `deleteTrack(id)` becomes a tombstone (`deleted: true, pending: true`, segments cleared) until the server confirms, after which the record is removed. Unsynced tracks (owner null, never uploaded) are deleted outright.
- `savedTracks` shows only tracks with `!deleted && (owner === null || owner === viewer)`.
- `simplify(segments: TrackPt[][], toleranceM = 5, maxPoints = 2000): [number, number][][]`: Douglas–Peucker per segment in metres (equirectangular around the track's mean latitude). It drops segments that end up under 2 points, and doubles the tolerance until the total is at most `maxPoints`.
- `encodeTrackFile(t: SavedTrack): Promise<Blob>` gzips (`CompressionStream('gzip')`) `{v: 1, name, source, segments, marks}`. `decodeTrackFile(b: Blob): Promise<Pick<ParsedTrack, 'segments' | 'marks'>>` reverses it and throws on `v !== 1`.
- `tracks/sync.ts`: `pushTracks(client, me): Promise<void>` and `pullTracks(client, me): Promise<void>`, with cursor key `trackCursor:<me>`.
  - Push, for each pending track of `me` or unowned, whose `nextTryAt` is past: if it isn't uploaded and isn't deleted, `POST /upload`, `fetch(url, {method: 'PUT', headers, body})`, and set `uploaded: true`. Then `PUT` the record. A 409 "Upload the track file first." sets `uploaded: false` and retries.
  - Backoff on a failed upload: `nextTryAt = now + min(30 s × 2^attempts, 1 h)`.
  - A rejected fetch throws the engine's `Offline`.
- Pull: apply as hikes do (LWW against pending local edits). A track with no local segments is stored with `needsFile: true`. After the pull, each `needsFile` track is fetched (`GET /file`, download, decode) and saved; a failure leaves it for the next run.

- [ ] **Step 1: Write failing tests:**
  - `simplify keeps a straight line as two points, keeps a 10 m kink, and fits 50,000 points under 2,000`.
  - `file round-trips segments and marks; rejects v 2`.
  - `push uploads the file before the record, then marks it synced`, using a fake client and a fake `fetch`.
  - `a track whose upload failed retries after its backoff, not before`.
  - `409 file-missing sets uploaded false and the next run uploads again`.
  - `first sign-in uploads tracks from before the update once; a second sign-in sends nothing`.
  - `another account's tracks are hidden and not pushed while I'm signed in`.
  - `pull on a new phone stores the record, then downloads the file`.
  - `a pulled tombstone removes the local track`.
  - `a hike pointing at a track still uploading syncs without error`, together with Task 3's server behaviour, using a fake client answering 200.
- [ ] **Step 2:** Run `npx vitest run src/lib/tracks src/lib/sync` and expect FAIL.
- [ ] **Step 3:** Implement. In `runOnce` the order becomes `pushTracks` → `push` (hikes) → `flushOutbox` → `pull` (hikes) → `pullTracks`.
- [ ] **Step 4:** Run the tests and expect PASS. Run `npm test` and `npm run check` and expect PASS.
- [ ] **Step 5:** Commit: `My tracks back up to the account and come back on a new phone`.

### Task 7: Save a recording as a hike, and edit it in My tracks

**Files:**
- Create: `app/src/lib/tracks/hide-ends.ts` (+ test)
- Modify: `app/src/lib/components/TrackButton.svelte` (the save form), `app/src/lib/tracks/save-recording.ts`, `app/src/lib/components/MapView.svelte` (passes the followed route id and the known points)
- Modify: `app/src/routes/tracks/+page.svelte` (a hike line on each track, "Add as a hike", and the editor)
- Test: `tracks/hide-ends.test.ts`, `tracks/save-recording.test.ts`, `components/TrackButton.test.ts`

**Interfaces:**
- `hideEndsDefault(segments: TrackPt[][], known: [number, number][], radiusM = 300): boolean` is true when the first point or the last point is more than `radiusM` from every known point. `known` is every route's `coords` from the routes index plus the landmarks of the regions already loaded.
- `saveRecording(input: { name: string; asHike: boolean; routeId: string | null; visibility: Visibility; hideEnds: boolean }): Promise<{ trackId: string; hikeId: string | null }>`. When `asHike` is set, the hike gets `title = name`, `trackId`, `date` = the recording's first day (SA time), and `startedAt`/`finishedAt` from the points.
- Save form fields, in order: name; "Save as a hike" (checked); then, when that's checked, "Share with" (Just me / Friends / Everyone, defaulting to `defaultHikeVisibility`) and "Hide where it starts and ends" (checked by `hideEndsDefault`). The route is the one being followed, if any; there's no route picker in this plan.
- My tracks row: a track used by a hike shows `Hike · <Just me|Friends|Everyone>` and an "Edit hike" button opening title, description (up to 5,000), share-with and hide-ends. A track with no hike shows "Add as a hike", which opens the same editor pre-filled. Deleting a track used by a hike asks "This also removes the line from your hike. Delete the track?", and the hike keeps everything else (`trackId` → null).

- [ ] **Step 1: Write failing tests:**
  - `hideEndsDefault false when both ends are within 300 m of a route point, true when one end is 400 m from everything`.
  - `saveRecording asHike makes a track and a FRIENDS hike pointing at it; without asHike only the track`.
  - `TrackButton shows share-with and hide-ends only while "Save as a hike" is checked`.
- [ ] **Step 2:** Run `npx vitest run src/lib/tracks src/lib/components/TrackButton.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement. Use the page vocabulary and the Fynbos palette classes already on the My tracks page (`ks-group`, `ks-row`, `ks-control`).
- [ ] **Step 4:** Run the tests and expect PASS. Run `npm test` and `npm run check` and expect PASS. Then do a Playwright check against a local stack (see the memory note "live browser checks"): record via the web source, save as a hike, edit it in My tracks.
- [ ] **Step 5:** Commit: `Save a recording as a hike, and edit or add hikes from My tracks`.

### Task 8: Export and privacy wording

**Files:**
- Modify: `app/src/lib/journal/io.ts` and `app/src/routes/settings/+page.svelte` (the export includes tracks)
- Modify: `app/src/routes/privacy/+page.svelte`
- Test: `journal/io.test.ts`

**Interfaces:**
- The version 3 export file gains `tracks: { id, name, source, addedAt, gpx }[]` (from `trackGpx`), for the viewer's and unowned tracks only. A `needsFile` track that isn't on the phone is downloaded first. If it can't be, the export says how many tracks were left out. Import ignores `tracks`, because the account restores them.
- Privacy page: add this paragraph under what is stored, exactly:
  > **Your tracks.** When you're signed in, the tracks in My tracks and the tracks of your hikes are kept with your account, so a new phone gets them back. Only you can see a track in My tracks. A hike's line is shown to the people you share that hike with, without its first and last 200 metres if you choose. The files are stored with Cloudflare in the EU and deleted when you delete them or your account.

  Before writing "in the EU", check the bucket's location hint and jurisdiction set in Task 9. If it isn't EU, write the real location.

- [ ] **Step 1:** Write failing tests: `export includes my tracks as GPX, not another account's`, and `export of a track not on the phone downloads it or counts it as left out`.
- [ ] **Step 2:** Run `npx vitest run src/lib/journal/io.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement both changes.
- [ ] **Step 4:** Run `npm test` and `npm run check` and expect PASS.
- [ ] **Step 5:** Commit: `Exports include your tracks; the privacy policy says where they're kept`.

### Task 9: The bucket, its keys, and the first real upload (needs the owner)

**Files:**
- Create: `tools/media/cors.json`, `tools/media/README.md` (setup and rotation steps)
- Modify: `server/README.md` (the media secrets)

**What gets set up:**
- Bucket `spoorsny-media` in the `studenttrove` account with location hint `weur`, created with `cf` (profile `studenttrove`), and no public access or custom domain.
- CORS: allow `PUT`, `GET` and `HEAD` from `https://spoorsny.app`, `https://www.spoorsny.app`, `https://localhost`, `capacitor://localhost` and `http://localhost:5173`, with header `Content-Type` and max age 3600.
- An R2 API token scoped to `spoorsny-media` only, with object read and write. Its access key id and secret go in `C:\Users\keega\.kaapspoor\media.env` and in the Fly secrets `KAAPSPOOR_MEDIA_ENDPOINT`, `KAAPSPOOR_MEDIA_ACCESS_KEY_ID` and `KAAPSPOOR_MEDIA_SECRET_ACCESS_KEY`.

- [ ] **Step 1:** Ask the owner: "May I create the private bucket spoorsny-media in your studenttrove Cloudflare account, and add its keys as Fly secrets on spoorsny-api?" Wait for a yes.
- [ ] **Step 2:** Create the bucket and set the CORS from `tools/media/cors.json`. Check with `cf` that the bucket exists and the CORS reads back the same.
- [ ] **Step 3:** Make the token. If `cf` can't make a bucket-scoped R2 token, ask the owner to make one in the dashboard (R2 → Manage API tokens → Object Read & Write, this bucket only) and paste it into `media.env`. Set the Fly secrets.
- [ ] **Step 4:** Run the local server against the real bucket and do one manual round trip: upload, record, file URL download, delete, `head` gone. Record the result in `tools/media/README.md`.
- [ ] **Step 5:** Commit the tools and README. Ask the owner before merging and pushing `main`, which deploys the server and the site. After the push, install the release build on the owner's phone, sign in, and check that their existing My tracks upload and show the synced state.
