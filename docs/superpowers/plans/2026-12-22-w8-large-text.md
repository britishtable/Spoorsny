# W8 Large text — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Larger text" switch in Settings, on top of the phone's own font size, that raises every step of the type scale (about 1.25×), the map's labels with it, and hiking mode's strip further still, with layouts that still work at that size.

**Architecture:** Every font size in the app becomes one of the `--ks-text-*` tokens in `app.css` (they exist since `ui-fixes`; about 200 literal sizes in components still bypass them), guarded by a test like `palette.test.ts`. The tokens multiply a `--ks-text-scale` custom property that the switch sets on `<html>`. Map labels scale by wrapping each `text-size` in `style.ts` with a factor, re-applied on change.

**Tech Stack:** SvelteKit 2 + Svelte 5, CSS custom properties, MapLibre GL 6 expressions, Vitest, Playwright; Android WebView settings check.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 2 goal 8, 5.D12, 6 rows W8 and the `style.ts`/`app.css` overlap notes); UI audit N1, N2.

**Branch:** `large-text`, wave 1, cut from `main` after `places`, `hike-fixes` and `ui-fixes` merge. Tasks 1–2 (tokens and switch) merge early so W3's strip uses the tokens. **Task 3 (`style.ts`) needs W1 (`tap-pick`) merged first**: rebase before starting it. Shares `routes/settings/+page.svelte` with W4 (one row each). Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- Type sizes only from `--ks-text-xs`, `-sm`, `-md`, `-lg`, `-xl` (and the hiking strip's `--ks-text-strip`, added here); no literal `font-size` values in components or pages.
- Colours only from the fynbos palette tokens in `app/src/app.css`; no cream or terracotta.
- At the large size: chips wrap, buttons keep 44 px or more, nothing truncates mid-word (no `text-overflow: ellipsis` on names; `overflow-wrap: anywhere` only as a last resort).
- Map drawing stays cartographic: labels scale; symbol sizes and line widths do not.
- Svelte 5 trims edge whitespace: compare normalised text. Playwright only with `--workers=2`.
- The owner's yes before any push, server deploy, tile upload, or bucket/secret change.

## Review Focus

- **The phone's own font size already large and the switch on**: the two multiply; the bottom sheet's peek and the toolbar still fit a 360 px-wide screen. Test in Task 4.
- **A route title of 60 characters in the route row at the large size**: it wraps to two lines, never cut mid-word. Test in Task 4.
- **Map labels at the large size near the overview zoom**: collision drops some labels rather than overlapping. Test in Task 3 (expression check) and Task 4 (screenshot).
- **Switching the setting while the map is open**: labels change without a style reload (no flash, no lost layers). Test in Task 3.
- **The WebView not seeing Android's system font size**: the switch defaults to on when the system size is large. Test in Task 2.

---

### Task 1: Every font size on a token

**Files:**
- Modify: `app/src/app.css` (tokens become `calc(<rem> * var(--ks-text-scale, 1))`; add `--ks-text-strip: calc(1.6rem * var(--ks-text-scale, 1) * var(--ks-strip-boost, 1))`), every `.svelte` file with a literal `font-size`
- Create: `app/src/type-scale.test.ts`

- [ ] **Step 1: Failing test** — reads every `.svelte` file under `src/` and `app.css` (outside the token definitions) and asserts no `font-size:` value other than `var(--ks-text-…)`, `inherit` or `1em` (and lists the offenders by file and line); asserts the five tokens and `--ks-text-strip` are defined.
- [ ] **Step 2: Run** `cd app && npx vitest run src/type-scale.test.ts` → FAIL, listing about 200 places.
- [ ] **Step 3: Replace** each literal with the nearest token (a size between two goes to the larger, so nothing gets smaller). Look at the changed screens at 390×844 before and after (Playwright screenshots of home, route page, settings, tracks).
- [ ] **Step 4: Run** `npx vitest run` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Type: every font size on the scale's tokens"`

### Task 2: The "Larger text" switch

**Files:**
- Create: `app/src/lib/text-scale.ts`
- Modify: `app/src/routes/+layout.svelte` (apply the scale to `<html>`), `app/src/routes/settings/+page.svelte` (a row "Larger text", with the line "Makes the app's text and the map's labels bigger, on top of your phone's own size."), `app/android/app/src/main/java/za/spoorsny/app/MainActivity.java` (only if the check below needs it)
- Test: `app/src/lib/text-scale.test.ts`, `app/src/routes/settings/settings.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const LARGE_SCALE = 1.25;
  export const largerText: Writable<boolean>;               // localStorage 'ks-larger-text'
  export function initialLargerText(stored: string | null, systemScale: number | null): boolean; // stored wins; else on when systemScale ≥ 1.3 and the WebView doesn't apply it
  export const textScale: Readable<number>;                  // 1 or LARGE_SCALE
  ```
- [ ] **Step 1: Check the WebView.** On the emulator with the system font at its largest, measure a token's computed size in the app (`adb shell settings put system font_scale 1.3`, then read `getComputedStyle` through `chrome://inspect`). Record in the commit whether Android's size reaches the WebView. If it doesn't, the plugin answer for `systemScale` comes from a one-line read of `Configuration.fontScale` added to `TrackRecorderPlugin.health()`'s neighbour, or a `getFontScale` method on the same plugin.
- [ ] **Step 2: Failing tests** — `initialLargerText('1', 1)` true; `(null, 1.3)` true only when the WebView doesn't apply it (as found in Step 1); `(null, 1)` false; toggling sets `--ks-text-scale: 1.25` on `document.documentElement`; Settings shows the row, off by default.
- [ ] **Step 3: Run** `npx vitest run src/lib/text-scale.test.ts src/routes/settings/settings.test.ts` → FAIL.
- [ ] **Step 4: Implement**; run → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Settings: larger text, on top of the phone's own size"`

### Task 3: Map labels scale with it (after W1 merges)

**Files:**
- Modify: `app/src/lib/map/style.ts` (a `labelSize(expr, factor)` wrapper on every `text-size`; `export function applyLabelScale(map, factor)`), `app/src/lib/map/area-style.ts` (its labels), the map's setup in `app/src/lib/map/view/base-map.svelte.ts` (subscribe to `textScale` and call `applyLabelScale`)
- Test: `app/src/lib/map/style.test.ts`

**Interfaces:**
- Produces: `labelSize(size: number | ExpressionSpecification, factor: number): number | ExpressionSpecification` (a number multiplies; an expression becomes `['*', factor, expr]`); `LABEL_LAYERS: string[]` (every symbol layer with `text-size`); `applyLabelScale(map: MapLibreMap, factor: number): void` (`setLayoutProperty` per layer, from the original sizes kept in a map, so repeated calls don't compound).

- [ ] **Step 1: Failing tests** — every symbol layer in the built style with `text-size` is in `LABEL_LAYERS`; `labelSize(12, 1.25) === 15`; an interpolate expression evaluated at z14 is 1.25× the original; `applyLabelScale` twice with 1.25 leaves 1.25×, not 1.5625×; `icon-size` and `line-width` are untouched.
- [ ] **Step 2: Run** `npx vitest run src/lib/map/style.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Map labels grow with larger text, without a style reload"`

### Task 4: Layouts at the large size

**Files:**
- Create: `app/e2e/large-text.spec.ts`
- Modify: whichever components the spec shows breaking (chip rows to `flex-wrap: wrap`, buttons to `min-height: 44px`, names off `text-overflow: ellipsis`)

- [ ] **Step 1: Write the spec** at 360×740 with larger text on: home (toolbar, sheet peek, purpose chips), a route page (title of 60+ characters, chips), settings, tracks, the info card with chips; assert no element with `scrollWidth > clientWidth` among headings, rows and chips; every button and link in the sheet and toolbar has a bounding box height ≥ 44; attach screenshots.
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/large-text.spec.ts --workers=2` → FAIL where layouts break.
- [ ] **Step 3: Fix** each failure in its component.
- [ ] **Step 4: Run** → PASS, and `npx playwright test e2e/phone-sheet.spec.ts e2e/map.spec.ts --workers=2` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Layouts hold at the larger text size"`
