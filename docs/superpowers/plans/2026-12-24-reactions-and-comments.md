# Reactions and comments — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A friend can say "well done" on a hike and comment on it. The hike's owner sees a dot when there is something new, can answer, and can delete any comment on their hike. Comments can be reported, and a block removes them.

**Architecture:** Two plain server tables, `reaction` and `comment`, behind endpoints that need signal: they are not part of the offline sync. Each row names its target by type and id, as `content_report` does, so that visits can take reactions and comments later without a new table (plan 5c switches that on). Every read and write goes through `HikeAccess.canView` from plan 5a, plus one more condition: the person is a friend of the hike's owner, or is the owner. "New since you last looked" is one timestamp on the hike.

**Work happens on branch `reactions-comments` in its own worktree** (`superpowers:using-git-worktrees`), cut from `main` after plans 4 and 5a have merged. Index and gap list: `2026-12-24-accounts-friends-photos-remaining-index.md`.

**Overlap with plan 5c (`profile`, built at the same time):** `server/openapi.json` and `app/src/lib/api/schema.d.ts` (regenerate after rebasing); `friends/FriendDtos.java` (5c adds a picture link to `Person`); `AccountDeletionService.java`; `ContentReportService.java`; the privacy page; `app/src/routes/friends/+page.svelte`. 5c's Task 9 mounts this plan's two components on a visit, and waits for this plan to merge.

**Builder's calls, for the owner to check:**
- **A comment that is deleted is gone**, not shown as "deleted". An edited one says "edited".
- **The owner can comment on their own hike** (to answer), and cannot say well done on it.
- **A hike holds at most 200 comments**, and one person can post 30 comments an hour. Both are there so that nobody can bury a hike.
- **If a friendship ends, what was already said stays**, under the person's name. They can no longer add to it, and can still delete their own.
- **What you don't see:** comments and reactions by anyone you have blocked, or who blocked you, are left out for you and not counted.
- **No names of strangers leak through a hike:** everyone who may react or comment is a friend of the hike's owner, but not necessarily of the reader. The reader sees their display name, as they would in search.
- **Notices are a dot and a short list, in the app only**, as the design says. No email, no push.

## As built (2026-12-24)

Where the build differs from the tasks below:

- The migration is **V26**; V25 was already live.
- A comment carries the **day** it was written (`date`), not a time, and shows "14 July 2026", not a clock time. News has no `latestAt`; it is only in order. Nobody but the owner of a hike is told a time finer than the day.
- A deleted account's comments are deleted, so a comment always has a person; there is no "Former member" and no null `person`.
- `people` on a hike's reactions leaves the reader out; `mine` says it for them.
- **Joined with plan 5c (2026-12-25):** everyone who said something comes with their picture; news on your hikes gives `people` in place of `names`; friends in common are always 0 there; and a name leads to a profile only for a friend or yourself.
- Every read and write needs a verified account, asked before anything about the hike. A hike that isn't finished, or that the reader has reported, answers 404 too.
- Writes hold the lock that blocks, friendships, account deletion and hike edits already take, rather than one on the hike row.
- `Comments` takes `target` and `onblocked` only.
- Added: `GET /api/v1/me/reactions-and-comments`, so "Export my data" holds what a person wrote.

Changed by the owner on 2026-12-24, after the first build. These replace what decision 1 and the tasks say:

- What was said on a hike, and by whom, is shown only to its owner and the owner's friends, on an Everyone hike too. Anyone else who can open the hike gets the same 403 whether anything was said or not, and the page shows no section and no count.
- A report of a comment keeps the comment's text as it was (`content_report.reported_text`) until the report is closed or either account is deleted.
- A comment an admin hid is still shown to its author, marked "Hidden by Spoorsny. Only you can see it." They can delete it, not edit it: an admin who shows it again should be showing what they looked at.
- Every confirmation of a block says that what each said on the other's hikes is removed for good.

## Decided by the owner (2026-12-24)

The owner agreed with each of these on 2026-12-24 ("agree with all the recommendations"). The tasks carry them out.

1. **Only friends of a hike's owner can say "well done" or comment**, on an Everyone hike too. A stranger can read an Everyone hike and what was said on it, and can add nothing. (Tasks 1, 2)
2. **A block removes what each of the two said on the other's hikes, for everyone**: comments and reactions both. None of it comes back on unblock. (Task 3)
3. **A comment can be edited at any time by its author**, and then says "edited". (Task 2)
4. **The wording is a button "Well done", and under it "Sam and 2 others said well done".** One kind of reaction; the table has a `kind` column for more later. (Tasks 1, 6)

## Open, for the owner

None. The owner agreed with every recommendation on 2026-12-24; they are recorded above as decisions.

**Tech Stack:** Spring Boot 3 + Flyway + Postgres, `NamedParameterJdbcTemplate`, the existing `RateLimits`; SvelteKit + openapi-fetch; Vitest; Playwright; Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-21-accounts-friends-photos-design.md` (part of plan 5 in its Build order; sections "Seeing friends' hikes, reacting, commenting" and "Report and block").

## Global Constraints

- Who may **read** a hike's reactions and comments: whoever may see the hike (`HikeAccess.canView`). Who may **add** one: a person who may see the hike **and** is a friend of its owner; and, for comments only, the owner. The account must be verified (`Verification`), as for friend requests. Not allowed to see is **404** with the words of an unknown hike; allowed to see but not to add is **403** `"Only friends can do that."`
- One reaction per person per hike. Reacting twice is not an error.
- A comment is 1 to **1,000** characters, counted as code points after trimming, and may not be only whitespace.
- A comment's author can edit or delete it. The hike's owner can delete any comment on the hike. Nobody else can do either: **404**.
- A block removes both people's reactions and comments on each other's hikes, in the same transaction as the block.
- Comments and reactions are deleted with their hike (when it becomes a tombstone), with their author's account, and with the owner's account.
- A block, a removed friendship and a deleted comment are silent: nobody is told.
- Reactions and comments need signal. With none, the section says so and the rest of the page works.
- UI colours come only from the fynbos palette tokens in `app/src/app.css` and the page classes. No new colours.
- Never add a `Co-Authored-By` trailer to commits. Pushing `main` deploys the site and the server and runs V25 on the live database: ask the owner first.
- Server tests: `./mvnw test -Dtest=<Class>` from `server/` (Docker Desktop running, `JAVA_HOME` at JDK 21). App tests: `npm test -- <path>` and `npm run check` from `app/`. Playwright only with `--workers=2`.

## Review Focus

1. **Two taps on "Well done", or a tap on each of two phones.** One reaction, no error. Test in Task 1 (`concurrentReactionsMakeOneRow`).
2. **A comment written, then the friendship ends, the hike goes to Just me, or one blocks the other, before Send.** Each gets the right answer and nothing is stored. Tests in Task 2.
3. **Text that tries something.** A comment of `<script>`, of 1,000 emoji (each one code point, several bytes), of right-to-left override characters, of only spaces. It is stored and shown as text, or refused with a plain sentence. Tests in Tasks 2 and 6.
4. **The dot.** It shows for what other people did since the owner last looked, never for the owner's own comments, and never for a person the owner has since blocked. Tests in Task 4.
5. **A blocked person learns nothing.** Their comment goes; their next attempt gets the same 404 as a hike that no longer exists. Test in Task 3.

---

### Task 1: Well done

**Files:**
- Create: `server/src/main/resources/db/migration/V25__reactions_and_comments.sql`
- Create: `server/src/main/java/za/kaapspoor/server/social/` with `SocialDtos.java`, `SocialAccess.java`, `ReactionService.java`, `HikeSocialController.java`, `SocialOpenApi.java`
- Modify: `server/src/main/java/za/kaapspoor/server/web/RateLimits.java`, `server/src/test/java/za/kaapspoor/server/TestData.java`
- Test: `server/src/test/java/za/kaapspoor/server/social/ReactionApiTest.java`

**Interfaces:**
- Migration V25 (the whole plan's schema):
  ```sql
  create table reaction (
      id uuid primary key, user_id uuid not null references app_user (id),
      target_type text not null check (target_type in ('HIKE', 'VISIT')),
      target_id uuid not null, target_user_id uuid not null references app_user (id),
      kind text not null default 'WELL_DONE' check (kind in ('WELL_DONE')),
      created_at timestamptz not null,
      unique (user_id, target_type, target_id));
  create index reaction_target_idx on reaction (target_type, target_id);
  create index reaction_target_user_idx on reaction (target_user_id, created_at);
  create table comment (
      id uuid primary key, user_id uuid not null references app_user (id),
      target_type text not null check (target_type in ('HIKE', 'VISIT')),
      target_id uuid not null, target_user_id uuid not null references app_user (id),
      body text not null, created_at timestamptz not null, edited_at timestamptz, hidden_at timestamptz);
  create index comment_target_idx on comment (target_type, target_id, created_at);
  create index comment_target_user_idx on comment (target_user_id, created_at);
  create index comment_user_idx on comment (user_id);
  alter table hike add column activity_seen_at timestamptz;
  ```
- `SocialAccess` (`@Component`): `Target requireReadable(UUID viewer, TargetType type, UUID id)` (404 when `HikeAccess.canView` says no; `VISIT` → 400 `"That can't be done yet."` until plan 5c), and `void requireFriendOrOwner(UUID viewer, Target t, boolean ownerAllowed)` (403; and 403 `"Verify your email address first."` for an unverified account). `Target` carries the owner's id.
- Produces, under `/api/v1/hikes/{id}`:
  - `PUT /reaction` → 204, `DELETE /reaction` → 204. Both are idempotent. The owner → 400 `"You can't say well done on your own hike."`
  - `GET /reactions` → `Reactions(int count, boolean mine, List<Person> people)`: at most 50 people, friends of the reader first, then by name. `count` and `people` leave out anyone blocked either way with the reader, and hidden or deleted accounts.
- `RateLimits.Limit.REACTION_ACCOUNT(120, Duration.ofHours(1))` → 429 `"That's a lot of reactions. Try again in a while."`

- [ ] **Step 1: Write failing tests** (A owns a finished Friends hike; B is A's friend; C is a stranger; D is another friend of A):
  - `aFriendSaysWellDoneAndItCounts`; `twiceIsOneRow`; `takingItBackRemovesIt`, and twice is fine.
  - `aStrangerOnAnEveryoneHikeIs403`; `aStrangerOnAFriendsHikeIs404`; `theOwnerIs400`; `anUnverifiedFriendIs403`.
  - `anUnfinishedOrDeletedOrHiddenHikeIs404`.
  - `concurrentReactionsMakeOneRow`: two threads, 20 rounds, never a 500.
  - `theListLeavesOutPeopleBlockedWithTheReader`: D has blocked B → B sees a count of 0 for D's reaction, A sees 1.
  - `mineIsTrueOnlyForTheReadersOwn`.
  - `RateLimitApiTest.reactionsAreLimited`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=ReactionApiTest,RateLimitApiTest` and expect a compile FAIL.
- [ ] **Step 3:** Implement. The insert is `on conflict do nothing`.
- [ ] **Step 4:** Run the tests and expect PASS.
- [ ] **Step 5:** Commit: `Say well done on a friend's hike`.

### Task 2: Comments

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/social/CommentService.java`, `CommentController.java`
- Modify: `SocialDtos.java`, `HikeSocialController.java`, `SocialOpenApi.java`, `RateLimits.java`
- Test: `server/src/test/java/za/kaapspoor/server/social/CommentApiTest.java`

**Interfaces:**
- Produces:
  ```java
  public record CommentWrite(String body) {}
  public record Comment(UUID id, Person person, String body, Instant createdAt, boolean edited, boolean mine, boolean canDelete) {}
  ```
  - `GET /api/v1/hikes/{id}/comments` → `List<Comment>`, oldest first, at most 200. Leaves out hidden comments, comments the reader reported, and comments by anyone blocked either way with the reader or whose account is hidden. A deleted author shows as "Former member" with no id.
  - `POST /api/v1/hikes/{id}/comments` → `Comment` (201).
  - `PATCH /api/v1/comments/{id}` → `Comment` (author only; sets `edited_at`). `DELETE /api/v1/comments/{id}` → 204 (the author, or the hike's owner). Anyone else, or an unknown id → 404 `"We couldn't find that comment."` Editing still needs the right to see the hike; deleting your own does not.
- Messages: empty → 400 `"Write something first."`; over 1,000 → 400 `"A comment can be at most 1,000 characters."`; the 201st on a hike → 409 `"This hike has as many comments as it can hold."`
- `RateLimits.Limit.COMMENT_ACCOUNT(30, Duration.ofHours(1))` → 429 `"That's a lot of comments. Try again in a while."`
- The body is stored as written after trimming and after removing the characters `DisplayNames` already refuses in names (control and direction-override characters); line breaks are kept. It is never treated as HTML anywhere.

- [ ] **Step 1: Write failing tests:**
  - `aFriendCommentsAndTheOwnerAnswers`, listed oldest first with `mine` and `canDelete` right for each reader.
  - `aStrangerOnAnEveryoneHikeIs403`; `notVisibleIs404`; `anUnverifiedFriendIs403`.
  - `emptyAndSpacesOnlyAre400`; `aThousandEmojiAreAccepted`; `aThousandAndOneCharactersAre400`; `directionOverridesAreRemoved`; `aScriptTagIsStoredAsText`.
  - `theAuthorEditsAndItSaysEdited`; `someoneElseCannotEdit` (404); `theOwnerCannotEditAnothersComment` (404).
  - `theAuthorDeletesTheirOwn`; `theOwnerDeletesAnyComment`; `aThirdFriendCannotDelete` (404).
  - `afterTheFriendshipEndsTheCommentStaysAndTheyCanDeleteButNotAdd`.
  - `afterTheHikeGoesToJustMeEveryCallIs404ForOthers`, and the comments are there again for A.
  - `commentsOfPeopleBlockedWithTheReaderAreLeftOut`.
  - `theTwoHundredAndFirstIs409`; `RateLimitApiTest.commentsAreLimited`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=CommentApiTest,RateLimitApiTest` and expect FAIL.
- [ ] **Step 3:** Implement. The 200 limit is counted under a lock on the hike row.
- [ ] **Step 4:** Run the tests and expect PASS.
- [ ] **Step 5:** Commit: `Comment on a friend's hike; the owner can answer and can delete`.

### Task 3: Blocks, deleted hikes and deleted accounts

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/friends/BlockService.java`, `server/src/main/java/za/kaapspoor/server/hike/HikeService.java`, `server/src/main/java/za/kaapspoor/server/account/AccountDeletionService.java`
- Create: `server/src/main/java/za/kaapspoor/server/social/SocialCleanup.java`
- Test: `server/src/test/java/za/kaapspoor/server/social/SocialCleanupApiTest.java`, `server/src/test/java/za/kaapspoor/server/account/AccountDeletionApiTest.java`

**Interfaces:**
- `SocialCleanup`: `betweenBlocked(UUID a, UUID b)` deletes each one's reactions and comments on the other's targets (by `user_id` and `target_user_id`); `ofTarget(TargetType type, UUID id)`; `ofUser(UUID userId)` deletes what the user wrote and what was written on the user's targets.
- Called from: `BlockService` in the block's transaction; `HikeService.upsert` when a live hike becomes a tombstone (beside the photo call); `AccountDeletionService.delete`, before any hike row goes, whatever `removeContributions` says, and from `removeHikesAndReports` (the claimed-account path).

- [ ] **Step 1: Write failing tests:**
  - `aBlockRemovesBothPeoplesWordsOnEachOthersHikes`, and leaves their words on a third person's hike.
  - `unblockingBringsNothingBack`.
  - `theBlockedPersonsNextCommentGetsTheSame404AsAnUnknownHike`.
  - `deletingAHikeRemovesItsReactionsAndComments`.
  - `accountDeletionRemovesWhatTheyWroteAndWhatWasWrittenOnTheirHikes`, with `removeContributions` false and a reviewed hike kept.
  - `claimingAnAccountWithCommentsWorks`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=SocialCleanupApiTest,AccountDeletionApiTest,BlockApiTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and expect PASS.
- [ ] **Step 5:** Commit: `A block, a deleted hike and a deleted account take their reactions and comments`.

### Task 4: Counts in the list, and what's new on your hikes

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/hike/SharedHikeDtos.java`, `SharedHikeService.java`
- Create: `server/src/main/java/za/kaapspoor/server/social/ActivityService.java`, `ActivityController.java`
- Test: `server/src/test/java/za/kaapspoor/server/hike/FriendsHikesApiTest.java`, `server/src/test/java/za/kaapspoor/server/social/ActivityApiTest.java`

**Interfaces:**
- `FriendHike` gains `int reactionCount`, `int commentCount`, `boolean reacted`, counted for the reader (the leave-outs of Tasks 1 and 2).
- `GET /api/v1/activity` →
  ```java
  public record HikeNews(UUID hikeId, String title, String routeId, int newReactions, int newComments, Instant latestAt, List<String> names) {}
  ```
  a list, newest first, at most 50: the caller's live hikes on which someone else reacted or commented after `hike.activity_seen_at` (or ever, when that is null). `names` holds up to three display names, newest first. People blocked either way, hidden comments and the caller's own comments are never counted.
- `POST /api/v1/hikes/{id}/activity/seen` → 204: sets `activity_seen_at = now()`. The owner only; anyone else → 404.

- [ ] **Step 1: Write failing tests:**
  - `FriendsHikesApiTest.theListCarriesCountsAndWhetherIReacted`; `countsLeaveOutPeopleBlockedWithMe`.
  - `ActivityApiTest`: `aFriendsCommentShowsAsNews`; `myOwnAnswerIsNotNews`; `seenClearsItAndALaterCommentBringsItBack`; `aReactionTakenBackIsNoLongerNews`; `aBlockedPersonsCommentIsNotNews`; `aDeletedHikeIsNotListed`; `someoneElseCannotMarkMyHikeSeen` (404); `signedOutIs401`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=FriendsHikesApiTest,ActivityApiTest` and expect FAIL.
- [ ] **Step 3:** Implement. The list's counts come from one grouped query for the page's hike ids, not one per hike.
- [ ] **Step 4:** Run the tests and expect PASS.
- [ ] **Step 5:** Commit: `The friends list counts reactions and comments, and your hikes say what's new`.

### Task 5: Report a comment, and the published API

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/moderation/ContentReportService.java`, `AdminContentReportController.java`
- Modify: `server/openapi.json` (snapshot), `app/src/lib/api/schema.d.ts` (generated)
- Test: `server/src/test/java/za/kaapspoor/server/moderation/ContentReportApiTest.java`

**Interfaces:**
- `POST /api/v1/content-reports` accepts `COMMENT`: a comment the caller can read and did not write. Otherwise 404. The reporter no longer gets it in `GET …/comments`.
- Admin: `hide` sets `comment.hidden_at` (the comment then shows to nobody, its author included, and is not counted); `unhide` clears it. `AdminReport.excerpt` is the comment's body.
- `VISIT` still answers 400 `"That can't be reported yet."` (plan 5c).

- [ ] **Step 1: Write failing tests:** `reportACommentStoresEmailsAndHidesItFromTheReporter` (subject `Spoorsny report: ABUSE (COMMENT)`); `reportMyOwnCommentIs404`; `reportACommentOnAHikeICannotSeeIs404`; `hideACommentTakesItFromEveryoneAndFromTheCounts`; `unhideBringsItBack`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=ContentReportApiTest` and expect FAIL.
- [ ] **Step 3:** Implement. Then `./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true`, and `npm run gen:api` in `app/`.
- [ ] **Step 4:** Run `./mvnw verify` and expect every test to PASS. Run `npm run check` in `app/` and expect no errors.
- [ ] **Step 5:** Commit: `Report a comment; an admin can hide it`.

### Task 6: Well done and comments in the app

**Files:**
- Create: `app/src/lib/friends/social.ts`, `social.test.ts`
- Create: `app/src/lib/components/WellDone.svelte`, `WellDone.test.ts`, `app/src/lib/components/Comments.svelte`, `Comments.test.ts`
- Modify: `app/src/lib/friends/friends.ts` (`ReportTarget.type` gains `'COMMENT'`)

**Interfaces:**
- `social.ts`:
  ```ts
  export type SocialTarget = { type: 'HIKE'; id: string };            // plan 5c adds 'VISIT'
  export const COMMENT_MAX = 1000;
  export interface Reactions { count: number; mine: boolean; people: Person[] }
  export interface Comment { id: string; person: Person | null; body: string; createdAt: string; edited: boolean; mine: boolean; canDelete: boolean }
  export function loadReactions(t: SocialTarget): Promise<Reactions>;
  export function setReaction(t: SocialTarget, on: boolean): Promise<void>;
  export function loadComments(t: SocialTarget): Promise<Comment[]>;
  export function addComment(t: SocialTarget, body: string): Promise<Comment>;
  export function editComment(id: string, body: string): Promise<Comment>;
  export function deleteComment(id: string): Promise<void>;
  /** "Sam said well done" / "You and Sam said well done" / "Sam, Thandi and 2 others said well done"; '' at zero. */
  export function wellDoneLine(r: Reactions): string;
  export function countCodePoints(s: string): number;
  ```
  Errors are `FriendsError`s carrying the server's sentence, or the no-signal sentence.
- `WellDone` props: `{ target: SocialTarget; canReact: boolean }`. A button "Well done" with `aria-pressed`; it changes at once and goes back, with the message, if the server refuses. Under it `wellDoneLine`. With `canReact` false (your own hike, or not a friend) only the line shows.
- `Comments` props: `{ target: SocialTarget; canComment: boolean; ownerId: string }`. Heading "Comments". Each comment: the person's `PersonRow` (small), the text with line breaks kept and no HTML (`{body}` in a `white-space: pre-wrap` block, never `{@html}`), "14 July, 09:20" and "edited", and a "…" menu with "Edit" and "Delete" (your own), "Delete" (on your hike; confirm "Delete this comment? Sam won't be told."), "Report" and "Block" (someone else's; `ReportDialog` with target `COMMENT`). The box: "Write a comment", a counter from 900 of 1,000 by code points, "Send" disabled when empty. No comments: "No comments yet." With `canComment` false: "Only Sam's friends can comment." No signal: "Comments need signal." with "Try again"; what was typed is kept.

- [ ] **Step 1: Write failing tests:**
  - `social.test.ts`: `wellDoneLine` at 0, 1, mine only, mine + 1, 4; `countCodePoints('👍🏽👍🏽')` is 4; a server sentence becomes the error's message; no signal gives the usual sentence.
  - `WellDone.test.ts`: pressing sends and shows pressed at once; a refusal puts it back and shows why; `canReact` false shows no button.
  - `Comments.test.ts`: the menu's choices for each of mine, on-my-hike, someone else's; Send disabled when empty; the counter turns to `--ks-error` past 1,000 and Send is disabled; a sent comment appears and the box empties; a failed send keeps the text; Edit saves and shows "edited"; Delete asks first; reporting removes the comment from the list; `<b>x</b>` is shown as those seven characters.
- [ ] **Step 2:** Run `npm test -- src/lib/friends/social.test.ts src/lib/components/WellDone.test.ts src/lib/components/Comments.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test` and `npm run check`; expect PASS.
- [ ] **Step 5:** Commit: `Well done and comments, as components`.

### Task 7: Where they show, and the dot

**Files:**
- Modify: `app/src/routes/friends/hike/+page.svelte` (+ test), `app/src/routes/hike/+page.svelte` (+ `hike-summary.test.ts`), `app/src/lib/components/FriendHikeRow.svelte` (+ test), `app/src/routes/friends/+page.svelte` (+ test), `app/src/lib/components/MapToolbar.svelte` (+ test), `app/src/routes/+layout.svelte`
- Create: `app/src/lib/friends/news.ts`, `news.test.ts`

**Interfaces:**
- `news.ts`: `hikeNews: Readable<HikeNews[]>`, `newsCount: Readable<number>` (hikes with news), `refreshNews(): Promise<void>` (quiet on failure; called wherever `refreshFriends()` is, on the same once-a-minute rule), `markSeen(hikeId: string): Promise<void>`. Cleared on sign-out.
- A friend's hike (`/friends/hike`): `WellDone` under the figures, `Comments` at the foot. `canReact` and `canComment` are true when the person's relation is `FRIEND`; on `mine`, `canReact` false and `canComment` true.
- Your own hike (`/hike?id=`): a section "From your friends" with the same two components, shown when signed in and the hike is finished, on the account (`owner` set, not `pending`) and shared with Friends or Everyone. For a Just me hike: "Only you can see this hike." Opening the page with signal calls `markSeen`.
- `FriendHikeRow`: after the figures, "3 well done · 2 comments" (each part only above zero).
- Friends page, Hikes tab, above the list, when `hikeNews` has any: a group "On your hikes" with a row per hike: "Sam and Thandi commented on Skeleton Gorge" / "Sam said well done on Skeleton Gorge" / "3 new on Skeleton Gorge" (both kinds), each a link to `{base}/hike?id=`.
- `MapToolbar`: the Friends row's dot also shows for news, and its label reads, as it applies, "Friends, 2 new requests, news on 1 hike".

- [ ] **Step 1: Write failing tests:** `news.test.ts` (the count, quiet failure, cleared on sign-out, `markSeen` removes that hike at once); the friend's page mounts both with the right flags for a friend, a stranger on an Everyone hike, and `mine`; the own-hike page shows the section only in the stated case, shows the Just-me line, and calls `markSeen` once; the row's counts wording; the "On your hikes" rows' three wordings; the toolbar's label for requests only, news only, and both.
- [ ] **Step 2:** Run `npm test -- src/lib/friends src/routes/friends src/routes/hike src/lib/components/FriendHikeRow.test.ts src/lib/components/MapToolbar.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`, `npm run check` and `npm run build`; expect PASS.
- [ ] **Step 5:** Commit: `Reactions and comments on hikes, and a dot when there's something new on yours`.

### Task 8: The privacy policy, and the browser test

**Files:**
- Modify: `app/src/routes/privacy/+page.svelte` (+ its test)
- Create: `app/e2e/reactions-comments.spec.ts` (uses `app/e2e/friends-fixtures.ts` from plan 5a)

**Interfaces:**
- Privacy page:
  - Under "With an account", to what is stored, add: "The comments you write and the hikes you've said well done on."
  - A new section "Reactions and comments": "Your friends can say well done on a hike you've shared and comment on it, and you can on theirs. Everyone who can see that hike can read what was said, under each person's display name. You can edit or delete your own comments, and delete any comment on your own hike. If you block someone, what each of you said on the other's hikes is removed. You can report a comment; the person isn't told who reported it."
  - Under deletion: "Deleting your account removes your comments and reactions, and those on your hikes."
  - Under "Blocking and reporting", add "a comment" to what can be reported. Change the "Changes" date.
- `e2e/reactions-comments.spec.ts`, API answered by `page.route`:
  - `@core` **well done on a friend's hike, then a comment, both shown**: open the friend's hike, press "Well done" (pressed, "You said well done"), write "Lovely day for it", Send; the comment appears under the reader's name and the box is empty.
  - Not core: the owner's "…" menu on a friend's comment offers Delete; a 403 answer shows "Only friends can do that." and keeps the text.

- [ ] **Step 1:** Write the failing policy test (the heading "Reactions and comments"; contains "delete any comment on your own hike") and the spec.
- [ ] **Step 2:** Run `npm test -- src/routes/privacy` and `npx playwright test e2e/reactions-comments.spec.ts --workers=2`; expect FAIL, then implement the wording. Expect PASS.
- [ ] **Step 3:** Run `npm run test:core -- --workers=2` and expect PASS.
- [ ] **Step 4:** Commit: `The privacy policy covers reactions and comments; a browser test says well done`.

### Task 9: A live check, and the owner's yes

- [ ] **Step 1: Live check against a local stack** (Playwright, not the Chrome extension; server on Testcontainers Postgres with the in-memory media store, app on `npm run dev` with `VITE_API_BASE_URL` at it). Four contexts: A owns a finished Friends hike; B and D are A's friends; C is a stranger.
  1. B says well done and comments. A's menu shows the dot; Friends' Hikes tab says "B commented on …"; opening the hike clears the dot. A answers; B sees the answer; A's own answer raises no dot for A.
  2. D sees both comments and "B said well done". D blocks B: D now sees only A's answer and a count of 0; A still sees everything.
  3. A deletes B's comment: gone for all. B edits their second comment: it says "edited".
  4. A makes the hike Everyone: C can read the comments, sees no "Well done" button, and the box says only A's friends can comment.
  5. A blocks B: B's comments and reaction are gone for A and D; B's page for the hike says not available.
  6. D reports A's answer: it leaves D's list; the admin page shows the text; Hide removes it for B and A.
  7. With the network off in B's context, Send keeps the text and says comments need signal.
  8. Screenshots for the owner at phone width 390 and desktop, light and dark, and one at large text: a friend's hike with reactions and comments, the menus, the "On your hikes" group, your own hike's "From your friends".
- [ ] **Step 2:** Fix anything the check finds, each as its own commit with a test.
- [ ] **Step 3:** Run `./mvnw verify` in `server/`, and `npm test`, `npm run check`, `npm run build` and `npm run test:core -- --workers=2` in `app/`. Expect PASS.
- [ ] **Step 4:** Ask the owner, with the screenshots and the policy wording: "Reactions and comments are ready on the reactions-comments branch. May I merge to main and push? That deploys the site and the server and runs V25 on the live database." Wait for a yes.
