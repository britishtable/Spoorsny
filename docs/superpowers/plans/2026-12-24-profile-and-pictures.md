# Profile, pictures, and places among friends — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every member has a profile: their picture and name, their hikes, the places they've been by area, and their figures. Other people see the same page cut down to what they are allowed to see. People have a picture where they had initials. The places a friend has been show among friends: on their hikes, in the Friends list, and on their profile.

**Architecture:** No new store of facts: the profile is computed on the server from hikes, tracks and visits, through the two list rules that already exist (`HikeAccess.visibleSql` from plan 5a and `VisitAccess.visibleSql` from plan 4). A profile picture is one small JPEG per account in the media bucket under `avatars/`, uploaded with a signed link like a photo's thumbnail, and every `Person` the API returns carries a signed link to it. Plan 4 built visits for their owner only, behind `kaapspoor.visits.shared`; this plan switches that on and adds what shows a visit to others. Profiles need signal; the app keeps only the last answer for your own.

**Work happens on branch `profile` in its own worktree** (`superpowers:using-git-worktrees`), cut from `main` after plans 4 and 5a have merged. **Task 9 waits for plan 5b to merge**; every other task can be built beside 5b. Index and gap list: `2026-12-24-accounts-friends-photos-remaining-index.md`.

**Overlap with plan 5b (`reactions-comments`, built at the same time):** `server/openapi.json` and `app/src/lib/api/schema.d.ts` (regenerate after rebasing); `friends/FriendDtos.java` (this plan adds `avatarUrl` to `Person`); `AccountDeletionService.java`; `ContentReportService.java`; the privacy page; `app/src/routes/friends/+page.svelte`; `FriendHikeRow.svelte`.

**Builder's calls, for the owner to check:**
- **The profile is the server's answer for everyone, yourself included**, so there is one set of rules and one set of sums. Your own profile shows the last answer when there's no signal. Your own hikes and "Places you've been" keep working offline on their own pages, as now.
- **The picture is a square, 400 pixels, cut from the middle** of the photo you choose, made on the device like every photo (no location or camera details leave it).
- **Picture links stay the same for an hour**, so a phone downloads each picture once, not every time a list is drawn.
- **A new list address.** The Friends list becomes `GET /api/v1/friends/feed`, which mixes hikes and places. The old `GET /api/v1/friends/hikes` stays for good, because installed copies of the app keep calling it.
- **A place ticked by a hike is shown with that hike**, as a line of places on it. Only a place ticked by hand is a row of its own in the Friends list.
- **An admin can take down a picture** without hiding the whole person.
- **A reviewer's name on a route page becomes a link to their profile** for signed-in readers. The profile shows nothing of the hike the review came from unless that hike is shared.

## As built (2026-12-24)

Built: Tasks 1 to 4, `GET /people/{id}/places` from Task 5, Tasks 6 and 7, and Task 10 without the shared places. The migration is V27 and holds `app_user.avatar_id` with its index, and the report outcome `PICTURE_REMOVED`. Not built: the rest of Task 5, Task 8 and Task 9 (places among friends), because ticks stay their owner's alone (`kaapspoor.visits.shared` is false). A profile shows and counts places for the person themselves only.

Different from the text below, because of what shipped after it was written:

- A profile's distance and climb add up the figures its reader is shown for each hike (the part without hidden ends, rounded), never the tracks' own, and leave out hikes the reader reported.
- The hikes on a profile are paged by (day, id), as the list of friends' hikes is, never by finish time.
- A request you have sent shows no picture and does not link to a profile: a picture that vanished, or a link that stopped working, would say you had been blocked.
- **Joined with plan 5b (2026-12-25):** a profile's hikes say how much was said on them only to the person and their friends; anyone else is given nothing, whether or not anything was said. Links to other people's photos are now bound to their reader as picture links are (`photo/PhotoLinks.java`).
- Friends in common are 0 on a profile and on a hike opened by a stranger.
- "Add friend" on the profile of someone who can't be found by name says to ask for their invite link.

Changed by the owner afterwards, on the same day:

- A review shows its author's name only: no `userId`, no link to a profile.
- Someone else's picture comes through the server (`PictureLinks`), as other people's photos do, on a link good for up to an hour and the same for ten minutes. The link holds the picture's id and a mark of the reader only the server can work out, and stops at once on a block, a change or removal of the picture, or when the person is hidden or deletes their account.
- A picture an admin takes away resolves the report as "Picture removed", with nothing to undo.

## Decided by the owner (2026-12-24)

The owner agreed with each of these on 2026-12-24 ("agree with all the recommendations"). The tasks carry them out.

1. **"Hikes" counts every finished hike; distance and climb add up only hikes that have a track.** The profile says "143 km recorded", so the number isn't read as everything. (Tasks 3, 7)
2. **A profile opens for any signed-in, verified member who isn't blocked either way.** Never for a signed-out visitor, and no profile is in the sitemap. (Tasks 3, 7)
3. **Signed-out readers of route-page reviews see initials, not pictures.** (Tasks 2, 4)
4. **A profile shows other people each place and how many times, not the dates.** The dates are on the hikes, for the people who can see those hikes. (Tasks 5, 7)
5. **A picture is reported through "Report" on the profile**, with the reason "Inappropriate photo", and an admin can remove the picture alone. There is no separate button. (Tasks 2, 7)

## Open, for the owner

None. The owner agreed with every recommendation on 2026-12-24; they are recorded above as decisions.

**Tech Stack:** Spring Boot 3 + Flyway + PostGIS, `NamedParameterJdbcTemplate`, the existing `MediaStore` and `MediaSweep`; SvelteKit + openapi-fetch; `preparePhoto` from `app/src/lib/photos/prepare.ts`; Vitest; Playwright; Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-21-accounts-friends-photos-design.md` (the last part of plan 5 in its Build order; sections "Profile and stats", "Friends" for what strangers see, "Photos" for the profile picture, "Places and 'been here'" for a visit's visibility, "Deleting and exporting").

## Global Constraints

- A profile is cut down by the one rule: every hike, place and figure on it passes `HikeAccess` or `VisitAccess` for the reader. Nothing is counted that the reader could not open. The owner's own view counts everything.
- A person who is deleted, hidden, unverified, or blocked either way with the reader has no profile: **404** `"We couldn't find that person."`, the words friends requests already use.
- A hike's visit inside its hidden end is never shown or counted for anyone but the owner (plan 4's rule, in `VisitAccess`).
- **Totals shown to anyone but the owner add up the figures those people are shown** (`HiddenEnds.shownShareSql`), never `track.distance_m` itself: the whole total less the shown hikes would say how much was hidden, and from that where ([hidden zones](../specs/2026-12-24-hidden-zones-design.md)).
- The picture: one per account, JPEG, square, at most 400 px and **300 KB**, key `avatars/<userId>/<avatarId>`. The upload link carries the signed size and lasts 15 minutes. The server checks the size and the JPEG start bytes before it accepts it (`MediaStore.firstBytes`, from plan 5a). A new picture deletes the old object after commit; the daily `MediaSweep` removes anything left under `avatars/`.
- Who sees a picture: whoever may be given the person's name (signed in, not blocked either way, the person not hidden). Never a signed-out reader.
- The original photo never leaves the device.
- Old builds of the app keep working: no existing endpoint is removed and no existing field changes meaning. New fields are additions.
- Profiles and other people's places need signal and are never written to the device, except the last answer for your own profile.
- UI colours come only from the fynbos palette tokens in `app/src/app.css` and the page classes. No new colours.
- Never add a `Co-Authored-By` trailer to commits. Pushing `main` deploys the site and the server and runs V26 on the live database: ask the owner first.
- Server tests: `./mvnw test -Dtest=<Class>` from `server/` (Docker Desktop running, `JAVA_HOME` at JDK 21). App tests: `npm test -- <path>` and `npm run check` from `app/`. Playwright only with `--workers=2`.

## Review Focus

1. **The sums give nothing away.** A stranger's view of a person with 40 Friends hikes and 2 Everyone hikes says 2 hikes, and their distance; a friend's says 42. A Just me hike changes nobody's numbers but the owner's. Tests in Task 3.
2. **A place inside a hidden end.** It is on the owner's profile and in the owner's count, and in nobody else's, including through "23 of 131". Test in Task 5.
3. **A picture that isn't one.** A 5 MB file, a PNG renamed, an HTML file with a JPEG's name: each refused and removed. Tests in Task 1.
4. **A block.** The blocked person's picture, profile and places vanish for the blocker and the other way round, in every list, at the next request. Tests in Tasks 2, 3 and 5.
5. **An installed app from before this plan.** It still lists friends' hikes (the old address) and still reads `Person` (a new field is ignored). Tests in Task 5 (`theOldHikesAddressStillAnswers`).

---

### Task 1: A profile picture on the account

**Files:**
- Create: `server/src/main/resources/db/migration/V26__profile.sql`
- Create: `server/src/main/java/za/kaapspoor/server/account/AvatarService.java`, `AvatarController.java`
- Modify: `server/src/main/java/za/kaapspoor/server/account/MeController.java`, `AccountDeletionService.java`, `server/src/main/java/za/kaapspoor/server/media/MediaStore.java`, `R2MediaStore.java`, `MediaSweep.java`, `server/src/main/java/za/kaapspoor/server/web/RateLimits.java`, `server/src/test/java/za/kaapspoor/server/media/InMemoryMediaStoreConfig.java`
- Test: `server/src/test/java/za/kaapspoor/server/account/AvatarApiTest.java`, `MediaSweepTest.java`, `AccountDeletionApiTest.java`

**Interfaces:**
- Migration V26 (the whole plan's schema):
  ```sql
  alter table app_user add column avatar_id uuid;
  alter table visit add column created_at timestamptz not null default now(),
      add column activity_seen_at timestamptz;
  update visit set created_at = received_at;
  create index visit_user_created_idx on visit (user_id, created_at desc) where hike_id is null and deleted_at is null;
  ```
- `MediaStore.signGetStable(String key): Signed` — a GET link signed as of the top of the current hour and valid for two hours, so the same link is returned all hour and a browser caches the picture.
- Produces, under `/api/v1/me/avatar`:
  - `POST /upload` body `{ id: uuid, bytes: long }` → `Signed` (PUT, `image/jpeg`, 15 minutes). `bytes` under 1 or over 300,000 → 400 `"A picture can be at most 300 KB."` Unverified → the refusal track uploads give. `RateLimits.Limit.AVATAR_UPLOAD_ACCOUNT(10, Duration.ofHours(1))`.
  - `PUT` body `{ id: uuid }` → `MeResponse`. The object must exist, be within the size, and start `FF D8 FF`; otherwise 409 `"Upload the picture first."` or 400 `"That file isn't a photo."` (and the object is deleted). The previous object is deleted after commit.
  - `DELETE` → `MeResponse`, and the object goes after commit.
- `MeResponse` gains `avatarUrl` (string or null).
- `AccountDeletionService`: the picture's object goes with the account, and `avatar_id` is cleared.
- `MediaSweep` covers a third prefix, `avatars/`: a key is live when `app_user.avatar_id` is that id for that user. Everything else under it older than 24 hours goes.

- [ ] **Step 1: Write failing tests:**
  - `AvatarApiTest`: `uploadThenPutSetsThePicture` (the link ends `/avatars/<me>/<id>`); `putWithoutTheFileIs409`; `aFileOverTheSizeIsRefusedAndRemoved`; `aFileThatIsNotAJpegIsRefusedAndRemoved`; `aNewPictureDeletesTheOldObject`; `deleteClearsItAndRemovesTheObject`; `anUnverifiedAccountCannotUpload`; `theLinkIsTheSameWithinTheHourAndChangesAfterIt` (test clock).
  - `MediaSweepTest`: `sweepKeepsTheLivePictureAndRemovesOldOnes`; the track and photo cases pass unchanged.
  - `AccountDeletionApiTest.deletionRemovesThePicture`, and it still succeeds with the store failing.
- [ ] **Step 2:** Run `./mvnw test -Dtest=AvatarApiTest,MediaSweepTest,AccountDeletionApiTest` and expect a compile FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests and expect PASS.
- [ ] **Step 5:** Commit: `A profile picture on the account`.

### Task 2: People have pictures wherever they have names

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/friends/FriendDtos.java`, `PeopleSearchService.java`, `FriendService.java`, `BlockService.java`, `server/src/main/java/za/kaapspoor/server/moderation/ContentReportService.java`, `AdminContentReportController.java`, `ModerationDtos.java`
- Test: `server/src/test/java/za/kaapspoor/server/friends/PeopleSearchApiTest.java`, `FriendRequestApiTest.java`, `server/src/test/java/za/kaapspoor/server/moderation/ContentReportApiTest.java`

**Interfaces:**
- `Person` gains `String avatarUrl` (null when the person has none or is hidden). Every place a `Person` is built goes through `PeopleSearchService.person(...)` or its list twin, so search, the friends overview, the Friends list, a shared hike, and (once 5b has merged) reactions and comments all carry it with no other change. `BlockedPerson` stays without one.
- `POST /api/v1/admin/content-reports/{id}/remove-picture` → 204, for a `USER` report: clears `avatar_id`, deletes the object after commit, and resolves that report as `HIDDEN`. `AdminReport` gains `avatarUrl` for a `USER` report.

- [ ] **Step 1: Write failing tests:** `searchResultsCarryThePictureLink`; `aPersonWithoutAPictureHasNull`; `theOverviewCarriesItForFriendsAndRequests`; `aHiddenPersonsPictureIsNeverSent`; `adminRemovesAPictureWithoutHidingThePerson` (the person is still found in search, with no picture); `removePictureIs403ForAUser`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=PeopleSearchApiTest,FriendRequestApiTest,ContentReportApiTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the friends and moderation test classes and expect PASS.
- [ ] **Step 5:** Commit: `Pictures beside names; an admin can take one down`.

### Task 3: The profile and its figures

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/profile/` with `ProfileDtos.java`, `ProfileService.java`, `ProfileController.java`, `ProfileOpenApi.java`
- Modify: `server/src/main/java/za/kaapspoor/server/web/RateLimits.java`
- Test: `server/src/test/java/za/kaapspoor/server/profile/ProfileApiTest.java`

**Interfaces:**
- Consumes: `HikeAccess.visibleSql()`, `VisitAccess.visibleSql()` (still owner-only until Task 5 turns the switch on; the tests here set the property), `PeopleSearchService.person`.
- Produces:
  ```java
  public record Stats(int hikes, double distanceM, int ascentM, int placesTotal, int placesThisYear) {}
  public record AreaCount(String region, int been, int of) {}
  public record Profile(Person person, boolean mine, Stats stats, List<AreaCount> places) {}
  ```
  `GET /api/v1/people/{id}/profile` → `Profile`. `RateLimits.Limit.PROFILE_ACCOUNT(120, Duration.ofHours(1))`.
- The sums, each over what the reader may see:
  - `hikes`: finished, live hikes.
  - `distanceM`, `ascentM`: the sum of `track.distance_m` and `track.ascent_m` over those hikes, joined with **`track.user_id = hike.user_id`** and a live track. A hike with no such track adds nothing.
  - `placesTotal`: distinct landmarks with a live visit. `placesThisYear`: those with a visit dated in the current South African year (a hike's `hiked_on`, or its `finished_at` day; a by-hand `visited_on` beginning with the year; an undated by-hand visit counts in the total only).
  - `places`: one row per region where `been > 0`, most first; `of` is the region's landmarks that are not retired.
- 404 for the cases in Global Constraints. A reader who reported the person still gets the profile (the app offers Block beside Report, as today).

- [ ] **Step 1: Write failing tests** (A has 3 Friends hikes with tracks, 1 Everyone hike with a track, 1 Just me hike, 1 unfinished hike, and one hike with no track; visits on each):
  - `theOwnerCountsEverythingFinished`; `aFriendCountsFriendsAndEveryone`; `aStrangerCountsEveryoneOnly`.
  - `aHikeWithNoTrackCountsAsAHikeAndAddsNoDistance`.
  - `aTrackOfAnotherUserAddsNothing` (the `track_id` set by jdbc).
  - `placesAreDistinctAcrossHikes`; `thisYearUsesTheSouthAfricanYear` (test clock at 23:30 UTC on 31 December); `anUndatedByHandVisitCountsInTheTotalOnly`.
  - `aPlaceOnAJustMeHikeIsNotCountedForOthers`.
  - `ofLeavesOutRetiredLandmarks`.
  - `deletedHiddenUnverifiedAndBlockedAre404WithTheSameWords` (five tests).
  - `aStrangerGetsNameAndPictureAndZeroesWhenNothingIsShared`.
  - `signedOutIs401`; `theHundredAndTwentyFirstInAnHourIs429`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=ProfileApiTest` and expect FAIL.
- [ ] **Step 3:** Implement: three queries (hikes and tracks; places; the per-region totals), not one per hike.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `A profile, with figures counted from what the reader may see`.

### Task 4: A person's hikes, and the reviewer behind a review

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/hike/SharedHikeService.java`, `SharedHikeController.java` or `ProfileController.java`, `server/src/main/java/za/kaapspoor/server/review/RouteReviewService.java`, `RouteReviewDtos.java`
- Test: `server/src/test/java/za/kaapspoor/server/profile/ProfileHikesApiTest.java`, `server/src/test/java/za/kaapspoor/server/review/RouteReviewApiTest.java`

**Interfaces:**
- `GET /api/v1/people/{id}/hikes?before=&limit=` → `FriendHikePage` (plan 5a's type and paging): that person's hikes the reader may see, newest finished first. For the owner, every finished hike. The same 404s as the profile.
- `PublicReview` gains `UUID userId`: the author's id, or null when the author is deleted or hidden, **and always null for a signed-out reader**. Nothing else about the review list changes.

- [ ] **Step 1: Write failing tests:** `aFriendGetsFriendsAndEveryoneHikes`; `aStrangerGetsEveryoneOnly`; `theOwnerGetsAllFinished`; `pagingNeitherRepeatsNorSkips`; `blockedIs404`; `RouteReviewApiTest.signedInReadersGetTheAuthorsId`, `signedOutReadersDoNot`, `aFormerMembersReviewHasNoId`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=ProfileHikesApiTest,RouteReviewApiTest` and expect FAIL.
- [ ] **Step 3:** Implement, reusing the list query of plan 5a with the owner fixed and the friends join dropped.
- [ ] **Step 4:** Run the tests and expect PASS.
- [ ] **Step 5:** Commit: `A person's hikes on their profile; a review links to its author`.

### Task 5: Places among friends, and the published API

**Files:**
- Modify: `server/src/main/resources/application.yml` (`kaapspoor.visits.shared: true`), `server/src/main/java/za/kaapspoor/server/visit/VisitService.java` (sets `created_at`), `VisitController.java`, `VisitDtos.java`, `server/src/main/java/za/kaapspoor/server/hike/SharedHikeDtos.java`, `SharedHikeService.java`, `SharedHikeController.java`, `server/src/main/java/za/kaapspoor/server/profile/ProfileController.java`, `ProfileService.java`, `server/src/main/java/za/kaapspoor/server/moderation/ContentReportService.java`
- Modify: `server/openapi.json` (snapshot), `app/src/lib/api/schema.d.ts` (generated)
- Test: `server/src/test/java/za/kaapspoor/server/visit/SharedVisitApiTest.java`, `server/src/test/java/za/kaapspoor/server/hike/FriendsFeedApiTest.java`, `ContentReportApiTest.java`

**Interfaces:**
- Produces:
  ```java
  public record PlaceRef(String landmarkId, String name, String kind, String region) {}
  public record SharedVisit(UUID id, Person person, PlaceRef place, double[] at, String visitedOn, String description,
          List<SharedPhoto> photos, boolean mine) {}
  public record FriendVisit(UUID id, Person person, PlaceRef place, String visitedOn, String description,
          int photoCount, List<SharedPhoto> firstPhotos) {}
  public record FeedItem(String kind /* HIKE | VISIT */, FriendHike hike, FriendVisit visit) {}
  public record FeedPage(List<FeedItem> items, String next) {}
  public record ProfilePlace(PlaceRef place, int times) {}
  ```
  - `GET /api/v1/visits/{id}/shared` → `SharedVisit`, for a **by-hand** visit the reader may see; 404 `"We couldn't find that place visit."` otherwise, and for a hike's visit (it is shown with its hike).
  - `SharedHike` gains `List<PlaceRef> places`: the hike's live visits the reader may see, in the order the line passes them. For anyone but the owner, those inside a hidden end are left out.
  - `GET /api/v1/friends/feed?before=&limit=` → `FeedPage`: friends' hikes (as plan 5a lists them) and friends' by-hand visits shared with Friends or Everyone, together, newest first. A hike sorts on `finished_at`, a visit on `created_at`. The paging is plan 5a's, with the kind in the cursor's tie-break.
  - `GET /api/v1/friends/hikes` is unchanged and stays.
  - `GET /api/v1/people/{id}/places?region=` → `List<ProfilePlace>`: that person's places in the region that the reader may see, by name.
- `POST /api/v1/content-reports` accepts `VISIT`: a by-hand visit the reader may see and does not own. The reporter doesn't see it again. Admin `hide` sets `visit.hidden_at`; `excerpt` is the landmark's name and the description. Visit photos are reported as `PHOTO`, as hike photos are.
- `PhotoAccess` needs no change: plan 4 put visit photos behind both switches, and both are now on.

- [ ] **Step 1: Write failing tests:**
  - `SharedVisitApiTest`: `aFriendOpensAByHandVisitWithItsPhotos`; `justMeIs404`; `aHikesVisitIs404Here`; `blockedHiddenDeletedAre404`; `theBodyCarriesNoHikeNotes`.
  - `SharedHikeApiTest.aSharedHikeListsItsPlacesInOrder`; `aPlaceInsideAHiddenEndIsLeftOutForAFriendAndKeptForTheOwner`; `anUntickedPlaceIsLeftOut`.
  - `FriendsFeedApiTest`: `hikesAndByHandVisitsComeTogetherNewestFirst`; `aHikesVisitsAreNotRowsOfTheirOwn`; `pagingAcrossAMixNeitherRepeatsNorSkips`; `aStrangersVisitsAreNotListed`; `theOldHikesAddressStillAnswers` with the body shape of plan 5a.
  - `ProfileApiTest.placesOfARegionAreListedWithHowManyTimes`, cut by the reader.
  - `ContentReportApiTest.reportAVisitStoresEmailsAndHidesIt`; `hideAVisitTakesItFromEveryoneButItsOwner`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=SharedVisitApiTest,SharedHikeApiTest,FriendsFeedApiTest,ProfileApiTest,ContentReportApiTest` and expect FAIL.
- [ ] **Step 3:** Implement. Then `./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true`, and `npm run gen:api` in `app/`.
- [ ] **Step 4:** Run `./mvnw verify` and expect every test to PASS. Run `npm run check` in `app/` and expect no errors.
- [ ] **Step 5:** Commit: `Friends see the places you've shared: on hikes, in the list and by area`.

### Task 6: Your picture in the app

**Files:**
- Create: `app/src/lib/account/avatar.ts`, `avatar.test.ts`, `app/src/lib/components/Avatar.svelte`, `Avatar.test.ts`
- Modify: `app/src/lib/photos/prepare.ts` (+ test), `app/src/lib/account/session.ts` (+ test), `app/src/routes/account/+page.svelte` (+ test), `app/src/lib/components/PersonRow.svelte` (+ test), `app/src/lib/components/FriendHikeRow.svelte`, `app/src/lib/friends/friends.ts` (`Person` gains `avatarUrl: string | null`)

**Interfaces:**
- `prepare.ts` gains `prepareSquare(file: Blob, side = 400, codec?: Codec): Promise<Blob>`: decoded upright, the largest centred square, scaled to at most `side`, JPEG at `JPEG_QUALITY`. If the result is over 300 KB it is encoded again at 0.6. The same `PhotoError` messages.
- `avatar.ts`: `setPicture(file: File): Promise<void>` (prepare, ask for the link, PUT the bytes, `PUT /me/avatar`, refresh the session) and `removePicture(): Promise<void>`. Errors are `SessionError`s with the server's sentence or the no-signal one.
- `session.ts`: `avatarUrl: Readable<string | null>`, filled by `loadAccountSettings()`.
- `Avatar` props: `{ person: { initials: string; avatarUrl?: string | null; displayName: string }; size?: number }` (default 40). An `<img>` (`alt=""`, `loading="lazy"`, `referrerpolicy="no-referrer"`) in the circle; with no link, or when the image fails to load (an expired link), the initials as today.
- `PersonRow` and `FriendHikeRow` use `Avatar` in place of the initials circle.
- Account page, a group "Your picture": the picture at 96 px, "Choose a picture" (a file input, `accept="image/*"`), "Remove picture" when there is one, and "People who can see your name see your picture." While it uploads: "Uploading…". With no signal: "Your picture needs signal."

- [ ] **Step 1: Write failing tests:** `prepare.test.ts` (`squareIsCutFromTheMiddle` for 4000×3000 and 3000×4000 with the fake codec; never enlarged; a second pass at 0.6 when over 300 KB; the HEIC message); `avatar.test.ts` (the three calls in order; a refused PUT leaves the old picture and shows the sentence; remove); `Avatar.test.ts` (image when given; initials when not; initials after an `error` event); `PersonRow.test.ts` (uses `Avatar`); the account page's states.
- [ ] **Step 2:** Run `npm test -- src/lib/photos/prepare.test.ts src/lib/account src/lib/components/Avatar.test.ts src/lib/components/PersonRow.test.ts src/routes/account` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test` and `npm run check`; expect PASS.
- [ ] **Step 5:** Commit: `Choose a profile picture; people show with their pictures`.

### Task 7: The profile page

**Files:**
- Create: `app/src/lib/friends/profile.ts`, `profile.test.ts`, `app/src/routes/profile/+page.svelte`, `+page.ts`, `app/src/routes/profile/page.test.ts`
- Modify: `app/src/lib/components/PersonRow.svelte`, `FriendHikeRow.svelte`, `RouteReviews.svelte` (+ tests), `app/src/routes/friends/hike/+page.svelte`, `app/src/lib/components/MapToolbar.svelte` (+ test), `app/src/lib/build-output.test.ts`

**Interfaces:**
- `profile.ts`: `loadProfile(id: string): Promise<Profile | null>` (null on 404), `loadProfileHikes(id, before?)`, `loadProfilePlaces(id, region)`, and `statsLine(s: Stats): string[]`. Your own profile's last answer is kept in `localStorage` under `spoorsny.profile:<userId>` and cleared on sign-out; nobody else's is kept.
- The page reads `?id=` in the browser (one prerendered shell); with none it is your own. Top to bottom:
  - The picture (96 px) and the name. For someone else: the friend button for their relation ("Add friend", "Request sent", "Accept", or "Friends"), and a "…" menu with "Report" and "Block" (the Friends page's dialogs and wording).
  - The figures: "12 hikes", "143 km recorded", "9,200 m climbed", "31 places, 7 this year". A figure of zero is left out; all zero for someone else: "Nothing shared with you yet."
  - "Places": a group per region, "Cape Town: 23 of 131" (the region's name from the app's own region list), each opening to that person's places there ("Maclear's Beacon · 3 times"), loaded when opened.
  - "Hikes": `FriendHikeRow`s (your own link to `{base}/hike?id=`), then "Show more".
  - On your own: a first line "This is your profile. Friends see what you've shared with Friends. Everyone else sees your name, your picture and what you've shared with Everyone.", and a link "Change your picture" to the account page.
  - Not found: "This person isn't on Spoorsny, or their profile isn't available to you." Signed out: "Sign in to see profiles." No signal: your own shows the last answer under "Showing what we last knew."; anyone else's says "Profiles need signal."
- A person's name becomes a link to their profile in `PersonRow`, `FriendHikeRow`, a friend's hike page, and `RouteReviews` (only when the review carries a `userId`).
- `MapToolbar`: a row "Your profile" above "Friends", signed in only.

- [ ] **Step 1: Write failing tests:** `profile.test.ts` (`statsLine` wording, thousands separators, zeroes left out, 1 hike / 1 place singular; your own answer is kept and cleared on sign-out; another person's is never stored); `page.test.ts` (each relation's button; the menu; the places group opens and loads once; Show more; the own-profile line; each of the four not-available states); the links in the four components; the toolbar row.
- [ ] **Step 2:** Run `npm test -- src/lib/friends/profile.test.ts src/routes/profile src/lib/components` and expect FAIL.
- [ ] **Step 3:** Implement, in the page vocabulary of `/friends`. Check at phone width 390 and at large text.
- [ ] **Step 4:** Run `npm test`, `npm run check` and `npm run build`; expect PASS and the page in `app/build`.
- [ ] **Step 5:** Commit: `A profile page: picture, figures, places by area and hikes`.

### Task 8: Places among friends, in the app

**Files:**
- Modify: `app/src/lib/friends/hikes.ts` (+ test), `app/src/routes/friends/+page.svelte` (+ test), `app/src/routes/friends/hike/+page.svelte` (+ test), `app/src/lib/components/VisitForm.svelte` (+ test), `app/src/lib/friends/friends.ts` (`ReportTarget.type` gains `'VISIT'`), `app/src/lib/build-output.test.ts`
- Create: `app/src/lib/components/FriendVisitRow.svelte`, `FriendVisitRow.test.ts`, `app/src/routes/friends/place/+page.svelte`, `+page.ts`, `app/src/routes/friends/place/page.test.ts`

**Interfaces:**
- `hikes.ts`: the list now loads `GET /friends/feed` and holds `FeedItem`s (`friendsFeed`, `loadFriendsFeed`, `loadMoreFriendsFeed`); `sharedVisit(id): Promise<SharedVisit | null>`. The three names plan 5a exported stay as thin wrappers until nothing imports them.
- Friends page, Hikes tab: a `VISIT` item is a `FriendVisitRow`: the person, "was at Maclear's Beacon", "in July 2019" (the wording of `BeenHere`), the first words of the description, and thumbnails; a link to `{base}/friends/place?id=`.
- `/friends/place`: the landmark's name as the heading, "Sam van Wyk · July 2019", the description, the photos (`SharedPhotos`), a small `LocatorMap` on the landmark, a link "Open this place on the map", and the "…" menu with "Report" (target `VISIT`) and "Block". `mine`: "This is how your friends see this." Not available and no-signal wordings as a friend's hike.
- A friend's hike page: under the figures, "Places on this hike: Maclear's Beacon, Platteklip Gorge top, …", each opening the map on that landmark.
- `VisitForm`: the hint "Nobody else sees your places yet." (plan 4) is removed.

- [ ] **Step 1: Write failing tests:** the feed store (mixed pages append; the wrappers still work); `FriendVisitRow.test.ts` (each date wording, no date, no description); the place page's parts and states; the hike page's places line (absent when empty); the hint is gone.
- [ ] **Step 2:** Run `npm test -- src/lib/friends src/routes/friends src/lib/components/FriendVisitRow.test.ts src/lib/components/VisitForm.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`, `npm run check` and `npm run build`; expect PASS.
- [ ] **Step 5:** Commit: `Friends' places in the list, on their hikes, and opened`.

### Task 9: Well done and comments on a place (after plan 5b has merged)

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/social/SocialAccess.java`, `HikeSocialController.java` (or a new `VisitSocialController.java`), `SocialCleanup.java`, `ActivityService.java`, `ActivityController.java`, `server/src/main/java/za/kaapspoor/server/visit/VisitService.java`, `server/src/main/java/za/kaapspoor/server/hike/SharedHikeDtos.java`, `server/openapi.json`, `app/src/lib/api/schema.d.ts`
- Modify: `app/src/lib/friends/social.ts`, `news.ts`, `app/src/routes/friends/place/+page.svelte`, `app/src/lib/components/FriendVisitRow.svelte`, `app/src/routes/friends/+page.svelte` (+ tests)
- Test: `server/src/test/java/za/kaapspoor/server/social/VisitSocialApiTest.java`

**Interfaces:**
- `SocialAccess` accepts `VISIT` for a by-hand visit, through `VisitAccess.canView`, with the same friend-or-owner rule. `/api/v1/visits/{id}/reaction`, `/reactions`, `/comments` mirror the hike ones.
- `SocialCleanup.ofTarget(VISIT, id)` runs when a visit is unticked; account deletion and blocks already cover both kinds through `target_user_id`.
- `FriendVisit` gains `reactionCount`, `commentCount`, `reacted`.
- `GET /api/v1/activity/visits` → a list like `HikeNews` with `visitId` and the landmark's name, and `POST /api/v1/visits/{id}/activity/seen` → 204. A second list, so that builds of the app that read the first are not broken.
- App: `SocialTarget` gains `{ type: 'VISIT'; id }`; `WellDone` and `Comments` are mounted on `/friends/place` (which is also where your own by-hand visit's comments are read: the news row links there); `FriendVisitRow` shows the counts; "On your hikes" becomes "On your hikes and places".

- [ ] **Step 1: Write failing tests:** `VisitSocialApiTest` (`aFriendReactsAndCommentsOnAByHandVisit`; `aHikesVisitIs404`; `aStrangerIs403OrNotFoundAsForHikes`; `untickingRemovesItsReactionsAndComments`; `newsListsTheVisitAndSeenClearsIt`); the app tests for the mounted components, the counts and the renamed group.
- [ ] **Step 2:** Run `./mvnw test -Dtest=VisitSocialApiTest`, and `npm test -- src/lib/friends src/routes/friends`; expect FAIL.
- [ ] **Step 3:** Implement; refresh the OpenAPI snapshot and run `npm run gen:api`.
- [ ] **Step 4:** Run `./mvnw verify`, `npm test` and `npm run check`; expect PASS.
- [ ] **Step 5:** Commit: `Well done and comments on a place a friend ticked`.

### Task 10: The privacy policy, and the browser tests

**Files:**
- Modify: `app/src/routes/privacy/+page.svelte` (+ its test)
- Create: `app/e2e/profile.spec.ts` (uses `app/e2e/friends-fixtures.ts` from plan 5a)

**Interfaces:**
- Privacy page:
  - A new item under what is stored: "**Your profile picture**, if you add one. The app makes a small square copy on your phone or in your browser, without the location and camera details the original carries, and only that copy is uploaded."
  - Under "What other people can see", after the "Your friends" item, add (replacing any line there about what people who aren't your friends see): "**Any signed-in member** who reaches your profile (from a search, if you've switched that on, or from a review you wrote) sees your display name, your picture, and the hikes and places you've shared with Everyone, with figures added up from those alone. **Your friends** also see what you've shared with Friends. Nobody who isn't signed in sees a profile."
  - In "The places you've been", replace the two sentences from "For now only you can see them." with: "A place ticked by a hike is shown to the people who can see that hike, unless it lies within the hidden ends of that hike. A place you tick yourself is shown to whoever you choose for it."
  - Under "Blocking and reporting": add "a place visit" to what can be reported, and "We may remove a profile picture that breaks the rules."
  - Under deletion: add the profile picture. Change the "Changes" date, and add to the change list: "Profiles, profile pictures, and places among friends."
- `e2e/profile.spec.ts`, API answered by `page.route`:
  - `@core` **a friend's profile shows their picture, figures, places by area and hikes**: the `<img>` in the heading, "12 hikes", "Cape Town: 23 of 131" opening to a place, a hike row linking to the friend's hike.
  - `@core` **a place a friend ticked is in the Friends list and opens with its photo**.
  - Not core: your own profile's first line; a 404 gives the not-available line; choosing a picture on the account page sends a JPEG under 300 KB to the signed link (the PUT's body is inspected in the route handler: starts `FF D8 FF`, holds no `Exif`).

- [ ] **Step 1:** Write the failing policy test (contains "Any signed-in member" and "Your profile picture"; no longer contains "For now only you can see them") and the spec.
- [ ] **Step 2:** Run `npm test -- src/routes/privacy` and `npx playwright test e2e/profile.spec.ts --workers=2`; expect FAIL, then implement the wording. Expect PASS.
- [ ] **Step 3:** Run `npm run test:core -- --workers=2` and expect PASS.
- [ ] **Step 4:** Commit: `The privacy policy covers profiles, pictures and shared places; browser tests for the profile`.

### Task 11: A live check, and the owner's yes

- [ ] **Step 1: Live check against a local stack** (Playwright, not the Chrome extension; server on Testcontainers Postgres with `KAAPSPOOR_LANDMARK_INDEX` set and the real `spoorsny-media` bucket, keys in `C:\Users\keega\.kaapspoor\media.env`, local use only; app on `npm run dev`). Three contexts: A and B are friends, C is a stranger who has switched search on for nobody.
  1. A chooses a portrait phone photo as their picture (the fixture `app/test-fixtures/photos/portrait-gps.jpg`): it shows upright and square; the uploaded object has no EXIF and is under 300 KB. B sees it in the Friends list and in search.
  2. A has two Friends hikes with tracks past landmarks, one Everyone hike, one Just me hike, and a by-hand tick with a photo shared with Friends. A's own profile counts all four hikes. B's view counts three; C's counts one. The distances differ to match.
  3. B opens "Cape Town: n of N" on A's profile: the places from the two Friends hikes and the Everyone hike, not the Just me one. C sees only the Everyone hike's places.
  4. One of A's hikes starts beside a landmark with "Hide the ends" on: that landmark is on A's own profile and not on B's.
  5. B's Friends list shows A's by-hand tick as a row; it opens with its photo. (After plan 5b: B says well done and comments on it; A gets the dot.)
  6. B reports A's profile for an inappropriate photo: the admin page shows the picture; "Remove picture" leaves A findable, with initials.
  7. A blocks B: B's request for A's profile, picture link and places all answer not available.
  8. An older build of the app (the previous commit's `app/build`, served on another port) signed in as B still lists A's hikes.
  9. Screenshots for the owner at phone width 390 and desktop, light and dark, and one at large text: your own profile, a friend's, a stranger's, the picture chooser, a friend's place.
- [ ] **Step 2:** Fix anything the check finds, each as its own commit with a test.
- [ ] **Step 3:** Run `./mvnw verify` in `server/`, and `npm test`, `npm run check`, `npm run build` and `npm run test:core -- --workers=2` in `app/`. Expect PASS.
- [ ] **Step 4:** Ask the owner, with the screenshots and the policy wording: "Profiles, pictures and shared places are ready on the profile branch. From this push, friends see the places you've shared. May I merge to main and push? That deploys the site and the server and runs V26 on the live database." Wait for a yes. After the push, install a new build on the owner's phone and set the owner's picture there.
