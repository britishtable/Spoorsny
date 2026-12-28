# A Lighter Look Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pages lose their grouping boxes, a friend's hike reads as a post, and the menu's inside gets lighter.

**Architecture:** One shared style (`.ks-group` in `app/src/app.css`) draws almost every box; it becomes an open list, and each of its nineteen users is checked and put right. The friends post and the menu are then reworked on their own. Three tasks, each shippable to main by itself.

**Tech Stack:** SvelteKit, Svelte 5 runes, TypeScript, plain CSS with `--ks-*` tokens, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-lighter-look-design.md`. It is the authority; read it whole before any task.

## Global Constraints

- Colours come from existing `--ks-*` tokens. No cream or terracotta. The only new colour values: `--ks-page: #fcfcfa` (light scheme) and one dark-scheme pill fill with at least 3:1 against `--ks-page` dark (`#1c211f`).
- Light and dark schemes both work. The larger text setting is `--ks-text-scale: 1.25`; check at it.
- Touch targets stay 44 px or more; focus outlines stay visible and unclipped.
- Nothing drawn over the map changes: bottom sheet surface, route and place cards (`CardBody.svelte` keeps today's `.ks-group-title` look), map buttons, hiking strip.
- Hiker-facing wording does not change except where the spec says so.
- Tests that state the old look are rewritten to state the new one, never loosened. No `toHaveAccessibleName` or `toBeChecked` (they fail `npm run check`).
- Every feature keeps a Playwright test tagged `@core`.
- Commit messages: one plain sentence saying what a hiker now gets. No mention of AI, no co-author trailers.
- Run from `app/`: `npm run check`, `npm test`, `npx playwright test --grep @core --workers=2`, and the specs of screens touched. One suite at a time; `E2E_PORT=4252`.

## Review Focus

- A list row at 320 px wide and 1.25 text: neighbours still tell apart, nothing overflows the column.
- A page that used a `.ks-group` as a question box ("Delete the track?"): the question still reads as a question.
- Dark scheme on every changed screen: lines visible, pills readable.
- A post with no photo, with one photo, with three photos and more inside; a post missing one or all figures.
- A sideways drag on the photos does not open the hike; a tap does; keyboard users can move the strip.

---

### Task 1: The shared open list and the lighter page

**Files:**
- Modify: `app/src/app.css` (`--ks-page`, `.ks-page`, `.ks-group`, `.ks-group > *`, `.ks-group-title`; add `.ks-ask-box`)
- Modify: `app/static/manifest.webmanifest` (background and theme colour `#f6f6f2` → `#fcfcfa`)
- Modify, as each needs: the nineteen users of `ks-group` (`grep -rl ks-group app/src`), and `CardBody.svelte` so map cards keep today's heading style
- Test: `app/src/lib/look.test.ts` (new), `app/e2e/lighter-look.spec.ts` (new), existing specs of touched pages

**Interfaces:**
- Produces: `.ks-group` = open list (no background, no radius, no `overflow: hidden`, rows `padding: 0.85rem 0`, `1px solid var(--ks-page-line)` between rows only); `.ks-group-title` = small heading (`--ks-text-xs`, upper case, `letter-spacing: 0.05em`, weight 600, `--ks-page-muted`, margin `1.75rem 0 0.25rem`); `.ks-ask-box` = `border: 1px solid var(--ks-page-outline); border-radius: var(--ks-radius-card); padding: 0.9rem 1rem`; `.ks-page` side padding `1.25rem`.

- [ ] **Step 1: Write the failing tests.** `look.test.ts` reads `app.css` and `manifest.webmanifest` as text and asserts: `--ks-page: #fcfcfa` in the light block; the `.ks-group` rule has no `background` and no `overflow: hidden`; `.ks-ask-box` exists; the manifest holds `#fcfcfa` and not `#f6f6f2`. `lighter-look.spec.ts` (tagged `@core`) opens Settings at 320×640 and asserts with `getComputedStyle` that the first `.ks-group` has a transparent background and `border-radius: 0px`, that its second row has a top border and its first has none, and that the tracks page's delete question sits in an element with a visible border.
- [ ] **Step 2: Run them; they fail** on the old values.
- [ ] **Step 3: Change `app.css` and the manifest** to the values under Interfaces.
- [ ] **Step 4: Go through every `ks-group` user.** For each, decide by the spec's rule (a question or notice keeps an edge via `.ks-ask-box`; a grouping loses it) and fix what the box was doing: question boxes on `routes/tracks`, `routes/profile`, `routes/friends/hike`, `PhotoViewer.svelte`; one-`<details>`-per-region lists on `routes/been` and `routes/profile` (a line between regions, no extra inner indent); `InviteCard.svelte` and `routes/premium` bullets (own padding); the tracks edit form (no rules between fields). Judge `.profile`, `.own`, `VisitForm`, `FriendsIntro`, `.done` by the same rule.
- [ ] **Step 5: Measure contrast** of `--ks-page-muted` and `--ks-accent-text` on `#fcfcfa` (4.5:1 or better) and write the figures in the report.
- [ ] **Step 6: Screenshots** of every touched screen at 320 and 412 px, light and dark, and at 1.25 text, to `C:\Users\keega\Documents\lighter-look-check\part1\` with a `before\` set taken from `origin/main` first.
- [ ] **Step 7: Run the checks** in Global Constraints; all pass.
- [ ] **Step 8: Commit.**

### Task 2: A friend's hike as a post

**Files:**
- Modify: `app/src/lib/components/FriendHikeRow.svelte`, `app/src/routes/friends/+page.svelte`, `app/src/routes/profile/+page.svelte` (where it lists hikes), `app/src/lib/friends/hikes.ts`
- Test: `app/src/lib/components/FriendHikeRow.test.ts`, `app/src/lib/friends/hikes.test.ts`, `app/e2e/friends.spec.ts`

**Interfaces:**
- Produces in `hikes.ts`: `figures(hike: FriendHike): { label: 'Distance' | 'Climb' | 'Time'; value: string }[]` (only those the hike has, in that order) and `walkedWhen(date: string, today: string): string` ("Today", "Yesterday", else the date as the app already formats it). `figuresLine` stays for other callers until none is left.

- [ ] **Step 1: Failing unit tests** for `figures` (all three; one missing; none) and `walkedWhen` (today, yesterday, older, with South African dates), and for the component: the order of parts in the spec's list 1–7; no picture element with no photos; a "+2" on the last picture when `photoCount` is 5 and three are listed; no avatar or name when `by` is false; the pictures are not inside the link that opens the hike.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Build the post** as the spec's "A friend's hike as a post" sets out: 34 px avatar; picture 4:3 breaking out of the page's side padding to the column's edges; a sideways strip with CSS scroll snapping and dots; each picture the photo's full file, asked for only when the post comes into view (find how the hike page obtains a full photo's address and reuse it; if that needs an API change, stop and report); a tap on a picture opens the hike, a drag does not, arrow keys move the strip; name at `--ks-text-lg` weight 650; figures as number over small upper-case label, wrapping at 320 px; the muted line; reactions and comments in today's wording. `1.75rem` between posts, no line.
- [ ] **Step 4: The Hikes and People tabs become pills**: chosen one `--ks-accent-fill` with white text (dark scheme: the fill from Global Constraints), still `role="tab"`.
- [ ] **Step 5: Rewrite `e2e/friends.spec.ts`** assertions that state the old row; keep one test tagged `@core` that a post shows its name, figures and picture and opens the hike.
- [ ] **Step 6: Screenshots** as in Task 1 Step 6, to `...\part2\`: a post with no photo, one, three-plus; dark; 1.25 text; a person's profile.
- [ ] **Step 7: Run the checks; commit.**

### Task 3: The menu's inside

**Files:**
- Modify: `app/src/lib/components/MapToolbar.svelte`
- Test: `app/src/lib/components/MapToolbar.test.ts`, the menu's e2e spec

- [ ] **Step 1: Failing tests**: the rows, their names and order are exactly today's; "Your hikes" and "Places you've been" each end with a count when the phone holds one and with nothing when it holds none or zero; no network request is made for a hint.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Restyle inside the panel only**: no rules or tinted groups between rows, the small heading style, row height 48 px or more, the hint in `--ks-text-sm` muted at the row's end. The panel's own surface, shadow, position and size logic are untouched.
- [ ] **Step 4: Screenshots** to `...\part3\`: menu open over the map at 320 and 412 px, light and dark, 1.25 text.
- [ ] **Step 5: Run the checks; commit.**
