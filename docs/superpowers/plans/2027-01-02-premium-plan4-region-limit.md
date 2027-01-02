# Premium plan 4: the offline-region limit

**Goal:** a hiker without Premium keeps one region group on the phone; more is part of Premium; a map Premium no longer covers is paused, never deleted.

**Spec:** `docs/superpowers/specs/2026-12-24-premium-design.md`, sections "What the app does with no signal", "The offline-region limit", "The upgrade moments (in the app)", "Where nothing about premium ever appears". Exact sentences are there: use them verbatim.

**Architecture:** the server decides and the phone asks. The account's free region and its change date live on the server (columns exist since V28; `GET /me/premium` already returns `freeRegionGroup` and `freeRegionChangeFrom`). The phone keeps ONE stored decision, "which groups are paused", and rewrites it only at the moment a fresh answer arrives while no recording runs. Everything else reads that stored decision. No merging of choices between phones: the server takes the first and tells the second.

## Must never (a review finding outside these is a known limit)

1. A downloaded map is never deleted by anything in this plan. Pausing is "do not register the files".
2. Nothing about maps changes while a recording runs, or without a fresh answer from the server.
3. Start hike is never blocked, and nothing about Premium shows in hiking mode, first run or start-up.
4. With Premium OFF on the server, or with no answer ever heard, there is no limit at all.

## Failure list (each needs a test in the task that owns the code)

- No signal or server error after Premium ended: the stored decision is unchanged; maps work as before.
- Premium ends during a recording: the decision is rewritten only after the hike is saved.
- Signed out, then signed in to an account with another free region: the account's wins; the phone's other region is paused after the 7 days, files kept.
- Two phones choose different free regions at once: one UPDATE with its condition in the WHERE; the loser gets 409 and the account's choice.
- A pair (both Drakensberg halves, `groupOf`): one choice; either half may be downloaded.
- A hiker with several regions when the limit first applies to them (never premium): treated as a lapse at that first fresh answer: 7 days, then asked once which to keep.
- Clock set back or forward on the phone: the 7 days are counted from the server's `until`/ended time in the answer where it has one, else from the phone's time at the first fresh "not premium".

## Global constraints

- Words: sentence case, system typeface, no word "track", "phone" in the app and "device" on the website by the existing helper. No timers, no second prompt for something declined in the same session.
- API change: update `server/openapi.json` (`OpenApiSnapshotTest`) and run `npm run gen:api` in `app/`.
- One `@core` Playwright test for the feature. Run only the changed specs, `--workers=2`, never `E2E_REUSE=1`, one Playwright run at a time.
- Commit by explicit paths. No Co-Authored-By trailer. Do not `git stash`. Do not touch `app/android/**/capacitor*.gradle` or untracked root items.
- No migration unless a column is truly missing (live is V35; a new one is V36).

## Task 1: the server takes the free region

**Files:** `server/src/main/java/za/kaapspoor/server/premium/` (`PremiumController`, `PremiumService`, `PremiumRecords`, `PremiumDtos`), tests beside the existing premium tests, `server/openapi.json`, `app/src/lib/api/schema.d.ts` (generated).

- `PUT /me/premium/free-region` body `{ "group": "<slug>" }` → 200 with the same body as `GET /me/premium`.
- Sets it when none is chosen; changes it when `free_region_chosen_at` is 30 days or more ago (`FREE_REGION_CHANGE_AFTER`); the same group again is 200 and changes no date; otherwise 409 with the current answer in the project's error shape. One UPDATE whose WHERE holds the rule, so two requests cannot both win.
- `group`: a lower-case slug (`[a-z0-9-]{1,64}`), else 400. The server holds no list of regions.
- The answer must let the phone tell "Premium is off for everyone" from "this account is not premium", and give the moment Premium ended when it has (for the 7 days). If `PremiumResponse` lacks either, add nullable fields; say which in the report.
- A signed-out phone must be able to learn that Premium is OFF: if no public field exists, add `GET /premium/mode` (public, cacheable) answering `{ "limit": true|false }`.
- Tests: first choice; same again; change refused before 30 days with the date; change allowed after; two at once (one wins); bad slug; signed out 401; mode OFF.

## Task 2: the phone's decision

**Files:** new `app/src/lib/premium/region-limit.ts` (+ test), `app/src/lib/map/region-packs.ts`, `app/src/lib/premium/entitlement.ts`, `app/src/lib/premium/words.ts`.

- Pure functions first, tested in Vitest: `mayDownload(group, state)` → `'yes' | 'sheet'`; `decide(previous, freshAnswer, now, downloadedGroups)` → the stored decision `{ pausedGroups, from, askWhichToKeep }`; nothing is paused before 7 days after Premium ended; the free group is never paused; during `GRACE` nothing changes; `ON_HOLD` counts from the day the hold began.
- `decide` runs only from the place a fresh `GET /me/premium` answer is stored, and is skipped while a recording runs (then runs when the hike is saved). Signed out: the phone's own free group (localStorage), limit on only if `/premium/mode` said so.
- `checkRegionPack` skips `serve()` for a paused group and reports a new status `'paused'`. Download, swap and tidy-up logic unchanged. Un-pausing (a fresh premium answer) registers the files again with no download.
- First download with no free group: it becomes the free group (signed in: `PUT`; a 409 means the account has one: take it and show the sheet if this group is not it).
- `EXTRAS[0].ready` becomes true.

## Task 3: what the hiker sees

**Files:** `app/src/lib/components/DownloadedMaps.svelte`, a new sheet component, `ReadyCheck`, `MapUnavailable.svelte`, the Premium page's lapse notice, `app/e2e/` spec.

- The sheet on a second region, the paused row with Delete, the "Premium ended on … These maps stay on this phone until …" line, the one line in `ReadyCheck` with "See Premium" as a text link, the extra line on the no-signal notice, the one-time "Premium ended" notice, the once-only "which to keep" question. Sentences from the spec, verbatim.
- `@core` test: a free hiker's second region opens the sheet and downloads nothing; with Premium it downloads; after a lapse past 7 days the row says Paused and the file is still there.
