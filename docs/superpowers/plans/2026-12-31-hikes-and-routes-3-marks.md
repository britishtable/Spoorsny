# Hikes and Routes to follow, plan 3: where a hike starts and ends can be moved

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task, with a reviewer after each task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hike keeps its whole recording and two marks on it; its line, distance, climb and time are of the part between them, the hiker can move either mark later, and what lies outside is never sent to anyone else.

**Architecture:** A mark is an instant. The phone holds the whole recording, shows and measures only the part, and sends the account the part's line with the two marks; the server keeps that line in the one column everything others see is made from, so hide zones, pictures, figures and places follow it. The marks carry their own time of change, so neither an edit made elsewhere nor an app that knows nothing of marks can undo them.

**Tech Stack:** Spring Boot 3.5, Java 21, PostgreSQL + PostGIS, Flyway, Testcontainers; SvelteKit, Svelte 5, TypeScript, MapLibre GL, IndexedDB (fake-indexeddb in tests), Vitest, Playwright, openapi-typescript.

**Spec:** `docs/superpowers/specs/2026-12-30-hikes-and-routes-to-follow-design.md`. A survey of the code as it stood at `5c323ed0`, with file and line references and the traps, is at `.superpowers/sdd/plan-3-survey.md` (git-ignored; read its section 0 before any task).

## Global Constraints

- Branch `hike-marks` (from `hikes-merge`). Nothing is pushed, deployed or run against the live database by any task. Task 9 only writes the steps.
- In code the stretch between the marks is the **part**. `marks` already means waypoints, and `figuresMark` how well figures were measured.
- The word "track" appears in nothing a hiker reads, the server's error messages included. "GPX" stays on Import GPX and Export GPX.
- Sentence case, the app's palette, the system typeface, no tab bar, no new colours. The full time, start to end, leads; moving time is a breakdown.
- Hidden ends stay off by default, and the setting works as it does now, on the part.
- `V34` is not edited. The new migration is `V35__a_hike_has_a_part_of_its_recording.sql`.
- `moveOf`, `CASES` in `library/fixtures.ts` and `server/src/test/resources/moving-rule/cases.json` do not change.
- Sync rules that stay: the later `updatedAt` wins; a tombstone always wins; a record from the server never drops points a phone holds; times are compared as times, to the millisecond.
- A day is the South African day (`saDate`, `Africa/Johannesburg`).
- After an API change: `./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true` from `server/`, then `npm run gen:api` from `app/`, both results committed.
- Server tests need Docker: `./mvnw test -Dtest=A,B` from `server/`; `./mvnw verify` where a task says so. App: `npm test -- <file>`, `npm test` and `npm run check` from `app/`.
- Playwright only where a task says so, one run at a time, `--workers=2`, built by Playwright (never `E2E_REUSE=1`).
- Never `git stash`. Do not touch `app/android/app/capacitor.build.gradle`, `app/android/capacitor.settings.gradle` or the untracked folders at the root.
- Commit messages are one plain sentence saying what is now true, as in `git log`. No Co-Authored-By trailer.

## Rulings made while planning

1. **A mark is an instant, in ms, or null for the recording's own end.** An index moves when points are simplified and a distance moves when it is measured again; an instant survives both, and the hike's own start and finish are instants. A point is in the part when `from <= time <= to`. If wrong: a line without times cannot be trimmed. An imported line without times, or with times that go back, has no button.
2. **The cut fails closed.** Everything up to the last point before `from` goes, and everything from the first point after `to`, whatever the order of times. If wrong: a line with a clock fault shows less than it should, never more.
3. **The phone cuts, and the server keeps the part's line and the two marks.** The server's line has no times, so the server could cut only by reading the points file from storage on each save. If wrong: a build that knows of marks and cuts wrongly would send too much; one function (`cutTo`) does all cutting, and it is tested on what the account is sent. This departs from the spec's words "the server cuts before it hides ends"; the order holds, since zones are made on the line already cut.
4. **An app that knows nothing of marks cannot undo them.** A write whose line says nothing of a part leaves the stored line, part, figures, start and finish as they are, and the rest of the write is taken. The whole file stays reachable only by its owner's signed link, as now. If wrong: such an app shows its owner the old figures until updated.
5. **The marks have their own last write.** `movedAt` decides between two sets of marks, apart from the hike's `updatedAt`. The part, its line, times, box, four figures, and the hike's start and finish go together. If wrong: two phones that moved both ends offline keep only the later pair, not one end from each.
6. **Another part has its own figures, whatever their mark**, as another file has. The mark is compared only within the same file and part. If wrong: a part measured on a phone without terrain shows a rougher climb until a phone with it puts it right.
7. **Moving a mark moves the hike's start or finish**, only on the side that moved; back at the recording's end, it is the recording's first or last time. If wrong: a hike whose Start was tapped before the first fix loses those minutes once its start has been moved and put back.
8. **A hike's time is start to finish everywhere.** The list takes it from the hike, as the page does. For a hike with a part the server gives others finish minus start and ignores the time in the summary. If wrong: a list row changes by the minutes before the first fix.
9. **The view every page reads is the part; only code that stores, uploads, measures again or exports data sees the whole**, and the two have different types. If wrong: a reader that needed the whole shows too little, which is seen, and leaks nothing.
10. **A summary says which part it was made for.** Where it is another, the shape, profile and places passed are made again from the points here, or left out where they are not here. Places passed outside the part go for good, and so does one whose time was hidden. If wrong: a hiker who widens the part again does not get those places back.
11. **Hide zones follow the marks.** The trigger works on the stored line, so the zones are at the part's ends. Nothing changes in it. If wrong: none known; Task 2 tests it.
12. **"Been here" is worked out again on the server** from the part at each save, as for any changed line; a place ticked or unticked by hand stays so. If wrong: a place visited only outside the part is no longer ticked by that hike.
13. **Photo pins are worked out again on the phone**: from the photo's time, else from its old pin if that is on the part, else none. The server also sends others no pin more than 50 m from the stored line of a hike with a part. If wrong: a photo with no time loses its pin for good when cut off.
14. **Export GPX and Follow again give the part; Download my data gives the whole recording with its marks**, as version 5, so that an app from before refuses the file rather than showing the whole as the hike. If wrong: a file from the new app cannot be read by an old one.
15. **V35 only adds columns.** V34 has been tried and rehearsed as it is, and both sides are tested on its cases; editing it would mean doing that again. If wrong: one more short migration.
16. **The split hike is joined by the phone, once, after the move, and not in SQL.** The end mark needs a time on each point, which the database has not got; SQL could only give the whole line, showing the way home, or none. Phones that moved under plan 2 and phones that did not come to the same step. The ids stay: the hiker's hike takes the recording's file. If wrong: an account whose owner never opens the new app keeps two hikes, as now.
17. **`lineRemoved` names its file** (`removedFileId`); without it the server does as now. No button is added for removing a line; `removeLine` also takes the shape, profile and part away and keeps the figures and the time. If wrong: nothing a hiker can reach today.

## Review Focus

1. A trim made offline on one phone while the title is changed on another: both are kept, and others get the cut line. (Task 4, `a trim made offline outlives a title changed on another phone`)
2. An app from before, or a tab left open, saves the hike with the whole line after a trim: nothing outside the part comes back. (Task 2, `anAppThatKnowsNothingOfPartsCannotBringTheWholeLineBack`)
3. The map's heights are read again after a trim: every point outside the marks is still on the phone. (Task 3, `heights read again after a trim keep every point outside it`)
4. A trim made while the file waits to go up again: others stop seeing the old line at the next sync, not when the file has gone. (Task 4, `a trim is sent though the file waits to go up`)
5. A summary made before the trim, on a phone without the points: neither the page nor a shared picture draws the old shape. (Task 3, `a summary of another part gives no shape where the points are not here`)

---

### Task 1: The part of a line, as pure functions

Everything else rests on one cut, so it is written and proved alone.

**Files:**
- Create: `app/src/lib/tracks/part.ts`, `app/src/lib/tracks/part.test.ts`
- Modify: `app/src/lib/data/types.ts`

**Interfaces:**
- Consumes: `TrackPt` = `[lon, lat, height | null, ms | null]` from `$lib/tracks/gpx`; `measure` from `$lib/tracks/measure`; `haversineM` from `$lib/map/snap`.
- Produces, in `data/types.ts`:

```ts
/** Where on its recording a hike starts and ends, in ms. Null: at the recording's own end. */
export interface PartEnds { from: number | null; to: number | null }
/** `movedAt`: when the hiker set them (ms), which alone decides between two sets. */
export interface LinePart extends PartEnds { movedAt: number }
// HikeLine gains:
/** The part of its recording that is the hike. Absent: all of it, and never said otherwise. startedAt, endedAt and bbox are the part's. */
part?: LinePart;
/** The marks were moved, and the account has not said that it has them. This phone's own. */
partWaiting?: true;
```

- Produces, in `tracks/part.ts`:

```ts
export interface Cuttable { segments: TrackPt[][]; mapHeights?: (number | null)[][] }
/** The same object when nothing is cut; the same arrays each time for the same segments and ends. */
export function cutTo<T extends Cuttable>(t: T, part: PartEnds | null | undefined): T;
export function samePart(a: PartEnds | null | undefined, b: PartEnds | null | undefined): boolean; // absent equals both null
/** At least three points, each with a time, none before the last. */
export function canMovePart(segments: TrackPt[][]): boolean;
/** The recording's points in one list, for the two handles. */
export interface Place { at: [number, number]; time: number; alongM: number }
export function placesOf(segments: TrackPt[][]): Place[];
/** Marks at these places; null at the recording's own first and last. */
export function endsAt(places: Place[], first: number, last: number): PartEnds;
/** The places the marks are at: the first in the part and the last. */
export function placesAt(places: Place[], part: PartEnds | null | undefined): { first: number; last: number };
/** The place nearest `at`; of those within 30 m of the nearest, the one closest to `now` along the recording. */
export function placeNear(places: Place[], at: [number, number], now: number): number;
```

- [ ] **Step 1: Tests first, failing.** In `part.test.ts`, on this line:

```ts
const T0 = Date.parse('2026-12-01T06:00:00Z');
const min = (n: number) => T0 + n * 60_000;
const pt = (n: number): TrackPt => [18.4 + n * 0.001, -33.95, 100 + n, min(n)];
const line = { segments: [[pt(0), pt(1), pt(2)], [pt(5), pt(6), pt(7)]], mapHeights: [[1, 2, 3], [4, 5, 6]] };
```

  - `keeps the points from one mark to the other, with their heights`: `cutTo(line, { from: min(1), to: min(6) })` has `segments` `[[pt(1), pt(2)], [pt(5), pt(6)]]` and `mapHeights` `[[2, 3], [4, 5]]`.
  - `a mark between two points keeps only what is inside it`: `to: min(6) + 30_000` ends at `pt(6)`; `from: min(1) - 1` starts at `pt(1)`.
  - `a stretch left with one point goes, with its heights`: `{ from: null, to: min(5) }` gives `segments` `[[pt(0), pt(1), pt(2)]]` and `mapHeights` `[[1, 2, 3]]`.
  - `with no marks it is the very same line`: `cutTo(line, undefined)`, `cutTo(line, null)` and `cutTo(line, { from: null, to: null })` are all `toBe(line)`.
  - `cut twice the same, it is measured once`: two calls with equal marks give `segments` that are `toBe` each other.
  - `times that go back never let a later point in`: segments `[[pt(0), pt(1), pt(9), pt(2), pt(3)]]` with `to: min(3)` give `[[pt(0), pt(1)]]`; with `from: min(2)`, `to: null` on `[[pt(3), pt(1), pt(4), pt(5)]]` give `[[pt(4), pt(5)]]`.
  - `is offered only where every point has a time and none goes back`: true for `line.segments`; false with one time null, with times that go back, and for two points.
  - `marks at the recording's own ends are none`: `endsAt(placesOf(line.segments), 0, 5)` is `{ from: null, to: null }`; `(1, 4)` is `{ from: min(1), to: min(6) }`; and `placesAt` of that is `{ first: 1, last: 4 }`.
  - `on a way out and back, the nearest place is the one on the leg the handle is on`: out over `pt(0)…pt(5)`, back over the same places at minutes 6 to 11; `placeNear(places, [18.402, -33.95], 9)` is 9 and with `now` 1 it is 2.
- [ ] **Step 2:** `npm test -- src/lib/tracks/part.test.ts`. Expected: fails, `part.ts` cannot be found.
- [ ] **Step 3: Implement.** `cutTo` finds the last point (over all segments in order) with a time before `from`, and the first with a time after `to`, and keeps what lies between. A point with no time stays when it is between. Segments left with fewer than two points go. `alongM` counts along the segments only, not the gaps. Cuts are kept in a `WeakMap` by `segments`, the last ends only.
- [ ] **Step 4:** the same command passes; `npm run check` passes.
- [ ] **Step 5: Commit:** "The part of a line between two times is cut in one place, and lets nothing outside it through".

### Task 2: The account keeps the marks, and others get only the part

**Files:**
- Create: `server/src/main/resources/db/migration/V35__a_hike_has_a_part_of_its_recording.sql`, `server/src/test/java/za/kaapspoor/server/hike/HikePartApiTest.java`
- Modify: `S/hike/HikeDtos.java`, `Hike.java`, `HikeService.java`, `HikeOpenApi.java`, `SharedHikeService.java`, `S/account/AccountDeletionService.java` (`S` = `server/src/main/java/za/kaapspoor/server`)
- Modify: `server/openapi.json`, `app/src/lib/api/schema.d.ts` (both generated)

**Interfaces:**
- Produces, in `HikeDtos.java`; `HikeLineWrite` and `HikeLine` each gain a last field `LinePart part` (nullable; on `HikeLine` always present):

```java
/** Where on its recording the hike starts and ends; null is the recording's own end. Both null: the whole of it again. */
public record LinePart(Instant from, Instant to, @NotNull Instant movedAt) {}
```

  `HikeWrite` gains `UUID removedFileId`: with `lineRemoved`, the line goes only if it is this file.
- Produces, in V35:

```sql
alter table hike
    add column part_from timestamptz,
    add column part_to timestamptz,
    add column part_moved_at timestamptz,
    add constraint hike_part_whole check (part_moved_at is not null or (part_from is null and part_to is null)),
    add constraint hike_part_order check (part_from < part_to),
    add constraint hike_line_in_part check (line_started_at >= part_from and line_ended_at <= part_to);
```

  (A comparison with null passes a check, which is what is wanted: a mark that is null bounds nothing.)
- The rule, for a write that is not a deletion, with `movedAt` = the earlier of the write's and the server's clock, in ms. **The bundle** is the line, its times and box, the part, the four figures, and the hike's `startedAt` and `finishedAt`:

| Stored hike | Write's line | Bundle |
|---|---|---|
| no line, or another file | any that is taken today | given, the part with it (null clears it) |
| same file, no part | no part | as today |
| same file | a later `movedAt`, or the first | given, whatever the figures' mark, **also from an older write** |
| same file | the same `movedAt` | a newer write: as today, figures by mark. An older one: as today, better figures only |
| same file, has a part | an earlier `movedAt`, or no part | stays; the rest of the write is taken |
| has a part | no line at all | stays |
| any | `lineRemoved` | line and part go; start and finish stay as the write has them |

- 400 when: `part.movedAt` is missing; `from` is not before `to`; the line's or the hike's start is before `from`; the line's end or the hike's finish is after `to`. Message: "A hike's line must be inside the part of its recording that is the hike."
- Others' time: `WHOLE_FIGURES` takes `summary.actual.elapsedS` only when `h.part_moved_at is null`. Others' pins: in `PHOTOS`, after the owner's `true` and the null-line `false`, `when h.part_moved_at is not null and not ST_DWithin(p.pin, h.line, 50) then false`.

- [ ] **Step 1: Tests first, failing.** `HikePartApiTest`, with `HikeApiTest`'s set-up and its way of putting the file in storage. The walk: `run(0, 0, 3000, 0, 50)` from 06:00Z to 09:00Z on 2026-12-01; its part: `run(0, 0, 2000, 0, 50)`, `to` 08:00Z, `movedAt` 10:00Z; whole figures 3000 m, 200 m, 9000 s, mark 103; the part's 2000 m, 150 m, 6000 s, mark 3.
  - `aPartIsKeptWithItsLineAndFiguresWhateverTheirMark`: put whole, then the part; the answer has `line.part.to` `2026-12-01T08:00:00Z`, `line.part.from` null, `distanceM` 2000, `figuresMark` 3, `finishedAt` 08:00Z.
  - `anAppThatKnowsNothingOfPartsCannotBringTheWholeLineBack`: then a newer write, title "Changed", with the whole line, whole figures and no part: title "Changed", everything of the bundle as in the test before. The same with no `line`, 3000 m and `finishedAt` 09:00Z.
  - `aLaterMoveIsTakenFromAnOlderWrite` and `anEarlierMoveDoesNotUndoALaterOne`: `updatedAt` and `movedAt` in opposite orders; the later `movedAt` wins, the title is the later `updatedAt`'s, and the revision goes up.
  - `theWholeComesBackWhenBothMarksAreTakenOff`: `from` and `to` null with a later `movedAt` gives 3000 m and a finish of 09:00Z.
  - `aMoveFromAClockThatIsFastIsTakenAsNow`: `movedAt` a day ahead is answered as the test clock's now, and a move a minute later wins.
  - `aLineOrFinishOutsideItsPartIs400`: each case named above, five of them.
  - `anotherFileBringsItsOwnPartOrNone`, `aLineRemovedOrAHikeDeletedHasNoPart`, `lineRemovedTakesOnlyTheFileItNames` (another id: the line stays; the right id, or none: it goes).
  - `nothingOutsideThePartIsSentToOthers(boolean hideEnds)`, parameterised: a friend reads the hike, the feed, the profile and `without-ends` where it applies: no point east of `at(2000, 0)` by more than 1 m in line or bbox; `durationS` 7200 though the summary says `elapsedS` 10800; with ends shown `distanceM` 2000; with ends hidden, no point within 300 m of `at(2000, 0)`.
  - `aPhotoOutsideThePartHasNoPinForOthers`: pins at `at(1000, 0)` and `at(2500, 0)`; the friend gets the first only, the owner both.
  - `theZonesAreAtTheMarks`: with ends hidden, the end zone covers `at(2000, 0)` and not `at(3000, 0)`.
  - `aPlacePassedOnlyOutsideThePartIsTickedNoMore`: landmarks at `at(1000, 0)` and `at(2800, 0)`; both ticked before the trim, one after; one unticked by hand stays unticked.
  - `theMapPictureOfTheWholeIsGone`: `mapPictureCurrent` is false after the trim and the old picture is 404 for a friend.
  - `onlyTheOwnerGetsTheWholeFile`: the file link is 404 for a friend after the trim.
  - `anAccountDeletedLeavesNoPart`: the three columns are null.
- [ ] **Step 2:** `./mvnw test -Dtest=HikePartApiTest`. Expected: does not compile, then fails on the missing `part`.
- [ ] **Step 3: Implement.** The bundle's fate is decided once, by one method that `upsert` and `olderWrite` both ask:

```java
enum Bundle { GIVEN, AS_BEFORE, STAYS }
private static Bundle bundleOf(Hike stored, HikeWrite w, Instant now)
```

  `Hike.apply` must not write `startedAt`/`finishedAt` on `STAYS`. `takeLine` takes the part, `removeLine` and `scrub` clear it. In `writeLine`'s update nothing changes: the trigger makes the zones on the line given. The columns that hold the part must be flushed in the same update as `line_started_at` and `line_ended_at`, or the check fails. `removeLines` in `AccountDeletionService` nulls the three columns.
- [ ] **Step 4:** Update the snapshot and `schema.d.ts` (Global Constraints). `./mvnw test -Dtest=HikePartApiTest,HikeApiTest,HikeLinesMigrationTest,SharedHikeApiTest,OpenApiSnapshotTest` passes, then `./mvnw verify`. In `app/`, `npm run check` passes.
- [ ] **Step 5: Commit:** "The account keeps where a hike starts and ends on its recording, and nobody else is sent what lies outside".

### Task 3: On the phone a hike is the part, and its recording stays whole

**Files:**
- Create: `app/src/lib/hike/move-part.ts`, `app/src/lib/hike/move-part.test.ts`, `app/src/lib/hike/share-picture.test.ts`, `app/src/lib/library/line-actions.test.ts`
- Modify: `app/src/lib/tracks/store.ts`, `app/src/lib/tracks/save-recording.ts` (`savedAs`), `app/src/lib/journal/store.ts` (`updateHike`, `removeLine`), `app/src/lib/hike/summary.ts`, `summary-view.ts`, `share-picture.ts`, `change-hike.ts`, `app/src/lib/library/list.ts`, `app/src/lib/journal/io.ts`, `export-all.ts`, `app/src/lib/sync/figures.ts`, `hike-line.ts`, `app/src/routes/hike/+page.svelte`, `HikeActions.svelte`, `app/src/lib/components/TrackButton.svelte` (only if its note is of a saved hike)
- Test: the other `*.test.ts` beside each

**Interfaces:**
- Consumes: Task 1's `cutTo`, `samePart`, `PartEnds`, `LinePart`, `HikeLine.part`, `HikeLine.partWaiting`.
- Produces, in `tracks/store.ts`:

```ts
// SavedTrack gains `part?: LinePart`.
/** A line with every point it has: what is stored, uploaded, measured from and exported as data. Its times, box and figures are the part's. */
export interface WholeLine extends SavedTrack { whole: true }
export const wholeLines: Readable<WholeLine[]>;
export const wholeLine: (id: string) => WholeLine | undefined;
/** What a whole line's part measures. */
export const measureLine: (t: WholeLine) => Measured;
export async function applyLine(id: string, fn: (current: WholeLine) => WholeLine | undefined): Promise<WholeLine | undefined>;
```

  `trackRecords`, `savedTracks` and `linesOf` keep their names and `SavedTrack[]`, and hold the part. They have no `whole`, so TypeScript refuses one where a line is written.
- Produces, in `hike/move-part.ts`:

```ts
/** Moves where a hike starts and ends. Throws LockedHikeError, NotOnThisPhoneError, NothingLeftError (under two points). */
export async function movePart(hikeId: string, ends: PartEnds): Promise<void>;
/** The fields a hike has for this part of the points given: line, figures, startedAt, finishedAt. Pure; `movePart`, Task 5 and Task 6 write what it says. */
export function partFields(hike: Hike & { line: HikeLine }, points: Points, part: LinePart):
  Pick<Hike, 'line' | 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn' | 'startedAt' | 'finishedAt'> | null; // null: under two points
```

- Produces, in `hike/summary.ts` and `summary-view.ts`: `HikeSummary` and `MeasuredSummary` gain `part?: PartEnds`, and

```ts
/** The hike's summary for the part it is now; made again from `track` (the part) or, where that is null, without shape, profile and places passed. The very same one when it is of this part. */
export function summaryNow(hike: Hike, track: TrackTimes | null): MeasuredSummary | null;
```

- `updateHike`'s patch may hold `startedAt`.

- [ ] **Step 1: Tests first, failing.** On a recording of twelve points, one a minute from `T0`, 100 m apart, heights 100 to 210:
  - `move-part.test.ts`: `the line, distance, climb and time become those of the part` (after `movePart(id, { from: null, to: min(7) })`: `savedTracks` has 8 points; `distanceM`, `ascentM` and `movingS` equal `measure` of those 8 points alone; `finishedAt` is `min(7)` as ISO, `startedAt` as it was; `line.endedAt` is `min(7)`; `line.partWaiting` true; `pending` true). `the recording keeps every point` (`pointsHere` and the stored points have 12). `moved back out, it is the whole again` (12 points, `part` `{ from: null, to: null }`, `finishedAt` `min(11)`). `a move is later than the last, by a clock that is behind` (`movedAt` one more than the stored). `one point is not a hike, and nothing changes`. `signed out of its account it is not moved`.
  - `tracks/store.test.ts`: `heights read again after a trim keep every point outside it` (for `giveHeights` beside a recording, `giveHeights` into an import, and `rereadHeights`: 12 points stored after each, 8 shown, figures those of the 8). `with no part, the line shown has the very points kept`.
  - `figures.test.ts`: `figures put right are the part's`.
  - `summary-view.test.ts`: `the shape, profile and places passed are of the part` (places at minutes 3, 9 and null leave the one at 3; `elapsedS` 420). `a summary of another part gives no shape where the points are not here` (`shape` `[]`, `profile` null, `passed` `[]`, `routeLine` kept for a route and null for a hike on none). `a summary of this part is left as it is` (`toBe`). `hiding the ends of a part keeps which part it is of`.
  - `share-picture.test.ts`: `a picture draws nothing outside the part`.
  - `save-recording.test.ts`: `a recording whose hike was trimmed is not saved twice`.
  - `list.test.ts`: `a hike's time is from its start to its finish`; a hike with neither takes its line's.
  - `io.test.ts`: `the file has the whole recording and its marks, and reads back the same` (version 5, 12 points, `line.part`); `a part that makes no sense is refused with its hike, and never read as the whole`; versions 1 to 4 read as before; the tests that say `toBe(4)` say 5 for a new file.
  - `line-actions.test.ts`: `Export GPX and Follow again give the part`.
  - `journal/store.test.ts`: `a hike whose line is removed keeps no shape, profile or part of it`.
  - `hike-actions.test.ts`: the note reads "The GPX file has this hike's part of the recording, where it starts and ends included, and its times." for a hike with a mark, and as now for one without.
- [ ] **Step 2:** `npm test -- src/lib/hike src/lib/tracks src/lib/journal src/lib/library src/lib/sync/figures.test.ts src/routes/hike`. Expected: the new tests fail (no `move-part.ts`, no `wholeLines`), the rest pass.
- [ ] **Step 3: Implement.** `viewOf` makes the whole; the part is made from it once and kept with it. `applyLine` and everything in survey trap 1 works on `wholeLines` and measures with `measureLine`; `withLine` redoes the summary from the part. `savedAs` compares with `timesOf(points.segments)` where the points are here, else with the line's. `movePart` writes through `updateHike` in one write, then the summary (`summaryNow`), then each photo of the hike: `pinFor(part, takenAtMs, old pin)`, written only when it differs. A photo that cannot be written is logged and does not undo the move. The page, the picture and `change-hike.ts` read the summary through `summaryNow`.
- [ ] **Step 4:** the same command, then `npm test` and `npm run check`, pass. Search `measure(` and `segments:` under `lib/` and `routes/` and confirm that no writer takes a `SavedTrack`.
- [ ] **Step 5: Commit:** "A hike shows and measures only its part of the recording, and the phone keeps the rest".

### Task 4: The marks sync

**Files:**
- Modify: `app/src/lib/sync/sync.ts`, `fake-account.ts`, `app/src/lib/data/types.ts`, `app/src/lib/journal/store.ts`, `app/src/lib/journal/io.ts` (`lessOwn`)
- Test: `app/src/lib/sync/sync.test.ts`, `two-devices.test.ts`

**Interfaces:**
- Consumes: Task 2's API (`line.part: { from?, to?, movedAt } | null` with ISO instants, `removedFileId`), Task 3's `movePart(hikeId, ends)` and `partFields`.
- Produces: `Hike.removedFile?: string` (this phone's own, set by `removeLine` to the line's `fileId`, sent as `removedFileId`). `fakeAccount` follows the table in Task 2 exactly. Task 4's builder is given that table with the brief.
- Rules on the phone:
  - `lineToWrite` sends the part's line, simplified, and `part` wherever `line.part` is set. With `partWaiting` it is sent though `uploaded` is false, unless `refused` is `LINE_TAKEN`: the account needs no file for a line it has, and says no line where it has none.
  - `fromServer` keeps this phone's bundle (line, times, box, part, figures, `startedAt`, `finishedAt`) and sets `pending`, only when it is the same file, `partWaiting` is set, `movedAt` is later than theirs, and the ends differ. Otherwise theirs is taken and `partWaiting` goes. With equal ends theirs is taken, `movedAt` with it: that is how a fast clock settles.
  - Figures are this phone's own only for the same file **and** the same part.
  - `heard` drops `partWaiting` only when the current part is the one sent.

- [ ] **Step 1: Tests first, failing.**
  - `sync.test.ts`: `what the account is sent of a trimmed hike has no point outside its part` (every coordinate of `line.line`, the box, both times and the figures); `a trim is sent though the file waits to go up` (`uploaded: false`, held as `too-many`: the PUT has the part, the answer clears `partWaiting`, `uploaded` stays false); `a trim of a line the account has not got waits with its file`; `the file sent up is the whole recording`; `a trim from a fast clock is sent once` (`movedAt` a day ahead: a second run sends nothing); `moved again while it was being sent, it goes again`; `a line removed names its file`.
  - `two-devices.test.ts`: `a trim made offline outlives a title changed on another phone` (A trims offline; B titles it later and syncs; A, then B, sync: both have B's title and A's part, the account's line has 8 points); `the later of two trims is on both, with its figures`; `a phone that gets a trimmed hike has the whole recording and shows the part` (12 points in `pointsHere`, 8 shown, same figures); `an app that says nothing of parts changes the title and not the line` (put straight to the fake account, then both sync); `figures put right on a phone with terrain are the part's on both`.
- [ ] **Step 2:** `npm test -- src/lib/sync`. Expected: the new tests fail; the account is sent no `part`.
- [ ] **Step 3: Implement** as above. `partWaiting` and `removedFile` go in `lessOwn`.
- [ ] **Step 4:** `npm test`, `npm run check`.
- [ ] **Step 5: Commit:** "Where a hike starts and ends goes to the account and to the hiker's other phones, and no other edit undoes it".

### Task 5: "Ended earlier" sets the end mark

**Files:**
- Modify: `app/src/lib/hike/session.svelte.ts` (`finish`), `app/src/lib/hike/recording.ts`, `app/src/lib/tracks/save-recording.ts`, `app/src/lib/components/EndHikeSheet.svelte`
- Test: `session.test.ts`, `recording.test.ts`, `save-recording.test.ts`, `EndHikeSheet.native.test.ts`

**Interfaces:**
- Consumes: `cutTo(t, ends)` from `$lib/tracks/part`; `partFields(hike, points, part)` from `$lib/hike/move-part`; `Finish.at?: string` (ISO).
- Produces: `fileRecording(hikeId, open)` where `open` gains `at?: string`; `SaveRecordingInput` gains `endAt?: number` (ms); `withoutLine(hike, track, { at, locked }: { at: number | null; locked: boolean })`, same answers, `'apart'` now only when locked or when fewer than two points are at or before `at`.

- [ ] **Step 1: Tests first, failing.**
  - `save-recording.test.ts`: replace `a hike said to have ended earlier is saved without a line…` with `a hike said to have ended earlier has its recording, and ends on it there`: a hike whose `startedAt` is the epoch (set the journal's clock), fixes at 1, 60, 120 and 180 s after it, `at` 90 s. One hike; `finishedAt` at 90 s; `line.part` `{ from: null, to: 90_000 }`, `line.endedAt` 60 s; 2 points shown, 4 kept; the recorder is empty; visibility as answered.
  - `ended earlier than its second point, its recording is a hike of its own as before`: `at` 30 s. The hike has no line, and the recording is a second, `PRIVATE` hike.
  - `said to have ended after its last point, it has no mark`: `at` 300 s: no `part`, `finishedAt` at 300 s.
  - `session.test.ts`: `one that ended earlier and cannot be filed is still going, and keeps its recording`; `the hike's summary is of the part`.
  - `recording.test.ts`: `withoutLine` for each case above.
  - `EndHikeSheet.native.test.ts`: `says where the line ends when the hike ended before now`: "The line ends where the hike did. The rest of the recording is kept, and only you can see it." Signed out, or with nothing to keep, today's `NO_LINE.apart` sentence.
- [ ] **Step 2:** `npm test -- src/lib/hike src/lib/tracks/save-recording.test.ts src/lib/components`. Expected: those fail; two hikes are made.
- [ ] **Step 3: Implement.** The early `finishHike` in `finish()` stays only for the `'apart'` case. The part is written in the same `updateHike` as the line; `movedAt` is now.
- [ ] **Step 4:** `npm test`, `npm run check`.
- [ ] **Step 5: Commit:** "A hike said to have ended earlier keeps its recording, and ends on it there".

### Task 6: Hikes split before are joined

**Files:**
- Create: `app/src/lib/library/join.ts`, `join.test.ts`
- Modify: `app/src/lib/library/rule.ts` (`pairs` takes plain values, exported), `app/src/lib/library/start.ts`, `app/src/lib/sync/sync.ts` (`runOnce`)
- Test: `rule.test.ts` (unchanged and passing), `two-devices.test.ts`

**Interfaces:**
- Consumes: `partFields` (Task 3), `summaryNow`, `applyServerHike`, `updateHike`, `deleteHike`, `getMeta`/`setMeta`.
- Produces:

```ts
// rule.ts
export interface Span { id: string; start: number; end: number; day: string | null }
export function pairs(hikes: Span[], recordings: Span[]): Pairing[]; // the same rule: 60 s shared, same South African day, nearest starts first, each once
// join.ts
export interface Join { hikeId: string; madeId: string; part: LinePart }
/** Pure. What to join of these hikes, whose points are here. */
export function joinsOf(hikes: Hike[], points: ReadonlyMap<string, Points>, withPhotos: ReadonlySet<string>): Join[];
/** Once for `me` (null: hikes on no account), and only when told that all is heard. True when something waits to be sent. */
export async function joinSplitHikes(me: string | null): Promise<boolean>;
```

- **Which hikes.** The hiker's own: live, finished, `line` null, no `lineRemoved`, `distanceM` null, no shape in its summary. The recording's: live, `id === line.fileId`, `source` recorded, points here, and untouched (`PRIVATE`, no notes, description, review or photos). Both owned by `me`. Touched, or points not here: both are left.
- **The part.** `to` is the hike's finish when the recording runs past it, else null. `from` is the hike's start when the recording began before it, else null. `movedAt` is the hike's finish in ms: the same on every phone, and before any move of the hiker's own. Under two points left: not joined.
- **The order.** The hike takes the line, and the made hike is left without one (as `settleTwins` leaves it), in one transaction. The made hike is deleted only once the account has answered with the line on the other, or at once for `me` null: deleted sooner, the account would delete the file. Its ids wait in the meta key `joinedAway:<me or none>`. The step is done when `joined:<me or none>` is set, in the transaction that joins.
- **When.** For an account: in `runOnce`, after a run that heard everything and failed in nothing; then a push, then the step again, which now deletes the made hikes whose line was taken, and a push of those. What fails waits for the next run. For no account: in `startLibrary`, after the move.

- [ ] **Step 1: Tests first, failing.**
  - `join.test.ts`: `a hike and its recording split by "ended earlier" are one, and the line ends where the hike did` (hike 06:00 to 08:00, recording 06:00 to 09:30: `to` 08:00, `from` null, `movedAt` 08:00); `a recording begun before the hike starts where the hike did`; `one the hiker wrote in, shared or put a photo on is left`; `a hike that had a line, or has figures of one, is given none`; `a hike logged by hand is given none`; `the points not here, both are left`; `done once: a hike made apart later stays apart`; `closed halfway, it is finished the next time`.
  - `two-devices.test.ts`: `two phones, one moved before and one not, end with the same one hike` (the pair in both; each syncs twice; both and the account have the hiker's hike alone, under its own id, with the recording's `fileId`; the file is still in storage; the account's line has no point after 08:00); `an end the hiker moved on one phone is not put back by the other's join`.
- [ ] **Step 2:** `npm test -- src/lib/library src/lib/sync/two-devices.test.ts`. Expected: fails, no `join.ts`.
- [ ] **Step 3: Implement.** `library()` calls the generalised `pairs` with what it passed before.
- [ ] **Step 4:** `npm test`, `npm run check`; `git diff --stat` shows `fixtures.ts` and `cases.json` unchanged.
- [ ] **Step 5: Commit:** "A hike split from its recording by ending earlier is one hike again, and its line ends where it did".

### Task 7: Move start or end, on the hike's page

**Files:**
- Create: `app/src/routes/hike/MovePart.svelte`, `app/src/routes/hike/move-part-form.test.ts`, `app/src/lib/components/PartGraph.svelte`, `app/src/lib/components/PartGraph.test.ts`
- Modify: `app/src/routes/hike/HikeActions.svelte`, `app/src/lib/components/LocatorMap.svelte`, `app/src/routes/hike/hike-actions.test.ts`

**Interfaces:**
- Consumes: `wholeLine(id): WholeLine | undefined`; `placesOf`, `endsAt`, `placesAt`, `placeNear`, `canMovePart`, `cutTo`; `measure`; `movePart(hikeId, ends)`; `summaryChips`' way of writing a distance, climb and time.
- Produces:
  - `PartGraph.svelte` props: `{ places: Place[]; heights: (number | null)[]; first: number; last: number; onmove: (first: number, last: number) => void }`.
  - `LocatorMap.svelte` new props: `handles?: { id: 'start' | 'end'; at: [number, number] }[]`, `onhandle?: (id: 'start' | 'end', at: [number, number]) => void`. Without them nothing changes.
  - `MovePart.svelte` props: `{ hike: Hike; line: WholeLine; onclose: () => void }`. `HikeActions`' `form` gains `'part'`.

- **What the hiker sees.** A button "Move start or end" beside Edit. The form: "Drag the two handles to where your hike started and ended. What is outside them is kept, and only you can see it."; the map, with the whole recording as the quiet line (`lines.route`) and the part over it (`lines.track`); the height graph, with what is outside the handles faded, or a plain bar where there are no heights; Distance, Climb, Time; Save and Cancel.
- **The handles.** Two `role="slider"` buttons named "Start" and "End", at least 44 px to touch, `aria-valuetext` such as "10:42, 3.1 km along". Left and right move a minute earlier and later, Page Down and Page Up ten, Home and End as far as they go. They never cross: at least two points stay between them. The map's handles follow the graph's and are hidden from screen readers, which have the sliders.
- **The figures** are `measure(cutTo(line, ends))` and finish minus start by `partFields`' rule: the very ones that are saved. Measured at most every 150 ms while a handle moves, and once when it stops.
- **No button** for a hike under way, a locked one, one with no line, or where `canMovePart` is false. Disabled while the points download.

- [ ] **Step 1: Tests first, failing.**
  - `PartGraph.test.ts`: `two sliders say where they are`; `the arrows move a minute, Page Down ten back and Page Up ten on, End to the end`; `the handles never cross`; `a drag moves the nearer handle and no other`; `with no heights it is a bar with the same handles`.
  - `move-part-form.test.ts`: `the figures follow the handle, and are those saved` (End to minute 7 of Task 3's recording: the three figures equal the page's after Save); `Cancel leaves the hike as it was`; `Save is off until a handle has moved`; `one that could not be saved says so and stays open` ("Couldn't move the start or end. Try again."); `opened again, the handles are at the marks and the rest of the recording is there`.
  - `hike-actions.test.ts`: `Move start or end is offered for a line with times, and not signed out, under way or without them`; `closing it gives the focus back`; `nothing here says track`.
- [ ] **Step 2:** `npm test -- src/routes/hike src/lib/components/PartGraph.test.ts`. Expected: fails, no such components.
- [ ] **Step 3: Implement.** Read `RouteProfile.svelte` for the graph's look and its scale functions, and change nothing in it. A map handle dropped goes to `placeNear(places, at, first or last)`.
- [ ] **Step 4:** `npm test`, `npm run check`.
- [ ] **Step 5: Commit:** "Where a hike starts and ends can be moved on its page, with the figures changing as it moves".

### Task 8: In the browser, and the words

**Files:**
- Create: `app/e2e/move-part.spec.ts`
- Modify: `app/e2e/share-picture.spec.ts`, `app/e2e/helpers.ts` (`keepLines` passes `part`), `app/src/routes/privacy/+page.svelte`, and any page or help text found below

**Interfaces:**
- Consumes: `keepLines(page, lines, hikes)`, `stored(page, 'walks' | 'points')`, `signedIn(page, answer)`; the button "Move start or end", the sliders "Start" and "End", the button "Save".

- [ ] **Step 1: Tests, failing where the words or the wiring are not there.** A recording of 121 points, one a minute from 2026-12-01T06:00Z, up Platteklip Gorge.
  - `the end of a hike is moved, and its line, figures and time are of what is left`, tagged `@core`: signed in; open the hike; Move start or end; on End press Page Down three times; the time shown goes from "2 h" to "1 h 30"; Save; the page says 1 h 30 and a shorter distance; the PUT has `part.to` `2026-12-01T07:30:00.000Z` and as last point the recording's at 07:30; after a reload the same; `stored(page, 'points')` still has 121 points; the Hikes list says the same time.
  - `a handle is dragged on the graph and on the map` (viewport 390 by 844, touch).
  - `a hike split from its recording by an earlier build is one`: a hike with no line, and the recording's, before the join; one row in Hikes.
  - In `share-picture.spec.ts`: `a picture of a trimmed hike draws nothing outside it`: the summary is of the whole and the line has a part; no `lineTo` for the outside.
- [ ] **Step 2:** `npx playwright test e2e/move-part.spec.ts e2e/share-picture.spec.ts --workers=2`. Fix what fails.
- [ ] **Step 3: Words.** Privacy, "The lines of your hikes": add "You can move where a hike starts and ends. The rest of the recording is kept on your account, and only you can get it." and move the page's date. Search `app/src` for "whole line", "separate hike", "ended earlier" and "track", and put right what is no longer true.
- [ ] **Step 4:** `npx playwright test e2e/move-part.spec.ts e2e/share-picture.spec.ts e2e/hike-page.spec.ts e2e/hike-summary.spec.ts e2e/finish-hike.spec.ts e2e/hikes.spec.ts e2e/photos.spec.ts --workers=2`, then `npm run test:core -- --workers=2`, `npm test`, `npm run check`.
- [ ] **Step 5: Commit:** "Moving the end of a hike is tried in the browser, and the privacy page says what is kept".

### Task 9: The trial and the runbook know V35

If V34 is on the live database by the time this is built, stop and say so: the trial then goes from 34, and its V34 checks do not apply.

**Files:**
- Modify: `server/scripts/trial-migration.sh`, `rehearse-trial.sh`, `trial-before.sql`, `trial-after.sql`, `trial-seed.sql`, `docs/runbooks/hikes-merge-release.md`

**Interfaces:**
- Consumes: V35's `part_from`, `part_to`, `part_moved_at`.
- Produces: `to=35` with `from=33`; seven checks, the seventh "7. no hike has a mark yet: V35 only made room for them"; one more count before: "shared hikes that will show others a line once their owner's phone has joined them to their recording".

- [ ] **Step 1: The rehearsal first, failing.** In `rehearse-trial.sh`: "it stands at V35, not V33"; the new count is 1 (seed one: a `FRIENDS` hike from 06:00 to 08:00 with no line, and that person's recording of the same day from 06:00 to 09:30); and `can_say_no 7 "update hike set part_moved_at = now() where title = 'With friends'"`.
- [ ] **Step 2:** `server/scripts/rehearse-trial.sh`. Expected: refused, "the newest migration in this checkout is V35, and this script knows only V34".
- [ ] **Step 3: Implement.** The count in SQL is the rule of `pairs`: finished, no line, started and finished known, 60 s shared, the day in `Africa/Johannesburg`. It counts and changes nothing. Checks 1 to 6 stay as they are.
- [ ] **Step 4:** the rehearsal ends with "The rehearsal went as it should."
- [ ] **Step 5: The runbook.** Everywhere it names V34 as the last, or expects `34`, it names V35 and `35` (the survey, section 10, lists the lines); "six checks" is seven. "Going back" still says 33. A stop after the trial: if the new count is not 0, the owner is shown the number and says yes before the site goes out. "What to look at" gains: move a hike's end on the phone, see the new end as a friend on the website, and see the whole recording again under Move start or end. The site and the phone go out after the server, as now: the old server would drop the marks without a word.
- [ ] **Step 6:** `./mvnw verify` from `server/`, once more on the finished branch.
- [ ] **Step 7: Commit:** "The trial and the release steps know that a hike has marks on its recording".
