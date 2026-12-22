# W2 One shape for every card — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every card (place, landmark, route preview, path, track, trip day, marked spot) and the route page read in five seconds: a two-or-three-line summary, the key facts as chips, the rest folded under headings, the checked date and sources at the foot.

**Architecture:** `Card` (`info-card.ts`) gains `summary`, `chips` and structured `sections`; one new `CardBody.svelte` draws that shape and is used by `InfoCard.svelte`, the route page, W5's trailhead card and W3's short form. Pure helpers in a new `lib/map/card-shape.ts` build chips and split plain text into summary and rest, so a card without structured facts still gets the shape. Cape Town's place entries gain structured facts (`fee`, `gates`, `hours`, `dogs`, `bikes`, `permit`, dated `alerts`) beside rewritten prose.

**Tech Stack:** SvelteKit 2 + Svelte 5, Vitest + @testing-library/svelte, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 1 "The card", 2 anti-goals, 5.C, 6 row W2, 7 answer 11).

**Branch:** `card-shape`, wave 1, cut from `main` after `places`, `hike-fixes` and `ui-fixes` merge. Shares `cards.ts` with W1 (different functions; rebase the second) and `InfoCard.svelte` with W1 (W1 adds a three-line "What's here?" block: **keep it**). Shares `route/[id]/+page.svelte` with W5, which merges after this. Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- Colours only from the fynbos palette tokens in `app/src/app.css`; no cream or terracotta (`palette.test.ts` stays green). Chips that warn (closed, permit only, a current safety alert) use the warn tone (`--ks-caveat` family), never the accent. "Navigate here" uses the green primary (`.ks-btn-primary`, audit S3).
- Type sizes from the `--ks-text-*` tokens in `app.css`, never literal sizes (W8 scales them).
- No card or route-page section opens as more than three lines before a fold. A chip that is unknown is left out, never "unknown".
- Svelte 5 trims edge whitespace: component tests compare normalised text.
- Playwright only with `--workers=2`.
- The owner's yes before any push, server deploy, tile upload, or bucket/secret change.
- Data writing: managing body first (SANBI, SANParks, CapeNature, City of Cape Town, MTO); only pages read in full; no Darklife; no AllTrails; conflicts left out; anything not in a source stays out; closures and warnings in the managing body's words **with their dates**, and "may have changed" when undated or months old; every entry keeps `sources` and `checked`.
- `MapView.svelte` is not touched by this workstream.

## Review Focus

- **A place entry with no structured facts (Overberg, Winelands)**: the card still gets a summary (first sentences) and folded sections from its prose, no empty chip row. Test in Task 3.
- **Kirstenbosch's hours on 31 March vs 1 April** (summer 08:00–19:00, winter 08:00–18:00, a month range that wraps the year): the Hours chip says the right one "today". Test in Task 3.
- **A safety alert from more than six months ago**: Safety stays folded and the alert says its date and "may have changed". Test in Task 3.
- **A summary from prose that starts with an abbreviation ("St. James", "c. 1900")**: the sentence split doesn't cut it mid-name. Test in Task 1.
- **Large text (W8) at 1.25×**: chips wrap, nothing truncates mid-word. Test in Task 2 (chip row uses `flex-wrap: wrap` and no `text-overflow: ellipsis`).

---

### Task 1: The card's shape and its pure helpers

**Files:**
- Modify: `app/src/lib/map/info-card.ts`
- Create: `app/src/lib/map/card-shape.ts`
- Test: `app/src/lib/map/card-shape.test.ts`

**Interfaces:**
- Produces (in `info-card.ts`):
  ```ts
  export interface Chip { label: string; value: string; tone?: 'warn' | 'muted' }
  export type SectionBody =
    | { type: 'text'; paragraphs: string[] }
    | { type: 'list'; items: string[] }
    | { type: 'table'; head?: [string, string]; rows: [string, string][] };
  export interface CardSection { heading: string; body: SectionBody; open?: boolean; firstLine?: string }
  // Card gains: summary?: string; chips?: Chip[]; sections?: CardSection[]  (sections replaces {heading,text}[])
  // Card.text and Card.lines stay until Task 5, then are removed.
  ```
- Produces (in `card-shape.ts`):
  ```ts
  export function splitSummary(text: string, maxSentences?: number): { summary: string; rest: string[] }; // default 2 sentences, at most ~240 chars
  export function textSection(heading: string, text: string | string[] | undefined): CardSection | null; // string[] → list, string → paragraphs
  export function shapeFromPlain(c: Card): Card; // a card with only text/lines gets summary + one folded 'More' section
  ```

- [ ] **Step 1: Failing tests**
```ts
expect(splitSummary('A garden. Walkers come for trails. SANBI says two routes are safe.'))
  .toEqual({ summary: 'A garden. Walkers come for trails.', rest: ['SANBI says two routes are safe.'] });
expect(splitSummary('St. James Peak is above St. James. It is steep.').summary).toBe('St. James Peak is above St. James. It is steep.');
expect(textSection('Rules', ['No bikes', 'No fires'])).toEqual({ heading: 'Rules', body: { type: 'list', items: ['No bikes', 'No fires'] } });
expect(textSection('Rules', undefined)).toBeNull();
expect(shapeFromPlain({ title: 'Path', text: 'One. Two. Three.' })).toMatchObject({ summary: 'One. Two.', sections: [{ heading: 'More' }] });
```
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/map/card-shape.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Sentence split on `. `/`! `/`? ` followed by a capital, skipping a list of abbreviations (`St`, `Mt`, `c`, `e.g`, `i.e`, `No`).
- [ ] **Step 4: Run** → PASS; `npm run check` clean (existing `sections` users updated to `textSection`).
- [ ] **Step 5: Commit** — `git commit -m "Card: a summary, chips and folded sections, with helpers for plain text"`

### Task 2: `CardBody.svelte`, drawn once for every card

**Files:**
- Create: `app/src/lib/components/CardBody.svelte`
- Modify: `app/src/lib/components/InfoCard.svelte` (body replaced by `<CardBody>`; keep W1's `WhatsHere` block, actions, edit, profile, routes)
- Test: `app/src/lib/components/CardBody.test.ts`, `app/src/lib/components/InfoCard.test.ts`

**Interfaces:**
- Produces: `CardBody.svelte` props `{ card: Card; short?: boolean }`. `short` draws summary and chips only (W3's ahead-list tap, W5's preview line). Order: summary → chips (`<ul class="chips">`, each `<li>` with label and value, `data-tone`) → `<details>` per section (open when `open`; when it has `firstLine`, that line shows in the summary row) → sources and `checkedText(checked)` at the foot.
- Consumes: `Card`, `Chip`, `CardSection` (Task 1); `checkedText` (`places.ts`).

- [ ] **Step 1: Failing tests** — summary paragraph text; three chips render as list items with normalised text `Fee R110 adults`; a `warn` chip has `data-tone="warn"`; sections render as closed `<details>` except one with `open: true`; a `table` body renders a `<table>` with two `<td>` per row; a `list` body renders `<li>`s; `short` renders no `<details>` and no sources; the chip list's computed `flex-wrap` is `wrap`. InfoCard: "Navigate here" carries `.ks-btn-primary`.
- [ ] **Step 2: Run** `npx vitest run src/lib/components/CardBody.test.ts src/lib/components/InfoCard.test.ts` → FAIL.
- [ ] **Step 3: Implement** with page vocabulary and tokens; chip label in `--ks-text-xs` muted, value in `--ks-text-sm`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "CardBody: one drawing of the card shape, used by the panel"`

### Task 3: Place facts as chips

**Files:**
- Modify: `app/src/lib/map/places.ts` (`PlaceEntry`, `placeCard`), `app/src/lib/map/card-shape.ts` (place chips)
- Test: `app/src/lib/map/places.test.ts`, `app/src/lib/map/card-shape.test.ts`

**Interfaces:**
- Produces, `PlaceEntry` gains (all optional, each short, sourced by the entry's `sources`):
  ```ts
  fee?: { chip: string; prices?: { who: string; price: string }[]; note?: string };  // chip: 'R110 adults' | 'Free'
  gates?: { name: string; note?: string }[];
  hours?: { months: [number, number]; open: string; close: string }[];             // [9, 3] wraps the year
  dogs?: string; bikes?: string; permit?: string;
  alerts?: { text: string; date: string }[];                                        // managing body's words, YYYY-MM-DD
  ```
  and `gettingIn`, `rules`, `facilities`, `safety` widen to `string | string[]`.
- `export function hoursToday(hours: PlaceEntry['hours'], now: Date): string | null; // '08:00–19:00 today'`
- `export function placeChips(e: PlaceEntry, now: Date): Chip[]; // Fee, Gates ('3 gates'), Hours, Dogs, Bikes, Permit (warn)`
- `placeCard(hit, entries, titleOf, now = new Date())`: summary from `about` (`splitSummary`), chips, sections Getting in (gates as rows, prices as a table, the rest as text), Rules, Facilities, Safety (open with `firstLine` when an alert is dated within 180 days; older alerts end with "(from 12 Mar 2025; may have changed)"), Trails; an entry with no facts gets no chips and the prose folded under its existing headings.

- [ ] **Step 1: Failing tests**
```ts
const h = [{ months: [9, 3], open: '08:00', close: '19:00' }, { months: [4, 8], open: '08:00', close: '18:00' }] as const;
expect(hoursToday([...h], new Date(2027, 2, 31))).toBe('08:00–19:00 today');
expect(hoursToday([...h], new Date(2027, 3, 1))).toBe('08:00–18:00 today');
expect(placeChips({ ...entry, fee: { chip: 'R110 adults' }, gates: [{ name: 'Gate 1' }, { name: 'Gate 2' }, { name: 'Gate 3' }], permit: 'Permit needed' }, now))
  .toEqual([{ label: 'Fee', value: 'R110 adults' }, { label: 'Gates', value: '3 gates' }, { label: 'Permit', value: 'Permit needed', tone: 'warn' }]);
// an Overberg-style entry with prose only: no chips, summary set, sections folded
// an alert dated 2026-01-10 read on 2026-12-22: Safety not open, text ends 'may have changed)'
```
- [ ] **Step 2: Run** `npx vitest run src/lib/map/places.test.ts src/lib/map/card-shape.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Place cards: fee, gates, hours, dogs, bikes and permit as chips"`

### Task 4: Cape Town's place data, written as facts

**Files:**
- Modify: `data/places-cape-town.json` (the nine entries), `data/places-notes.md` (what changed and why)
- Test: `app/src/lib/map/places-data.test.ts` (create)

**Interfaces:**
- Consumes: the `PlaceEntry` fields from Task 3.

- [ ] **Step 1: Failing test** — for every entry in `data/places-cape-town.json`: `fee.chip`, `dogs`, `bikes`, `permit` are each at most 40 characters; `alerts[].date` matches `YYYY-MM-DD`; `checked` is a date; no prose field repeats a chip's value verbatim (e.g. Kirstenbosch's `gettingIn` no longer contains "R110"); no source URL host is `darklife`-anything or `alltrails.com`. Kirstenbosch has `gates.length === 3` and two `hours` rows.
- [ ] **Step 2: Run** `npx vitest run src/lib/map/places-data.test.ts` → FAIL.
- [ ] **Step 3: Write the data** from each entry's existing `sources` only, re-reading those pages in full (managing body first). Move fees, gates, hours, dogs, bikes and permits into fields; rewrite the prose so it doesn't repeat them; turn rules and facilities into lists; put dated warnings into `alerts` in the managing body's words. Anything not in a source stays out. Update `checked` only for entries whose pages were re-read. Note in `places-notes.md` any fact left out for a conflict.
- [ ] **Step 4: Run** the data test and `npx vitest run src/lib/map` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Cape Town places: fees, gates, hours and rules as facts, the prose trimmed to match"`

The other regions' place entries follow later, each as a data-only change repeating this task's steps (owner, 2026-12-22: Cape Town first); until then their cards show plain text in the shape (Task 3).

### Task 5: Every other card in the shape

**Files:**
- Modify: `app/src/lib/map/view/cards.ts` (`showLandmark`, `openLegCard`, `openTrackCard`, `showInfo`, `showWaypoint`, `openDayCard`, `openHikeMark`, `tripDay`, `showSearchPlace`), `app/src/lib/map/landmarks.ts` (`landmarkPopup` returns `summary` and `sections`), `app/src/lib/map/feature-info.ts` (returns `chips` for surface, bikes, sac scale), `app/src/lib/map/info-card.ts` (remove `text` and `lines`)
- Test: `app/src/lib/map/landmarks.test.ts`, `app/src/lib/map/feature-info.test.ts`, `app/src/lib/map/view/cards.test.ts`

**Interfaces:**
- `featureInfo(sourceLayer, p): { title: string; summary?: string; chips: Chip[] }`
- `landmarkPopup(...)` adds `summary: string | null` and `sections: CardSection[]`; height becomes a chip (`{ label: 'Height', value: '1,085 m' }`).
- A leg card: chips for distance and climb, the basis line as a `muted` chip; trip day: Distance, Climb chips and its profile; marked spot: time chip; track: distance, climb, date chips.

- [ ] **Step 1: Failing tests** — each card builder returns no `text`/`lines` key; a landmark with a long write-up has a ≤ 240-char summary and the rest in a section; a path card has a `Bikes` chip when the feature has bike tags; `tsc` would fail on any remaining `text`/`lines` reference (checked in Step 4).
- [ ] **Step 2: Run** `npx vitest run src/lib/map` → FAIL.
- [ ] **Step 3: Implement**; delete `text` and `lines` from `Card` and their drawing from InfoCard/CardBody.
- [ ] **Step 4: Run** `npx vitest run` and `npm run check` → PASS, clean.
- [ ] **Step 5: Commit** — `git commit -m "Every card on the map in the one shape; text and lines are gone"`

### Task 6: The route page and route preview in the shape

**Files:**
- Modify: `app/src/routes/route/[id]/+page.svelte`, `app/src/lib/components/RoutePreview.svelte`, `app/src/lib/map/card-shape.ts` (`routeChips`)
- Test: `app/src/routes/route/route-page.test.ts`, `app/src/lib/components/RoutePreview.test.ts`, `app/src/lib/map/card-shape.test.ts`

**Interfaces:**
- Produces: `export function routeChips(r: Pick<RouteEntry, 'grade' | 'time' | 'heightGain'> & { shape?: string }, stats?: PlanStats | null): Chip[]` — Distance, Climb, Time, Grade (stars via `grade.ts`'s star rendering, audit F3), Shape when `shape` is set (W3 adds the field; the chip appears once it exists).
- Route page order: title → figures and chips → action row (Start hike, Log a past hike: `HikeLog`'s buttons) → (W5's "Before you go" goes here) → map, plan, profile → the write-up folded under its headings (audit F5) → reports, reviews, related.

- [ ] **Step 1: Failing tests** — route page: the first `ul.chips` precedes the Start hike button in DOM order; the guide's write-up is inside closed `<details>` elements, one per heading; RoutePreview shows chips with normalised text including `Distance` and `Climb`; grade chip renders star characters, not asterisks.
- [ ] **Step 2: Run** `npx vitest run src/routes/route src/lib/components/RoutePreview.test.ts` → FAIL.
- [ ] **Step 3: Implement**, keeping `ui-fixes`' changes (Start hike under the figures, origin and caveats unfolded).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Route page and preview: figures and chips first, the write-up folded"`

### Task 7: End to end on a phone viewport

**Files:**
- Create: `app/e2e/card-shape.spec.ts`

- [ ] **Step 1: Write the spec** (390×844): open Kirstenbosch from search → the card shows a summary of at most three lines (measured height ≤ 3 × line-height), chips `Fee`, `Gates`, `Hours`, `Dogs`, all sections closed unless Safety has a recent alert; open the Skeleton Gorge page → chips before Start hike, the write-up folded; open an Overberg place → no chip row, summary present.
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/card-shape.spec.ts e2e/places.spec.ts e2e/landmarks.spec.ts --workers=2` → PASS.
- [ ] **Step 3: Commit** — `git commit -m "e2e: place and route cards read as summary, chips and folds"`
