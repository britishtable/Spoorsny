# Modes and launch quality — plan index

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (owner-approved 2026-12-22).
Each workstream has its own self-contained plan; each runs on its own branch in its own worktree
(`superpowers:using-git-worktrees`). Rules that hold for every plan are repeated in each plan's
Global Constraints: no `Co-Authored-By` trailers; fynbos palette tokens in `app/src/app.css` only
(no cream or terracotta); map drawing stays cartographic; Svelte 5 trims edge whitespace;
Playwright only with `--workers=2`; the owner's yes before any push, server deploy, tile upload or
bucket/secret change; the source rules for any data writing (managing body first, no Darklife, no
AllTrails, closures with their dates and "may have changed" when undated or months old).

## Before wave 1: merge what's in flight

`places` → `hike-fixes` (built on `places`) → `ui-fixes`, then `photos` when it lands (W6 needs it).
Every wave-1 branch is cut from `main` after the first three have merged.

**Flyway clash to settle before these merge:** `places`/`hike-fixes` add
`V10__nursery_ravine_route_id.sql`, while `security-fixes` adds `V10__email_verification.sql`
(and V11–V13); `photos` already counts on V14 coming after `security-fixes`' V13. One of the
two V10s must be renumbered (the Nursery Ravine one to the next free number after `photos`, if
`security-fixes` merges first). W6 then takes the next free number after that.

## Workstreams

| # | Plan | Branch | Wave | Base | Tasks |
|---|---|---|---|---|---|
| W1 | [Tapping and zoom bands](2026-12-22-w1-tapping-and-zoom-bands.md) | `tap-pick` | 1 | `main` after the in-flight merges | 6 |
| W2 | [One shape for every card](2026-12-22-w2-card-shape.md) | `card-shape` | 1 | same | 7 |
| W7 | [First run and empty states](2026-12-22-w7-first-run-and-empty-states.md) | `first-run` | 1 | same | 4 |
| W8 | [Large text](2026-12-22-w8-large-text.md) | `large-text` | 1 (Task 3 after W1) | same | 4 |
| W9 | [Crash and error reporting](2026-12-22-w9-error-reporting.md) | `error-reporting` | 1 | same | 4 |
| W3 | [Hiking mode](2026-12-22-w3-hiking-mode.md) | `hiking-mode` | 2 | `main` after W1 and W8 (Tasks 1–2) | 13 |
| W5 | [Before you go](2026-12-22-w5-before-you-go.md) | `before-you-go` | 2 (Task 9 after W3) | `main` after W2 and W7 | 10 |
| W4 | [Pocket alerts](2026-12-22-w4-pocket-alerts.md) | `pocket-alerts` | 3 | `main` after W3 and W5 | 4 |
| W6 | [Hike summary](2026-12-22-w6-hike-summary.md) | `hike-summary` | 3 | `main` after `photos` and W3 | 6 |
| W10 | [Speed and battery](2026-12-22-w10-speed-and-battery.md) | `battery-measure` | after wave 3 | `main` after W3 and W4, on the owner's phone | 3 |

**Pending design (no plan yet, in scope for release):**
- "I'm out hiking" check-in (spec 5.D4): its own design first; the open questions are listed there.
- "What's that peak?" (spec 5.D11): its own design first; the open questions are listed there.

## Merge order

1. W7 `first-run` (W5 uses its `EmptyState`).
2. W9 `error-reporting` (touches nothing else here but one Settings row and the privacy page).
3. W8 `large-text`, Tasks 1–2 (tokens and the switch), so W3's strip uses `--ks-text-strip`.
4. W1 `tap-pick` (rewrites `MapView.svelte`'s click handler; **must precede W3**).
5. W2 `card-shape` (rebase over W1 in `cards.ts` and `InfoCard.svelte`; keep W1's "What's here?" block).
6. W8 `large-text`, Task 3 (`style.ts` label factor, rebased over W1's zoom-band opacity), merged as a second merge of the same branch.
7. W3 `hiking-mode`.
8. W5 `before-you-go` (Tasks 1–8 may be ready earlier; Task 9 needs W3's `StartHikeSheet`).
9. W4 `pocket-alerts` (after W5's `battery()` in the same plugin).
10. W6 `hike-summary` (after `photos` and W3).
11. W10 `battery-measure`.

## Shared files

| File | Who edits it | Rule |
|---|---|---|
| `app/src/lib/components/MapView.svelte` (**hotspot**) | W1 (click handler rewrite), W3 (one prop `mode`, one call `hikingLayersOn`) | W1 first; W3's diff stays a handful of lines; **no other workstream touches it** (W5's trailhead layer goes through `pin-layers.ts` and W1's `TAP_SOURCES`) |
| `app/src/lib/map/view/cards.ts` | W1 (`openHit`, `showWhatsHere`), W2 (every card builder), W5 (`openHit` case for trailheads) | different functions; rebase the later one |
| `app/src/lib/components/InfoCard.svelte` | W1 (three-line What's here? block), W2 (body → `CardBody`) | W2 keeps W1's block |
| `app/src/lib/map/info-card.ts` | W2 (Card shape) | W1 adds nothing here (its list has its own store) |
| `app/src/lib/map/style.ts` | W1 (`bandOpacity`), W8 Task 3 (`labelSize`) | W1 first |
| `app/src/lib/map/view/tap-gather.ts` | W1 (creates), W5 (appends a trailhead `TapSource`) | append only |
| `app/src/routes/route/[id]/+page.svelte` | `ui-fixes`, W2 (order and chips), W5 (Before you go) | `ui-fixes` → W2 → W5 |
| `app/src/lib/components/HikeLog.svelte` | W3 (`start()` → `StartHikeSheet`), W5 (passes `ready`), W6 (`finish()` → summary) | W3 → W5 → W6 |
| `app/src/routes/+page.svelte` | W3 (mode state), W6 (Finish → summary) | W7's first run stays in `+layout.svelte` |
| `app/src/routes/+layout.svelte` | W7 (FirstRun), W8 (text scale), W9 (Sentry init) | one line each |
| `app/src/routes/settings/+page.svelte` | W4, W8, W9 (one row each) | trivial |
| `app/src/app.css` | W8 (tokens multiply a scale; `--ks-text-strip`) | others only read tokens |
| `TrackRecorderPlugin.java`, `track-recorder-plugin.ts` | W5 (`battery()`), W4 (`setAlerts`, `clearAlerts`), W10 (`mark`) | W5 → W4 → W10 |
| `TrackRecorderService.java` | W4 (alerts), W10 (battery log) | W4 first |
| `app/scripts/transform.ts` | W3 (`route-shapes.json`), W5 (`route-exposure.json`, trailheads) | separate override files; rebase |
| `app/src/lib/data/types.ts` | W3 (`shape`), W5 (`exposure`, `trailheads`), W6 (`Hike.summary`) | additive fields |
| `server/openapi.json`, `app/src/lib/api/schema.d.ts` | W5, W6 | regenerate after rebasing, never hand-merge |
| `app/src/lib/map/forecast.ts`, `MapToolbar.svelte` | W5 only | W7 leaves the forecast's empty state to W5 |

## What only the owner can do or decide

- Yes to each push, to `fly deploy` of the forecast endpoint (W5) and the hike summary migration (W6).
- Create the Sentry account and EU-region project, and hand over the DSN as a build secret (W9).
- If SA Weather Service publishes no reliable machine-readable fire warnings, how fire danger is shown (W5 Task 6 stops and asks).
- Check Claude's calls in spec section 7: "Head to the start" before the line, taps during the Whole map peek, hiking mode on the web without recording or pocket alerts.
- Renumber one of the two Flyway V10 migrations (above).
- The 2 h+ recorded walk for W10, and a cheap Android phone for the 3 s map-open check.

The MET Norway User-Agent contact is set (owner, 2026-12-22): `Spoorsny/1.0 https://spoorsny.app`, as
the server config value `kaapspoor.met.user-agent`. The launch plan's premium list was updated to
match spec 5.D1 and 5.D2 in the commit that added these plans.
