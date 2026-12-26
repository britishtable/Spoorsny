# Friends' hikes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hiker sees the hikes their friends have finished and shared: a list, newest first, and each hike opened with its line on the map, its figures, description, review and photos. The line and the photo pins leave out the ends where the owner hides them. A hike or a photo can be reported.

**Architecture:** Nothing new is stored except a "hidden" mark on a photo. Two read-only endpoints give other people a hike: a paged list of friends' hikes, and one hike in full. Both go through one new class, `HikeAccess`, which wraps `Relations.canSee` with the hidden and deleted checks, and one SQL expression, `HiddenEnds`, which cuts the hidden ends off the stored line in PostGIS. Photos, built owner-only in plan 3, are switched on for people who may see the hike. Other people's hikes need signal and are not kept on the device. The Friends page gets two tabs, Hikes and People.

**Work happens on branch `friends-hikes` in its own worktree** (`superpowers:using-git-worktrees`), cut from `main` after `security-fixes` and `photos` have merged. Index and gap list: `2026-12-24-accounts-friends-photos-remaining-index.md`.

**Overlap with plan 4 (`been-here`, built at the same time):** `server/openapi.json` and `app/src/lib/api/schema.d.ts` (regenerate after rebasing, never hand-merge); `photo/PhotoAccess.java` and `photo/PhotoService.java`; the privacy page; `PhotoViewer.svelte`. `hike/HiddenEnds.java` is needed by both: whichever plan gets there first creates it, with the constant and the `insideSql` method plan 4's Task 5 gives, plus the `trimmedSql` method of Task 1 here.

**Builder's calls, for the owner to check:**
- **Friends see the day of a hike and how long it took, not the clock times** it started and finished. A list of exact times says when someone is usually away from home.
- **The figures are the whole hike's** (distance, climb, time), even when the ends of the line are hidden.
- **Friends are not sent the hike's stored summary** (`hike.summary`, the phone's own picture of the hike). They get the server's own cut of the line and the track's figures, so nothing the phone built for its owner reaches anyone else unchecked.
- **Other people's hikes are never kept on the device.** With no signal the Hikes tab says so. Your own hikes work offline as now.
- **A hike you reported disappears from your list** and no longer opens for you, as a reported review already does.
- **Only signed-in, verified members** can open anyone else's hike, an Everyone hike included. The website shows none to signed-out visitors.
- **Three small things from the friends review are fixed here**, because a friendship now shows hikes: a kept invite link is forgotten on sign-out, a person can send at most 40 friend requests a day, and name search treats a hyphen as a space.

## Decided by the owner (2026-12-24)

The owner agreed with each of these on 2026-12-24 ("agree with all the recommendations"). The tasks carry them out.

1. **Hidden ends are 300 m in a straight line, on the server as on the phone.** The server removes everything within 300 m of the track's first and last point, the rule the phone's hike summary and share picture already use (`HIDDEN_END_M` in `app/src/lib/tracks/hide-ends.ts`). This replaces the design's "about 200 m", and **the privacy policy's "200 metres" wording changes to "about 300 metres"** in Task 11. (Tasks 1, 3, 11)
   **Changed the same day, before release:** a plain 300 m circle gives its centre away. The server now cuts at a wider area for each place, off centre and kept, that always holds the 300 m; the figures others get are for the part shown; `insideSql` became `outsideSql`. See [hidden zones](../specs/2026-12-24-hidden-zones-design.md). Where the tasks below say `RADIUS_M`, `insideSql` or "the whole hike's figures", that document has the rule as built.
2. **The Friends page has two tabs, "Hikes" and "People".** Hikes opens first once you have a friend; People opens first until then, and whenever a request is waiting. (Task 9)
3. **A photo taken inside a hidden end is shown to friends without its pin**, as designed. It is not held back. (Task 3)
4. **The list is 20 hikes a page, latest day first, friends only.** (Changed 2026-12-24 from newest finished first: that order, and the page code, gave away the finish time.) A stranger's Everyone hike is reached from their profile (plan 5c), never from this list. (Task 6)

## Open, for the owner

None. The owner agreed with every recommendation on 2026-12-24; they are recorded above as decisions.

**Tech Stack:** Spring Boot 3 + Flyway + PostGIS (`ST_Difference`, `ST_Buffer` on `geography`), JdbcTemplate, the existing `MediaStore`; SvelteKit + openapi-fetch; MapLibre through `LocatorMap`; Vitest; Playwright; Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-21-accounts-friends-photos-design.md` (the first half of plan 5 in its Build order; sections "Seeing friends' hikes, reacting, commenting", "Tracks" for the hidden ends, "Photos" for viewing, "Report and block").

## Global Constraints

- Who may see a hike, everywhere: its owner; otherwise `Relations.canSee(viewer, owner, visibility, finished)`, and only while the hike is not deleted and neither the hike nor its owner is hidden. An unfinished hike is its owner's only. (Changed 2026-12-26: a hike logged by hand, with neither time, is no longer counted as unfinished. It is shown as its owner chooses, from its day on, once they have chosen knowing that: `hike.share_confirmed`, V30, and `HikeAccess.shownSql`.) Not allowed is **404**, never 403, with the same words as an unknown id.
- **The line.** The owner always gets the whole line. Anyone else gets it with everything in the hidden zones of its two ends removed when `hike.hide_ends` is true (at least 300 m around each, `HiddenEnds.PROMISED_M`), and nothing at all when the track has no zones. A hike's line is read only through a join that requires **`track.user_id = hike.user_id`** and a live track: `hike.track_id` has no foreign key, and a hike may arrive before its track.
- A hike with no track, or whose line is cut to nothing, sends `line: null`. The app then draws the route's own line when the hike follows a route, and no line otherwise.
- The full track file (`tracks/<user>/<id>.json.gz`) is signed for its owner only. Nothing in this plan changes that.
- **Notes are never sent** to anyone but the owner: not `notes`, not route notes, not `summary`. A test asserts the response body contains none of them.
- A photo pin is sent to others only when it is outside the hidden ends. The photo itself is still sent.
- Lists show thumbnails (the signed 400 px file). A full photo is fetched only when one is opened.
- Signed GET links last one hour (`PhotoService.DOWNLOAD_TTL`). The server never carries photo bytes.
- A decline, a removal and a block stay silent: when a friendship ends, the other person's hikes simply stop appearing.
- UI colours come only from the fynbos palette tokens in `app/src/app.css` and the page classes. No new colours.
- Never add a `Co-Authored-By` trailer to commits. Pushing `main` deploys the site and the server and runs V24 on the live database: ask the owner first.
- Server tests: `./mvnw test -Dtest=<Class>` from `server/` (Docker Desktop running, `JAVA_HOME` at JDK 21). App tests: `npm test -- <path>` and `npm run check` from `app/`. Playwright only with `--workers=2`.

## Review Focus

1. **A walk from the front door.** With "hide the ends" on, no point of the line a friend gets is within 300 m of the first or last recorded point, including where the path passes the house again mid-walk and where two far-apart points have a straight piece between them that cuts through the circle. Tests in Task 1.
2. **A hike that names a track that isn't its owner's, or isn't there yet.** No line, no error, nothing about the other track. Test in Task 1 (`aTrackOfAnotherUserGivesNoLine`).
3. **The moment a friendship ends, or a hike goes to Just me.** The next request for the list, the hike, or any of its photos' links answers as if it never existed. Links already handed out stop within the hour. Tests in Tasks 2 and 3.
4. **A photo at the front door.** Shown without a pin to friends, with its pin to its owner. Test in Task 3.
5. **Two friends, one of whom the reader has blocked, and a hike finished at the same second as another.** The page boundary neither repeats nor skips a hike. Tests in Task 6.

---

### Task 1: Who may see a hike, and the line they get

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/hike/HikeAccess.java`, `server/src/main/java/za/kaapspoor/server/hike/SharedLines.java`
- Create or extend (plan 4 may have made it): `server/src/main/java/za/kaapspoor/server/hike/HiddenEnds.java`
- Test: `server/src/test/java/za/kaapspoor/server/hike/HikeAccessTest.java`, `server/src/test/java/za/kaapspoor/server/hike/SharedLinesTest.java`

**Interfaces:**
- `HiddenEnds`:
  ```java
  public final class HiddenEnds {
      /** Metres, in a straight line, hidden around a track's first and last point. The phone's HIDDEN_END_M. */
      public static final int RADIUS_M = 300;
      /** SQL: true when the geography point is within RADIUS_M of the first or last point of the track line. */
      public static String insideSql(String pointExpr, String lineExpr);
      /** SQL: the line, as a MultiLineString geometry, without what lies inside either circle; null when nothing is left. */
      public static String trimmedSql(String lineExpr);
  }
  ```
  `trimmedSql` is `ST_Difference` of the line's geometry with the union of two `ST_Buffer(<end>::geography, 300)::geometry` circles, then `ST_Multi(ST_CollectionExtract(…, 2))`, and `nullif` on `ST_IsEmpty`. The ends are `ST_StartPoint(ST_GeometryN(g, 1))` and `ST_EndPoint(ST_GeometryN(g, ST_NumGeometries(g)))`.
- `HikeAccess` (`@Component`):
  ```java
  public boolean canView(UUID viewer, UUID hikeId);
  /** SQL for lists, with named parameter :me: true when the row's hike h (and its owner u) may be seen by :me. Friends and Everyone hikes of a friend, or Everyone hikes of anyone. */
  public static String visibleSql();
  ```
- `SharedLines.lineFor(UUID viewer, UUID hikeId): double[][][]`, or null. One query: joins `track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null`; picks `t.line` for the owner or when `hide_ends` is false, else `trimmedSql`; reads it back with `TrackLines.fromGeography`. It does **not** check access: callers ask `HikeAccess` first.

- [ ] **Step 1: Write failing tests.**
  - `HikeAccessTest` (users, hikes, friendships and blocks by jdbc): `ownerSeesOwnAlways`; `friendSeesFriendsAndEveryone`; `strangerSeesEveryoneOnly`; `nobodySeesJustMe`; `unfinishedIsOwnerOnly`; `deletedIsNeverSeen`; `hiddenHikeIsOwnerOnly`; `hiddenOwnerIsNeverSeen`; `blockEitherWayHidesIt` (two tests); `signedOutViewerSeesNothing` (a null viewer → false: this plan shows nothing signed out); `visibleSqlAgreesWithCanView` (the same twelve cases through a list query).
  - `SharedLinesTest` (a track whose line runs 2 km north from a known point):
    - `ownerGetsTheWholeLine`.
    - `friendGetsNoPointWithin300mOfEitherEnd`: every returned vertex is more than 299 m from the first and last recorded points, and the line is shorter by about 600 m.
    - `aStraightPieceThroughTheCircleIsCut`: a line whose only vertices near the start are 400 m either side of it, passing 50 m from it → the returned line has a gap there (two runs).
    - `aLoopFromHomeIsCutAtBothPasses`: start and end at the same point, and the path passes it again halfway → three hidden stretches, all gone.
    - `aWalkThatNeverLeavesTheCircleGivesNull`.
    - `hideEndsOffGivesTheWholeLine`.
    - `aTrackOfAnotherUserGivesNoLine`: the hike row's `track_id` is set by jdbc to another user's track → null.
    - `aTrackNotHereYetGivesNoLine`; `aDeletedTrackGivesNoLine`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=HikeAccessTest,SharedLinesTest` and expect a compile FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests and expect PASS.
- [ ] **Step 5:** Commit: `The one check for who may see a hike, and its line without the hidden ends`.

### Task 2: One hike, for someone it is shared with

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/hike/SharedHikeDtos.java`, `SharedHikeService.java`, `SharedHikeController.java`, `SharedHikeOpenApi.java`
- Test: `server/src/test/java/za/kaapspoor/server/hike/SharedHikeApiTest.java`

**Interfaces:**
- Consumes: `HikeAccess`, `SharedLines`, `PeopleSearchService.person(me, other)`.
- Produces:
  ```java
  public record SharedPhoto(UUID id, String description, Instant takenAt, double[] pin, int width, int height, String thumbUrl) {}
  public record SharedHike(UUID id, Person person, String title, String routeId, LocalDate date,
          Double distanceM, Integer ascentM, Integer durationS, String description, HikeDtos.Review review,
          double[][][] line, double[] bbox, List<SharedPhoto> photos, boolean mine) {}
  ```
  `GET /api/v1/hikes/{id}/shared` → `SharedHike`; 404 `"We couldn't find that hike."` when `HikeAccess.canView` says no.
- `date` is `hiked_on`, or the South African day of `finished_at` when that is null. `distanceM` and `ascentM` are the track's (null with no owned track). `durationS` is the track's `moving_s`, or `finished_at − started_at` when there is no track and both are set. `bbox` is the box of the line that is sent, null with no line. `photos` is empty until Task 3.
- The same verified-account gate as `GET /api/v1/friends` (`Verification`): an unverified caller gets what that endpoint gives them.

- [ ] **Step 1: Write failing tests:**
  - `aFriendGetsTheHikeWithItsFigures`; `theOwnerGetsMineTrue`.
  - `aStrangerGetsAnEveryoneHikeAndNotAFriendsOne`.
  - `notAllowedAndUnknownAreTheSame404` (the two bodies are equal).
  - `theBodyNeverCarriesNotesOrTheSummary`: a hike with notes `"SECRET-NOTE"`, a summary holding `"SECRET-SUMMARY"`, and a route note → the response text contains neither string, nor the words `notes` or `summary` as keys.
  - `noClockTimesAreSent`: the body has no `startedAt` or `finishedAt`.
  - `aHikeWithNoTrackHasNoLineAndKeepsItsRoute`.
  - `theLineIsTheTrimmedOne` (one assertion that Task 1 is wired: fewer points than the owner gets).
  - `endingTheFriendshipMakesIt404`; `makingItJustMeMakesIt404`; `blockEitherWayMakesIt404`.
  - `signedOutIs401`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=SharedHikeApiTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `A shared hike, as the people it is shared with see it`.

### Task 3: Photos are shown to people who may see the hike, without pins in the hidden ends

**Files:**
- Create: `server/src/main/resources/db/migration/V24__photo_hidden.sql`
- Modify: `server/src/main/java/za/kaapspoor/server/photo/PhotoAccess.java`, `PhotoService.java`, `server/src/main/java/za/kaapspoor/server/hike/SharedHikeService.java`, `server/src/main/resources/application.yml` (`kaapspoor.photos.shared: true`; the setting stays, as the switch to turn sharing off again)
- Test: `server/src/test/java/za/kaapspoor/server/photo/PhotoAccessApiTest.java`, `server/src/test/java/za/kaapspoor/server/hike/SharedHikeApiTest.java`

**Interfaces:**
- Migration V24:
  ```sql
  alter table photo add column hidden_at timestamptz;
  create index hike_user_finished_idx on hike (user_id, finished_at desc)
      where finished_at is not null and deleted_at is null;
  ```
- `PhotoAccess.canView`: for anyone but the owner it now also needs `p.hidden_at is null`, and it defers to `HikeAccess.canView` for the hike (one rule, not a copy of it).
- `SharedHike.photos`: the hike's live, unhidden photos, by `taken_at` (unknown last) then id, each with a signed link to its thumbnail. `pin` is null for anyone but the owner when `hide_ends` is true and `HiddenEnds.insideSql(p.pin, t.line)`, and whenever the hike has no owned track. (`photo.pin_along_m` was stored for trimming by distance along the line; with the straight-line rule the pin's own position is tested, and the column is left as it is.)
- The full file is still fetched one at a time through `GET /api/v1/photos/{id}/file?size=full`.

- [ ] **Step 1: Write failing tests:**
  - `PhotoAccessApiTest`: the class no longer sets `kaapspoor.photos.shared=true` (it is the default now) and still passes; add `anAdminHiddenPhotoIsOwnerOnly`; add `withSharingSwitchedOffOnlyTheOwner` in a second class with the property false.
  - `SharedHikeApiTest`: `aFriendGetsThePhotosWithThumbnailLinks` (each `thumbUrl` ends `/photos/<owner>/<id>/thumb`); `aPhotoInsideAHiddenEndHasNoPinForAFriend` (pinned 100 m from the first point) and `…KeepsItsPinForItsOwner`; `aPhotoMidHikeKeepsItsPin`; `withHideEndsOffEveryPinIsSent`; `aHiddenPhotoIsLeftOutForOthers`; `aDeletedPhotoIsLeftOut`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=PhotoAccessApiTest,SharedHikeApiTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests and expect PASS.
- [ ] **Step 5:** Commit: `Photos are shown to the people who may see their hike, unpinned where the ends are hidden`.

### Task 4: An uploaded photo must be a JPEG

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/media/MediaStore.java`, `R2MediaStore.java`, `server/src/test/java/za/kaapspoor/server/media/InMemoryMediaStoreConfig.java`, `server/src/main/java/za/kaapspoor/server/photo/PhotoService.java`
- Test: `server/src/test/java/za/kaapspoor/server/photo/PhotoApiTest.java`, `server/src/test/java/za/kaapspoor/server/media/R2MediaStoreTest.java`

**Interfaces:**
- `MediaStore.firstBytes(String key, int n): byte[]` — a ranged GET of the first `n` bytes; empty when the object is absent.
- `PhotoService.upsert`, when it first accepts a photo's files: both must start `FF D8 FF`. Otherwise 400 `"That file isn't a photo."`, and both objects are deleted. (Other people now load these files as images; the photos review left this "until plan 5".)

- [ ] **Step 1: Write failing tests:** `PhotoApiTest.aFileThatIsNotAJpegIsRefusedAndRemoved` (the in-memory store is planted with `<html>` bytes for the thumbnail); the existing fixtures plant real JPEG heads; `R2MediaStoreTest.firstBytesAsksForARange` (the request carries `Range: bytes=0-2`).
- [ ] **Step 2:** Run `./mvnw test -Dtest=PhotoApiTest,R2MediaStoreTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the photo and media test classes and expect PASS.
- [ ] **Step 5:** Commit: `A photo's files must be JPEGs before anyone else is shown them`.

### Task 5: Friends' loose ends: the kept invite link, a daily limit on requests, hyphens in names

**Files:**
- Modify: `app/src/lib/account/session.ts` (+ `session.test.ts`)
- Modify: `server/src/main/java/za/kaapspoor/server/web/RateLimits.java`, `server/src/main/java/za/kaapspoor/server/friends/FriendController.java`, `PeopleSearchService.java`
- Test: `server/src/test/java/za/kaapspoor/server/web/RateLimitApiTest.java`, `server/src/test/java/za/kaapspoor/server/friends/PeopleSearchApiTest.java`

**Interfaces:**
- `signOut()` calls `forgetKeptInvite(<the user's id>)` before it drops the session. Today only `deleteAccount` does, so on a shared browser the link stays in `localStorage` (`spoorsny.myInvite:<id>`) for up to 7 days, and whoever opens it becomes a friend.
- `RateLimits.Limit.FRIEND_REQUEST_ACCOUNT(40, Duration.ofHours(24))`, counted in `POST /api/v1/friends/requests` → 429 `"You've sent a lot of friend requests today. Try again tomorrow."` The cap of 20 waiting stays as it is. (Cancel-and-resend got round that cap.)
- Search: a hyphen counts as a space, in the name and in what was typed. Both sides go through `regexp_replace(…, '[-‐‑‒–]+', ' ', 'g')` after `lower(unaccent(…))`, and the three-character minimum is counted after it.

- [ ] **Step 1: Write failing tests:**
  - `session.test.ts`: `signOutForgetsTheKeptInvite`, and it does so with no signal too.
  - `RateLimitApiTest.fortyFirstFriendRequestInADayIs429` (the limits are switched on in that class), and it clears when the test clock moves on a day.
  - `PeopleSearchApiTest.hyphenatedNamesAreFoundByEitherPart`: "Jean-Pierre Marais" by `jean`, `pierre`, `jean-pierre`, `jean pierre`; "Anne‑Marie" (a non-breaking hyphen) by `marie`; `--a` is still 400 "Type at least 3 characters."
- [ ] **Step 2:** Run `npm test -- src/lib/account` in `app/`, and `./mvnw test -Dtest=RateLimitApiTest,PeopleSearchApiTest` in `server/`; expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and expect PASS.
- [ ] **Step 5:** Commit: `A kept invite link goes at sign-out, friend requests have a daily limit, and hyphenated names are found`.

### Task 6: The list of friends' hikes

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/hike/SharedHikeDtos.java`, `SharedHikeService.java`, `SharedHikeController.java`, `SharedHikeOpenApi.java`
- Test: `server/src/test/java/za/kaapspoor/server/hike/FriendsHikesApiTest.java`

**Interfaces:**
- Produces:
  ```java
  public record FriendHike(UUID id, Person person, String title, String routeId, LocalDate date,
          Double distanceM, Integer ascentM, Integer durationS, int photoCount, List<SharedPhoto> firstPhotos) {}
  public record FriendHikePage(List<FriendHike> hikes, String next) {}   // next is null on the last page
  ```
  `GET /api/v1/friends/hikes?before=&limit=` → `FriendHikePage`. `limit` defaults to 20 and is at most 50. `before` is the `next` of the page before: base64url of the day shown and the hike id. (First built with `finished_at`, which it gave away.) A `before` that can't be read → 400 `"That page link isn't valid."`
- The rows: finished, live hikes with visibility Friends or Everyone, **of the caller's friends only**, whose hike and owner are not hidden, with no block either way, and which the caller has not reported. Order `finished_at desc, id desc`, paged by keyset on that pair.
- `firstPhotos` holds at most three, in the order of Task 3, with pins left out altogether (`pin: null`): a list needs none.
- No line in the list.

- [ ] **Step 1: Write failing tests:**
  - `listsFriendsFinishedSharedHikesNewestFirst`; `leavesOutJustMeAndUnfinishedAndDeleted`.
  - `aStrangersEveryoneHikeIsNotListed`.
  - `ownHikesAreNotListed`.
  - `aBlockedFriendshipIsGoneFromTheList` (the block removes the friendship; assert the list too).
  - `aHiddenHikeOrPersonIsLeftOut`; `aHikeIReportedIsLeftOut` (through Task 7's endpoint once it exists; until then by a jdbc row in `content_report`).
  - `pagesOfTwentyNeitherRepeatNorSkip`: 45 hikes, three of the same day across a page boundary → the three pages hold 45 distinct ids.
  - `aHikeFinishedWhileIPageDoesNotShiftTheNextPage`.
  - `limitIsCappedAtFifty`; `aBadBeforeIs400`.
  - `firstPhotosAreAtMostThreeAndUnpinned`, with `photoCount` the full number.
  - `thirtyFriendsWithFiftyHikesEachAnswersInOneSecond` (the index of Task 3; a plain timing guard).
- [ ] **Step 2:** Run `./mvnw test -Dtest=FriendsHikesApiTest` and expect FAIL.
- [ ] **Step 3:** Implement with `NamedParameterJdbcTemplate`, joining `friendship` with `least`/`greatest` in SQL as the friends package does. One query for the page, one for the photos of that page's hikes.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `The list of friends' hikes, newest first, a page at a time`.

### Task 7: Report a hike or a photo, and the published API

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/moderation/ContentReportService.java`, `ModerationDtos.java`, `AdminContentReportController.java`, `server/src/main/java/za/kaapspoor/server/hike/SharedHikeService.java`
- Modify: `server/openapi.json` (snapshot), `app/src/lib/api/schema.d.ts` (generated)
- Test: `server/src/test/java/za/kaapspoor/server/moderation/ContentReportApiTest.java`

**Interfaces:**
- `POST /api/v1/content-reports` accepts:
  - `HIKE`: any hike the caller may see (`HikeAccess.canView`) and does not own, **or**, as today, a hike whose review is public on a route page. Otherwise 404.
  - `PHOTO`: a photo the caller may see (`PhotoAccess.canView`) and does not own. Otherwise 404.
  - `VISIT` and `COMMENT` still answer 400 `"That can't be reported yet."` (plans 5c and 5b).
- The reporter doesn't see the item again: a reported hike is 404 from `GET /hikes/{id}/shared` and left out of the list; a reported photo is left out of `SharedHike.photos` and `firstPhotos`.
- Admin: `hide`, `unhide` and the target lookup learn `PHOTO` (`photo.hidden_at`). `AdminReport.excerpt` for a hike is its title, then the first 200 characters of its description, then its review note; for a photo, its description. `AdminReport` gains `photoThumbUrl` (a signed link, for a photo report only; the admin may view a reported photo whatever its hike's visibility).
- Account deletion needs no change in this plan: a deleted account's kept hikes have no `finished_at`, so they are in no list. Add the test that says so.

- [ ] **Step 1: Write failing tests:**
  - `reportAFriendsHikeWithNoReviewStoresAndEmails` (subject `Spoorsny report: LOCATION (HIKE)`).
  - `reportAHikeICannotSeeIs404`; `reportMyOwnPhotoIs404`.
  - `reportAPhotoHidesItFromTheReporterOnly`.
  - `hideAPhotoTakesItFromEveryoneButItsOwnerAndResolvesItsReports`; `unhideBringsItBack`.
  - `adminGetsAThumbnailLinkForAReportedPhoto`, even after the hike went to Just me.
  - `visitsAndCommentsAreStillNotReportable`.
  - `AccountDeletionApiTest.aDeletedAccountsHikesAreInNoFriendsList`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=ContentReportApiTest,AccountDeletionApiTest` and expect FAIL.
- [ ] **Step 3:** Implement. Then `./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true`, and `npm run gen:api` in `app/`.
- [ ] **Step 4:** Run `./mvnw verify` and expect every test to PASS. Run `npm run check` in `app/` and expect no errors.
- [ ] **Step 5:** Commit: `Report a hike or a photo; an admin can hide a photo`.

### Task 8: Friends' hikes in the app's own code

**Files:**
- Create: `app/src/lib/friends/hikes.ts`, `app/src/lib/friends/hikes.test.ts`
- Modify: `app/src/lib/friends/friends.ts` (`ReportTarget.type` gains `'PHOTO'`; + test)

**Interfaces:**
- Consumes: the generated `schema.d.ts`; `api()`, `session`; `FriendsError` and the no-signal sentence from `friends.ts`.
- Produces:
  ```ts
  export interface SharedPhoto { id: string; description: string; takenAt: string | null; pin: [number, number] | null; width: number; height: number; thumbUrl: string }
  export interface FriendHike { id: string; person: Person; title: string; routeId: string | null; date: string | null;
    distanceM: number | null; ascentM: number | null; durationS: number | null; photoCount: number; firstPhotos: SharedPhoto[] }
  export interface SharedHike extends Omit<FriendHike, 'photoCount' | 'firstPhotos'> {
    description: string; review: Review | null; line: [number, number][][] | null; bbox: [number, number, number, number] | null;
    photos: SharedPhoto[]; mine: boolean }
  export const friendsHikes: Readable<{ hikes: FriendHike[]; next: string | null; loaded: boolean }>;   // cleared on sign-out
  export function loadFriendsHikes(): Promise<void>;        // the first page, replacing what is held
  export function loadMoreFriendsHikes(): Promise<void>;    // the next page, once; a second call while one runs does nothing
  export function sharedHike(id: string): Promise<SharedHike | null>;    // null on 404
  export function fullPhotoUrl(id: string): Promise<string | null>;      // GET /photos/{id}/file?size=full
  /** "Skeleton Gorge" from the app's route data when the hike follows a route and has no title of its own. */
  export function hikeName(h: { title: string; routeId: string | null }, routeTitle: (id: string) => string | null): string;
  ```
- Held in memory only: nothing of another person's is written to IndexedDB or `localStorage`.

- [ ] **Step 1: Write failing tests** (fetch stubbed as `friends.test.ts` does): `firstPageReplacesAndNextAppends`; `loadMoreTwiceAtOnceAsksOnce`; `noSignalKeepsWhatIsHeldAndThrowsTheSentence`; `signOutClearsTheList`; `sharedHike404IsNull`; `hikeName` for a title, a route, and neither ("A hike"); `nothingIsWrittenToStorage` (spies on `localStorage.setItem` and `indexedDB.open`).
- [ ] **Step 2:** Run `npm test -- src/lib/friends` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests and `npm run check`; expect PASS.
- [ ] **Step 5:** Commit: `The app can ask for friends' hikes`.

### Task 9: The Friends page: Hikes and People

**Files:**
- Create: `app/src/lib/components/FriendHikeRow.svelte`, `FriendHikeRow.test.ts`
- Modify: `app/src/routes/friends/+page.svelte` (+ `page.test.ts`)

**Interfaces:**
- The page gets two tabs (`role="tablist"`), "Hikes" and "People", kept in the address as `?tab=people`. Everything the page has today moves under People, unchanged. People's tab label carries the requests dot ("People, 2 new requests"). Which opens with no `tab` in the address: People when there are no friends or a request is waiting, else Hikes. The first-visit intro (`FriendsIntro`) still comes before either.
- Hikes tab: rows of `FriendHikeRow`, then "Show more" while `next` is set. Nothing to show: `EmptyState` with "No hikes from your friends yet. When a friend finishes a hike and shares it, you'll see it here." No friends: "Add a friend to see their hikes." with a button to the People tab. No signal: "Friends' hikes need signal." with "Try again".
- `FriendHikeRow` props: `{ hike: FriendHike }`. A link to `{base}/friends/hike?id=<id>` holding: the person's initials and name; the hike's name (`hikeName`); a line "14 July 2026 · 12.4 km · 860 m up · 4 h 10" from the figures that exist (the wording of `summaryChips` in `hike/summary-view.ts`); up to three thumbnails (`loading="lazy"`, `alt` the description or "Photo"), and "+9" when `photoCount` is more.

- [ ] **Step 1: Write failing tests:**
  - `FriendHikeRow.test.ts`: every figure present; none present (date only); a hike with a route and no title shows the route's name; "+9"; the link's address.
  - `page.test.ts`: the tabs and which one opens in each of the four cases; `?tab=people` shows today's page; the dot on the People tab; the three empty and offline wordings; "Show more" calls `loadMoreFriendsHikes` and goes when `next` is null; the existing tests still pass under the People tab.
- [ ] **Step 2:** Run `npm test -- src/routes/friends src/lib/components/FriendHikeRow.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement. Tabs follow the ARIA tab pattern (arrow keys move, the panel is labelled by its tab). Check at phone width 390 and at large text.
- [ ] **Step 4:** Run `npm test` and `npm run check`; expect PASS.
- [ ] **Step 5:** Commit: `The Friends page lists your friends' hikes`.

### Task 10: A friend's hike, opened

**Files:**
- Create: `app/src/routes/friends/hike/+page.svelte`, `+page.ts`, `app/src/routes/friends/hike/page.test.ts`
- Create: `app/src/lib/components/SharedPhotos.svelte`, `SharedPhotos.test.ts`
- Modify: `app/src/lib/components/PhotoViewer.svelte` (+ test), `app/src/lib/components/LocatorMap.svelte` (+ test), `app/src/lib/components/ReportDialog.svelte` (+ test), `app/src/lib/build-output.test.ts`

**Interfaces:**
- The page reads `?id=` in the browser, as `/hike` does (one prerendered shell), and calls `sharedHike(id)`.
  - Heading: the hike's name. Under it "Sam van Wyk · 14 July 2026".
  - The map: `LocatorMap` fitted to `bbox`, drawing `line` in the track colour. With `line` null and a `routeId`, the route's own line from `$lib/map/route-lines-data`, with the caption "The route's line. Sam didn't record a track." With neither, no map.
  - The figures as chips, the description, then "Sam's review" in the wording `RouteReviews` uses for one review.
  - "Photos": `SharedPhotos`, and each pinned photo as a dot on the map; a tap on a dot opens that photo.
  - A "…" menu: "Report this hike" (`ReportDialog`, target `HIKE`, with "Also block this person"), "Block Sam" (the confirm wording of the Friends page).
  - `mine` true: a line "This is how your friends see this hike." and a link "Open your hike" to `{base}/hike?id=`. No report or block.
  - 404, or signed out: "This hike isn't available. It may have been removed, or it isn't shared with you." No signal: "Friends' hikes need signal."
- `SharedPhotos` props: `{ photos: SharedPhoto[]; reportable: boolean }`: the three-column grid of `HikePhotos`, from `thumbUrl`.
- `PhotoViewer` gains an optional prop `remote?: { full(id: string): Promise<string | null>; report?: (id: string) => void }`. With it the viewer is read-only, takes `SharedPhoto`s, shows the thumbnail until the full link arrives, never touches the device's photo store, says "Pinned on the line" or nothing (no distance: the hidden start would be given away by it), and offers "Report photo" (target `PHOTO`). A reported photo leaves the grid at once.
- `LocatorMap` gains optional `pins?: { id: string; at: [number, number] }[]` and `onpin?: (id: string) => void`, drawn as the photo pins of `photos/layer.ts` are (white fill, track-colour ring).
- `ReportDialog` shows "Inappropriate photo" first when the target is a photo.

- [ ] **Step 1: Write failing tests:**
  - `page.test.ts`: every part present for a full hike; the route's line and its caption for a trackless hike; no map with neither; the three not-available wordings; `mine` shows the owner's line and hides report and block; reporting the hike goes back to the list without it.
  - `SharedPhotos.test.ts`: the grid, the accessible names, a tap opens the viewer on that photo.
  - `PhotoViewer.test.ts`: with `remote`, no textarea, no delete, no "at 4.2 km"; the full link is asked for once per photo; "Report photo" calls `report`; the existing owner tests are unchanged.
  - `LocatorMap.test.ts`: pins become a source and a layer; `onpin` gets the id.
- [ ] **Step 2:** Run `npm test -- src/routes/friends/hike src/lib/components/SharedPhotos.test.ts src/lib/components/PhotoViewer.test.ts src/lib/components/LocatorMap.test.ts src/lib/components/ReportDialog.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`, `npm run check` and `npm run build`; expect PASS and the page in `app/build`.
- [ ] **Step 5:** Commit: `Open a friend's hike: the line, the figures, their words and their photos`.

### Task 11: The privacy policy, and the browser tests

**Files:**
- Modify: `app/src/routes/privacy/+page.svelte` (+ its test)
- Create: `app/e2e/friends.spec.ts`, `app/e2e/friends-fixtures.ts`

**The policy's wording (replaces what is named; nothing else changes):**
- Under "What other people can see", replace the "Your friends" item (it ends "From a later update they'll also see…") with:
  > **Your friends** can see your display name, and the hikes you've finished and shared with Friends or Everyone: the route or title, the day, the distance, climb and time, your description, your review, your photos and where on the line each was taken, and the line itself. When "Hide the ends" is on for a hike (it is unless you turn it off), everything within about 300 metres of where the track starts and ends is left off the line they see, and a photo taken there is shown without its place. They never see your notes, a hike you haven't finished, where you are now, the times you set out and got back, or a hike set to Just me.
- In "Your tracks", replace "without its first and last 200 metres if you choose" with "without about 300 metres around where it starts and ends, unless you turn that off".
- In "Your photos", replace the two sentences from "For now only you can see them." to the end with: "A photo is shown to the people who can see its hike."
- In "The hikes you log", after "Your notes are always private.", add: "The description is the part other people read. Your notes on a hike and your notes on a route are never shown to anyone." (This settles the "your notes" wording left over from plan 1.)
- Under "Blocking and reporting", change "a person or a review" to "a person, a review, a hike or a photo".
- Change the "Changes" date to the day this ships, and add a line to the change list: "Friends can now see the hikes you share with them."
- After this task the page must not say "200 metres" anywhere: the owner decided on 300 m (2026-12-24), the distance `HiddenEnds.RADIUS_M` and the phone's `HIDDEN_END_M` both use.

**The browser tests.** `/friends` has had no Playwright test since it shipped, and CI's rule is one `@core` test per feature, so this file covers both the old page and the new one. The built site calls `http://127.0.0.1:9` for the API (`playwright.config.ts`); `friends-fixtures.ts` seeds a signed-in session in `localStorage` (`kaapspoor.session`: a `StoredSession` with a user and far-off expiry) and answers every `**/api/v1/**` request with `page.route`, including `auth/refresh` and `me`, with `access-control-allow-origin: *` as `before-you-go.spec.ts` does.
- `@core` **the Hikes tab lists a friend's hike, and opening it shows the line, the figures and a photo**: the row's name, "12.4 km", a thumbnail (a data-URL JPEG); click → the heading, the description, the map canvas with the line's source loaded (the hidden-tab-safe wait of the map specs), a tap on the thumbnail opens the viewer.
- `@core` **People: a search finds someone, and Add friend becomes Request sent**.
- Not core: the not-available page for a 404; Show more appends a second page; signed out, `/friends` says to sign in.

- [ ] **Step 1:** Write the failing policy test (the page contains "is left off the line they see" and "The description is the part other people read", and no longer contains "200 metres", "From a later update" or "For now only you can see them") and the spec.
- [ ] **Step 2:** Run `npm test -- src/routes/privacy` and `npx playwright test e2e/friends.spec.ts --workers=2`; expect FAIL, then implement the wording. Expect PASS.
- [ ] **Step 3:** Run `npm run test:core -- --workers=2` and expect PASS.
- [ ] **Step 4:** Commit: `The privacy policy says what friends see; browser tests for the Friends page`.

### Task 12: A live check, and the owner's yes

- [ ] **Step 1: Live check against a local stack** (Playwright, not the Chrome extension; see the memory note "live browser checks"). The server runs on Testcontainers Postgres and the real `spoorsny-media` bucket (keys in `C:\Users\keega\.kaapspoor\media.env`, local use only). The app runs on `npm run dev` with `VITE_API_BASE_URL` set to it. Three contexts: A and B are friends, C is a stranger.
  1. A imports a GPX that starts and ends at one point away from any route start, adds it as a hike for Friends with three photos (one taken in the first minute), and finishes it. "Hide the ends" is on by default.
  2. B opens Friends: the hike is listed with its figures and thumbnails. B opens it: the line starts and ends well away from where A's does (compare the two pages' line sources: no point of B's within 300 m of A's first point), the first photo has no dot, the others do, and each opens.
  3. C asks for the hike's address directly: not available. A makes the hike Everyone: C can open it, and it is still not in C's list.
  4. A turns "Hide the ends" off: B now gets the whole line and three dots. A turns it on again.
  5. A makes the hike Just me: B's list drops it on reload, and the open page says not available. A's thumbnails' old links stop working within the hour (check one is a signed link with an expiry, not that it has expired).
  6. B reports one photo: it leaves B's grid; the admin page lists it with its thumbnail; Hide takes it from a fourth friend's view.
  7. A signs out on a browser where the invite card was opened: `localStorage` holds no `spoorsny.myInvite:` key.
  8. Screenshots for the owner at phone width 390 and desktop, light and dark, and one at large text: the Hikes tab, the People tab, a friend's hike with its map and photos, the viewer.
- [ ] **Step 2:** Fix anything the check finds, each as its own commit with a test.
- [ ] **Step 3:** Run `./mvnw verify` in `server/`, and `npm test`, `npm run check`, `npm run build` and `npm run test:core -- --workers=2` in `app/`. Expect PASS.
- [ ] **Step 4:** Ask the owner, with the screenshots and the new policy wording: "Friends' hikes are ready on the friends-hikes branch. From this push, a friend sees the hikes you've shared, with their photos. May I merge to main and push? That deploys the site and the server and runs V24 on the live database." Wait for a yes.
- [ ] **Step 5:** After the push: on the owner's phone with a new build (`npm run build:native`, then `npm run android`), open the Tokai hike as a friend's account sees it and check that its line stops short of where it ends (it ends at home; see the memory note "Tokai and first walk").
