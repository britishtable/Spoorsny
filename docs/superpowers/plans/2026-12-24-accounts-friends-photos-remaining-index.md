# Accounts, friends and photos — what is left, and the plans for it

**Spec:** `docs/superpowers/specs/2026-12-21-accounts-friends-photos-design.md` (owner-approved 2026-12-21).
Its Build order has five plans. Plans 1 and 2 are live. Plan 3 (photos) is built on branch `photos`,
stacked on `security-fixes`, neither merged. This index says what of the design is still unbuilt
(checked against the code on 2026-12-24, not against earlier notes) and splits the remainder into
four plans.

**Base for every plan here:** `main` after `security-fixes` and `photos` have merged, with their
migrations renumbered V18 to V22 (V18 email verification, V19 sessions revoked, V20 hide ends on,
V21 existing accounts verified, V22 photo). New migrations start at **V23**. Until that merge, file
references to "the photos branch" below are read with `git show photos:<path>`.

## The plans

| # | Plan | Branch | Wave | Migration | Tasks |
|---|---|---|---|---|---|
| 4 | [Been here](2026-12-24-been-here.md) | `been-here` | 1 | V23 | 12 |
| 5a | [Friends' hikes](2026-12-24-friends-hikes.md) | `friends-hikes` | 1 | V24 | 12 |
| 5b | [Reactions and comments](2026-12-24-reactions-and-comments.md) | `reactions-comments` | 2 | V25 | 9 |
| 5c | [Profile, pictures, and places among friends](2026-12-24-profile-and-pictures.md) | `profile` | 2 (Task 9 after 5b) | V26 | 11 |

V25 was taken by the hidden zones on 2026-12-24, so 5b and 5c take V26 and V27, in the order they merge.

**What can run in parallel**

- **Wave 1: plan 4 and plan 5a together.** They share no table. Both touch these files, so the one that
  merges second rebases and regenerates: `server/openapi.json` and `app/src/lib/api/schema.d.ts`
  (always regenerate, never hand-merge), `photo/PhotoAccess.java` and `photo/PhotoService.java` (plan 4
  adds the visit parent; plan 5a adds the pin rule for hidden ends), `AccountDeletionService.java`,
  `app/src/routes/privacy/+page.svelte`, `app/src/routes/settings/+page.svelte` (export), and
  `app/src/lib/components/PhotoViewer.svelte`.
- **Wave 2: plan 5b and plan 5c together, after both wave-1 plans have merged.** 5b needs 5a's
  `HikeAccess` and its shared-hike page. 5c needs plan 4's visits and 5a's feed. 5c's Task 9 (reactions
  and comments on a visit) waits for 5b to merge.
- Within a plan the tasks are in order. Server tasks come first in each plan, so a second agent can start
  the app tasks once the task that refreshes `server/openapi.json` is in.

**Migration numbers follow merge order.** Flyway refuses a lower number after a higher one has run. The
numbers above assume the merge order 4, 5a, 5b, 5c. If the order changes, renumber the later plan's file
before it merges (as release 1 had to: see the memory note "migration numbering clash"), and change
nothing else.

**Deploy order for plan 4:** the site first, then the server. The server fills its landmark table from a
file the site publishes, as it does for routes, and the automatic server deploy fetches that file from
the live site. On 2026-12-24 that order mattered for `routes-index.json`: a server deployed before the
site would have retired the new routes.

## Gap list

Status is one of **live** (on `origin/main` and deployed), **branch** (built on `security-fixes` or
`photos`, not merged), **not built**.

### What a hike is now, and tracks

| Element of the design | Status | Where |
|---|---|---|
| `route_id` optional; `title`, `description`, `hide_ends`; track stats | live | `V8__track_and_hike_fields.sql`, `hike/HikeDtos.java` |
| Notes always private; `notes_visibility` ignored | live | V8 (`update hike set notes_visibility = 'PRIVATE'`) |
| New hikes shared with Friends by default; a Settings choice | live | `app_user.default_hike_visibility`, `PATCH /api/v1/me`, Settings "Your hikes and notes" |
| Full track to R2, simplified line in PostGIS, every My-tracks track backed up | live | `track/`, `/api/v1/tracks`, `app/src/lib/tracks/sync.ts` |
| Save a recording as a hike; "Add as a hike" for a GPX | live | `app/src/routes/tracks/+page.svelte`, `tracks/save-recording.ts` |
| `hide_ends` default worked out on the phone (300 m rule) | live | `app/src/lib/tracks/hide-ends.ts` (`hideEndsDefault`) |
| `hide_ends` on for every hike unless turned off | branch | `security-fixes`, `V12__hide_ends_on.sql` (V20 after renumbering) |
| Upload sizes are signed | branch | `security-fixes` 58a1c52, `photos` 1971443 (`MediaStore.signPut(key, type, contentLength, ttl)`) |
| **The server trims the line before anyone but the owner gets it** | **not built** | No endpoint gives a hike's line to another person. The phone already cuts the ends from its own hike summary: `tracks/hide-ends.ts` (`trimEnds`, `HIDDEN_END_M = 300`). Plan 5a |
| **The line is joined only when `track.user_id = hike.user_id`** | **not built** | `hike.track_id` has no foreign key (V8); `HikeService.validate` refuses a track that is someone else's at write time, but a hike may arrive before its track. Plan 5a Task 1, plan 4 Task 4 |
| A hike with no track shows its route's line | not built | Plan 5a (the app draws it from its own route lines) |
| "Free up space" for confirmed local copies | not built | Parked: nothing in the app removes a local copy, so nothing is at risk |

### Photos

| Element | Status | Where |
|---|---|---|
| Photo on a hike: record, description, taken-at, pin; prepared and stripped on the device; queue; Wi-Fi only | branch | `photos`: `server/.../photo/`, `app/src/lib/photos/` |
| Signed viewing links for people who may see the hike | branch, **switched off** | `photo/PhotoAccess.java`: owner only while `kaapspoor.photos.shared` is false. Plan 5a turns it on |
| Photos pinned inside a hidden end lose their pin for others | not built | `photo.pin_along_m` is stored for it; nothing reads it. Plan 5a Task 3 |
| The server checks an uploaded file is a JPEG | not built | Photos review M3, left "until plan 5". Plan 5a Task 4 |
| Photos on a place visit | not built | `photo.hike_id` is `not null`. Plan 4 Task 6 |
| Profile picture | not built | People show as initials (`PersonRow.svelte`). Plan 5c |
| Photo export (zip); deletion and the daily sweep | branch | `photos/export.ts`, `media/MediaSweep.java` |

### Places and "been here"

| Element | Status | Where |
|---|---|---|
| Stable place ids in the landmark files | not built | 0 of 622 landmarks in `data/landmarks-*.json` carry an `id`. Six slugs clash inside a region (Cape Town: Judas Peak, Grootkop, Cape Point, Newlands Spring; Winelands: Bain's Kloof Pass, Du Toitskloof Pass). Plan 4 Task 1 |
| A place table on the server | not built | Plan 4 Task 2 |
| Ticked from a track (50 m, 100 m for peaks and viewpoints) | not built | Plan 4 Task 4. The phone's hike summary already lists "Landmarks passed" (`hike/summary.ts`, `passed`), for show only |
| Ticked by hand, with date, description, photos | not built | Plan 4 Tasks 3, 6, 9 |
| A visit follows its hike's visibility | not built | Plan 4 Task 5 (the rule), plan 5c Task 5 (shown to others) |

### Friends

| Element | Status | Where |
|---|---|---|
| Name search, the opt-in, invite links and QR, requests, remove | live | `friends/`, `/friends`, `/f` |
| A picture in search results | not built | Plan 5c |
| Strangers see your name, picture and your Everyone hikes on your profile | not built | Plan 5c |

### Seeing friends' hikes, reacting, commenting

| Element | Status | Where |
|---|---|---|
| The one rule for who may see what | live | `friends/Relations.java` (`canSee`) |
| A Friends page of friends' finished hikes, paged | not built | `/friends` manages people only. Plan 5a |
| Opening a friend's hike: line, photos pinned, description, review | not built | Plan 5a |
| By-hand visits in that list | not built | Plan 5c Tasks 5 and 8 |
| Reactions ("well done") | not built | Plan 5b |
| Comments | not built | Plan 5b |
| A dot on Friends for new requests | live | `MapToolbar.svelte` (`incomingCount`) |
| A dot on a hike for new reactions or comments | not built | Plan 5b |

### Profile, report and block, deleting and exporting

| Element | Status | Where |
|---|---|---|
| Profile page with hikes, places by area and stats | not built | Plan 5c |
| Block, the list in Settings, undo | live | `friends/BlockService.java`, Settings |
| Report a person or a review; email; admin list; hide | live | `moderation/` |
| Report a hike with no review, a photo, a comment, a visit | not built | `ContentReportService`: "That can't be reported yet." Hike and photo: plan 5a. Comment: 5b. Visit: 5c |
| Reviews stay public on route pages whatever the hike's visibility | live | `review/RouteReviewService.java`. Nothing to build. Plan 5a shows the review on the shared hike; plan 5c links a review's author to their profile |
| Account deletion covers tracks, friendships, requests, blocks, invites | live | `AccountDeletionService.java` |
| ... and photos | branch | `removePhotos` |
| ... and visits, reactions, comments, the profile picture | not built | Each plan extends it for its own tables |
| Export: hikes with tracks (GPX) | live | `journal/io.ts` |
| Export: photos | branch | `photos/export.ts` |
| Export: visits | not built | Plan 4 Task 10 |
| Privacy policy says friends see shared hikes and their photos | not built | The page says "From a later update" and, on `photos`, "For now only you can see them". Plan 5a Task 11 |

## The parked items, each decided

| Item | Checked against the code | Decision |
|---|---|---|
| Unsigned upload size | Fixed on the unmerged branches: uploads are signed with their length and each account has a cap | Closed. Plan 5c's picture upload uses the same signed size |
| Zombie tombstone on a second phone | No written description of the case was found in the repo or the review files. Today a pulled tombstone removes the local copy (`tracks/sync.ts`, the two `s.deleted` branches) | **Stays parked** until someone can reproduce it. Plan 4 pins the same case for visits with two tests, so the new entity cannot repeat it |
| Downloads on mobile data | Uploads have "Upload photos on Wi-Fi only" (branch). Map downloads ask first on mobile data (`RegionPackRow.svelte`). Nothing limits photo downloads | **Stays parked.** Plans 5a to 5c load thumbnails (about 40 KB) in lists and a full photo only when opened, so no setting is needed yet |
| The privacy policy's "your notes" wording | The page says notes are private but never says the description is what friends read | **Plan 5a Task 11** |
| A kept invite link survives sign-out on a shared browser | True: `forgetKeptInvite` is called only by `deleteAccount`, not `signOut` (`account/session.ts`). The link stays in `localStorage` for up to 7 days | **Plan 5a Task 5.** It matters once a friend can see hikes |
| No daily limit on sending friend requests | True: only the cap of 20 waiting (`FriendService.MAX_WAITING`); `RateLimits` has no entry for requests | **Plan 5a Task 5** |
| Hyphenated names in search | True: a word starts only at the start of the name or after a space (`PeopleSearchService`), so `pierre` does not find "Jean-Pierre" | **Plan 5a Task 5** |
| Photos review M4 (moving onto Wi-Fi isn't noticed) and M5 (sweep race) | Both still as the review describes | **Stay parked**: they belong to photos' own follow-ups, not to the remainder of this design |

## Decided by the owner (2026-12-24)

The owner agreed with all eighteen recommendations on 2026-12-24 ("agree with all the
recommendations"). Each plan records its own under "Decided by the owner (2026-12-24)" and names
the tasks that carry it out. All of them:

**Plan 4, been here**
1. Only landmarks can be ticked (622 today): not the 62 parks, gardens and reserves, and not the 29
   landmarks of kind `trailhead`.
2. No badges: a quiet tick on the card and counts by area.
3. "Passed" is within 50 m of the line, and 100 m for peaks and viewpoints.
4. A by-hand tick takes as many photos as one hike (20 on the free limit), in the same 500 MB.
5. A new by-hand tick is shared with whoever the person's hike default says; nobody else sees any
   place until plan 5c ships.

**Plan 5a, friends' hikes**
6. Hidden ends are 300 m in a straight line, on the server as on the phone (the rule the hike
   summary has used since 2026-12-24). This replaces the design's "about 200 m", and the privacy
   policy's "200 metres" changes to "about 300 metres" in plan 5a Task 11.
   *Changed the same day:* on the server the 300 m is the least that is hidden, inside a wider area
   that is not centred on the end ([hidden zones](../specs/2026-12-24-hidden-zones-design.md), migration V25). The phone's own summary
   still cuts at 300 m.
7. The Friends page has two tabs, "Hikes" and "People".
8. A photo taken inside a hidden end is shown to friends without its pin; it is not held back.
9. The list is 20 a page, newest finished first, friends only; a stranger's Everyone hike is
   reached from their profile.

**Plan 5b, reactions and comments**
10. Only friends can say "well done" or comment, on an Everyone hike too.
11. A block removes each one's comments and reactions on the other's hikes, for everyone, and they
    do not come back on unblock.
12. A comment can be edited at any time by its author, and is then marked "edited".
13. The wording is a button "Well done", and "Sam and 2 others said well done".

**Plan 5c, profile and pictures**
14. Every finished hike counts as a hike; distance and climb add up only hikes with a track, and
    are labelled "recorded".
15. A profile opens for any signed-in, verified member who isn't blocked either way; never for a
    signed-out visitor.
16. Signed-out readers of route-page reviews see initials, not pictures.
17. A profile shows other people each place and how many times, not the dates.
18. A picture is reported through "Report" on the profile; an admin can remove the picture alone.

## Open, for the owner

None. The owner agreed with every recommendation on 2026-12-24; they are recorded above as decisions.
