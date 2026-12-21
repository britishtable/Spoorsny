# Garden Route and Little Karoo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two new downloadable regions, `garden-route` and `little-karoo`, each with its map, every named OSM route grouped into park areas, place cards, the multi-day hikes the managing bodies publish, and rescue numbers, forecast height and declination of its own.

**Architecture:** Mostly data, built by the existing pipeline: `regions.json` entries, the four archives (trails, contours, hillshade, terrain), the OSM route network, `areas.json`/`areas.geojson`, and the per-region data files. The code changes are the parts that assume a Mountain Meanders guide or the Western Cape. Areas can come from an OSM park outline. Guide routes in a guide area split across two regions are filed by the outline holding them. Rescue numbers and forecast height become per region. A purpose with nothing to list is not offered.

**Tech Stack:** WSL Ubuntu (osmium, Planetiler, GDAL, tippecanoe, Python 3 + pytest), SvelteKit + Svelte 5, MapLibre GL, Vitest, Playwright, the `cf` CLI (profile `studenttrove`) for R2, `gh` for releases.

**Spec:** `docs/superpowers/specs/2026-12-21-four-new-regions-design.md` (build order step 1). It covers nine regions. This plan is the first stage: Garden Route, then Little Karoo. Pipeline change 2 (the Lesotho extract) and change 7 (region pairs) belong to the Drakensberg stage and are not built here.

## Before starting

- **Build on `main` after the `places` branch has merged.** Check with `git merge-base --is-ancestor places main` (exit 0). That branch adds the `parks` and `parks_label` layers (`tools/tiles/build-parks.sh`, called by `build-trails.sh`), our own outlines (`data/places.geojson`) and place cards (`data/places-<region>.json`, `PlaceEntry` in `app/src/lib/map/places.ts`). This plan's place cards use that model unchanged. If `places` has not merged, stop and tell the owner.
- Work on a branch `new-regions-1` in a worktree (`superpowers:using-git-worktrees`).
- Content inputs, durable copies: `C:\Users\keega\Documents\KaapSpoor-reviews\places-research\research\gardenroute-magaliesberg.json` (place cards and day walks) and `multi-day-new.json` (multi-day hikes). The source rules are in `C:\Users\keega\Documents\KaapSpoor-reviews\places-research\BRIEF.md`. The spec names a scratchpad path for these files; use the KaapSpoor-reviews copies instead. Research files are inputs only: each fact is checked again against its cited page when it goes into `data/`.

## Global Constraints

- No `Co-Authored-By` trailer on commits (owner's standing rule).
- Source rules: the managing body's own pages first. Never darklife.co.za. Never AllTrails as a source. Cite only pages read in full. Where sources conflict, leave the point out. A stranger's GPX only corroborates.
- **SANParks-only facts wait.** For a SANParks-managed place or trail (Tsitsikamma, Nature's Valley, Wilderness, the Knysna forests, the Otter, Outeniqua and Harkerville trails), fees, hours, rules, closures and openings go in only from a SANParks page. A copy the owner saves into `multi day hikes/` counts; cite its public URL. sanparks.org refuses fetches; do not retry it. Other fields (what the place is, facilities, named trails) may come from established local guides.
- A closure or opening shows only in the managing body's own words, with its date (`closure` field).
- Multi-day line ladder: repo network, then targeted OSM ways, then a GPX published by a managing body or club, then cautious DEM inference drawn dashed as `approximate`. The owner has no tracks for these areas.
- Every place card entry has at least one source and a `checked` date. Landmark write-ups only where a cited page says something; an empty landmark file is fine.
- A region does not ship without its own rescue set, forecast height and declination.
- No route is listed in two regions, or pulled into the wrong one by the unlocated-area rule (`entriesInRegion`).
- Archives: hillshade under the 30 MB gate in `report-size.mjs`. If a region's total comes out above about 70 MB, stop and tell the owner before building further. The levers are a 40 m contour interval at z10-12, or a lower hillshade top zoom.
- `data/route-lines.geojson` is committed; never leave it modified and uncommitted.
- WSL: do not pass `$variables` through `wsl -- bash -c`; put loops in a script file. `pkill -f <name>` kills its own shell.
- Owner-gated, each needing a fresh yes: `gh release create`/upload, `npm run tiles:publish`, `git push`, any deploy, installing on the phone.

## Review Focus

1. **An unlocated guide route pulled into the wrong region.** Donkey Trail and Swartberg share the guide area `garden-route--little-karoo` with the Otter Trail and Robberg. If either were unlocated, `entriesInRegion` would list it on the Garden Route. Expected: the build fails naming the route. Test in Task 6.
2. **A route outside every park outline, or under two nested outlines** (Featherbed or Robberg inside a larger reserve or forest polygon). Expected: the smallest outline names it; with none it is filed under the region and listed as "Other routes", never dropped. Tests in Task 5.
3. **A forecast saved before the height changed.** For example, Cape Town's forecast was saved at 1,700 m and the region is now 1,000 m. Expected: the label states the height the saved numbers are for. Test in Task 2.
4. **A region with no rescue set.** Expected: a test fails rather than the sheet quietly showing the Western Cape's numbers. Test in Task 2.
5. **Scrambles in a region with no graded routes.** Expected: the card says there are none here and is not choosable. It never opens an empty list. Test in Task 7.

---

### Task 1: Count what OSM has in each box, and settle the numbers

The spec's step 0. Nothing in the app changes. The outcome is a short "Measured" section appended to this plan, and possibly moved bboxes.

**Files:**
- Create: `tools/tiles/count-osm.sh`
- Modify: this plan (append `## Measured (Task 1)`)

**Interfaces:**
- Produces: the final bbox, `focus`, `declination` and `forecastHeightM` for both regions, and the list of outline areas (OSM type/id, name, optional `clip`) that Tasks 8 and 9 put into `areas.json`.

- [ ] **Step 1: Write `count-osm.sh <id> <W> <S> <E> <N>`.** It runs in WSL against `$HOME/kaapspoor-tiles/downloads/region.osm.pbf`. The existing extract is dated 2026-12-13; use it unless it is gone. It runs `osmium extract -s smart -S types=multipolygon,boundary --bbox`, then `osmium tags-filter` and `osmium export -a type,id -f geojsonseq` for each class, and prints:
  - the counts of `highway=path|footway|steps` ways, and of those with a `name`;
  - every `route=hiking|foot|walking` relation, as `id name`;
  - the counts of `natural=peak`, named and with `ele`;
  - every `tourism=alpine_hut|wilderness_hut` and every `amenity=shelter` with a `shelter_type` of `basic_hut` or `lean_to`;
  - every named `boundary=protected_area|national_park`, `leisure=nature_reserve` and `landuse=forest` area, with its id, its hectares and its own bbox. Flag one whose bbox crosses the box edge.
- [ ] **Step 2: Run it for both candidate boxes:** `garden-route 22.35 -34.12 24.00 -33.75` and `little-karoo 21.20 -33.75 22.70 -33.25`. Expected: both print non-zero path and relation counts.
- [ ] **Step 3: Decide the bboxes by these rules.** Move an edge only to take in a counted relation or a hiking reserve that the edge cuts. Watch for these: the north foot of the Swartberg Pass and Prince Albert (near 33.25 S); Seweweekspoort and the Elandsberg at Ladismith (21.27 E, close to the west edge); Tsitsikamma east of 24.00 E. Keep the shared edge at 33.75 S unless both boxes move together, so no route is in both. If a box grows more than 20%, or the counts would change the build order, tell the owner before going on.
- [ ] **Step 4: Choose the outline areas.** Take one per protected area or forest that holds at least one counted relation or named path, and that a hiker would recognise by name. Expected for the Garden Route: Outeniqua, Wilderness, Goudveld, Diepwalle, Harkerville, Robberg, Nature's Valley and Tsitsikamma. Expected for the Little Karoo: Swartberg and Gamkaberg. If one OSM polygon holds several sections (for example, the whole Garden Route National Park as one multipolygon), give each section a `clip` box `[W, S, E, N]` that cuts it out. A place with no polygon gets no area; its routes go to "Other routes".
- [ ] **Step 5: Look up declination** with WMM-2025 for 2027.0 at the centre of each region's `focus`. Use NOAA's calculator (`https://www.ngdc.noaa.gov/geomag/calculators/magcalc.shtml`). If that refuses, use the `pygeomag` package in a scratch venv. Round to the nearest degree, as the other regions are. Record the value and the source.
- [ ] **Step 6: Set the forecast heights** from the counted peaks and the huts the trails use. The defaults, to be confirmed against the counts, are Garden Route 1,000 m and Little Karoo 1,500 m. Also record the values Task 2 gives the existing regions: Cape Town 1,000, Hex River 1,700, Cape Winelands 1,500, Cederberg 1,700 and Overberg 900 (owner question 3).
- [ ] **Step 7: Append `## Measured (Task 1)`** to this plan with: each box's counts, the final bbox and `focus`, the outline-area table (id, OSM type/id, name, `clip`), the declinations with their source, and the forecast heights.
- [ ] **Step 8: Commit** `tools/tiles/count-osm.sh` and the plan: "Counts of what OpenStreetMap has in the Garden Route and Little Karoo boxes".

### Task 2: Rescue numbers, forecast height and declination text per region

The five live regions only. The new regions come in Task 3, so they cannot be added without these fields.

**Files:**
- Create: `app/src/lib/map/rescue.ts`, `app/src/lib/map/rescue.test.ts`
- Modify: `app/src/lib/map/emergency.ts` (remove `RESCUE`; add `declinationText`), `app/src/lib/map/emergency.test.ts`, `app/src/lib/components/EmergencySheet.svelte`, `app/src/lib/map/region.ts` (`forecastHeightM` on `Region` and on each entry), `app/src/lib/map/region.test.ts`, `app/src/lib/map/forecast.ts`, `app/src/lib/map/forecast.test.ts`, `app/src/lib/components/MapToolbar.svelte`, `app/src/lib/components/MapToolbar.test.ts`

**Interfaces:**
- Produces:
  - `interface RescueSet { numbers: { name: string; number: string }[]; note: string | null; source: { title: string; url: string }; checked: string }`
  - `const RESCUE: Record<string, RescueSet>` keyed by region id; `rescueFor(regionId: string): RescueSet`, which throws `no rescue numbers for region <id>` for an unknown id.
  - `Region.forecastHeightM: number`
  - `declinationText(declination: number): string`, for example `"On a compass, add about 25° (declination here is about 25° west)."`. For an east declination it says "subtract" and "east".
  - `heightText(m: number): string`, for example `"1,700 m"`.

The Western Cape set is the one in today's `emergency.ts`: Wilderness Search and Rescue (Western Cape) 021 937 0300, and 112 from any cell phone. Its note is "Wilderness rescue in the Western Cape is free." Check the Western Cape Government's "Know who you can call in an emergency" page again and set `checked` to the day read. If the page has changed, use what it now says. All five live regions use that set.

- [ ] **Step 1: Write the failing tests.**
  - `rescue.test.ts`: every `REGIONS` id has a `RESCUE` entry with at least one number, a `source.url` and a `checked` date (Review Focus 4); `rescueFor('nowhere')` throws.
  - `emergency.test.ts`: `declinationText(-25)` gives the sentence above; `declinationText(3)` says subtract, east.
  - `region.test.ts`: every region has a `forecastHeightM` between 0 and 3,500; `regionById('cape-town').forecastHeightM === 1000`, `regionById('hex-river').forecastHeightM === 1700`.
  - `forecast.test.ts`: `forecastUrl(regionById('overberg'))` has `elevation=900`; `updateForecast` stores `heightM` equal to the region's; `heightText(1700) === '1,700 m'`.
  - `MapToolbar.test.ts`: if a saved Cape Town forecast has `heightM: 1700` and the region's height is now 1,000, the line reads "Cape Town, at about 1,700 m" (Review Focus 3). With no saved forecast it reads "…at about 1,000 m".
  - The EmergencySheet render test (or a new one) for `overberg`: shows 021 937 0300 and the Western Cape note.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/map src/lib/components/MapToolbar.test.ts`. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** EmergencySheet reads `$currentRegion` and shows `rescueFor(id).numbers`, then the note, then `declinationText($currentRegion.declination)` in place of the fixed sentence. Forecast heights: Cape Town 1,000, Hex River 1,700, Cape Winelands 1,500, Cederberg 1,700, Overberg 900, unless Task 1 recorded other values. MapToolbar shows the saved forecast's `heightM` when it is for the current region, otherwise the region's `forecastHeightM`, through `heightText`.
- [ ] **Step 4: Run** the same tests, then `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** "Rescue numbers, forecast height and the compass note belong to each region".

### Task 3: The two regions in the config, the code and the test pins

**Files:**
- Modify: `tools/tiles/regions.json` (new comment; two entries with `"areas": []` for now), `app/src/lib/map/region.ts` (two `REGIONS` entries), `app/src/lib/map/rescue.ts` (both use the Western Cape set), `app/e2e/backdrop.spec.ts` (`REGIONS`), `app/native-build.test.ts` (region regex), `app/scripts/native-assets.test.ts` (region list), `app/src/lib/data/search-sources.test.ts` (region list and the per-region file lists, including `places-<region>.json` if `places` made `loadPlaces` fetch it), `app/scripts/area-shapes.ts` (nothing unless Task 5 needs it)

**Interfaces:**
- Consumes: Task 1's bbox, `focus`, declination and forecast height; Task 2's `forecastHeightM` and `RESCUE`.
- Produces: `regionById('garden-route')` and `regionById('little-karoo')`.

The new `regions.json` comment: "Each region is a standalone map, not a tile of a continuous surface. Its bbox is chosen for its hiking and its download size. `areas` lists the guide's area prefixes inside it, and is empty for a region the guide does not cover. Adding a region is an entry here plus a build run."

In `region.ts`, give each entry a one-line comment saying what it covers, as the existing entries have, and a declination comment naming WMM-2025 and the place. Garden Route goes after Overberg, then Little Karoo.

- [ ] **Step 1: Update the pins first** (`region.test.ts` already compares `REGIONS` with `regions.json`; add `garden-route` and `little-karoo` to the explicit lists in the files above). Run `cd app && npx vitest run`. Expected: FAIL where the code has no such regions.
- [ ] **Step 2: Add** both entries to `regions.json` and `REGIONS`, and the Western Cape rescue set to both.
- [ ] **Step 3: Run** `npx vitest run`. Expected: PASS. `npm run build:data`. Expected: no area problems. Both regions are empty, so nothing is listed yet.
- [ ] **Step 4: Commit** "Garden Route and Little Karoo regions in the region list (no map yet)". Do not push: the app would list regions with no files.

### Task 4: Locate the six guide routes that join these regions

This settles the spec's trap. Today `route-locations.json` has the Otter Trail and Robberg as `curated` (inside the Garden Route box). Gamkaberg and Elandsberg are `area-approx` at Anysberg's point, which the provenance gate holds out of the app. Donkey Trail and Swartberg are not located at all.

**Files:**
- Modify: `data/geocode-overrides.json`, `data/route-locations.json`, `data/geocode-report.md` (all written by the tool)

**Interfaces:**
- Produces: a `curated` or `osm-match` location inside the right box for each of these routes:
  - `cape-country--garden-route-little-karoo--otter-trail`
  - `cape-country--garden-route-little-karoo--robberg-trail`
  - `cape-country--garden-route-little-karoo--donkey-trail-1`
  - `cape-country--garden-route-little-karoo--swartberg`
  - `cape-country--cape-karoo--gamkaberg`
  - `cape-country--cape-karoo--elandsberg-stanley-s-light-trail`

- [ ] **Step 1: Run the match tier first.** In WSL: `cd tools/geocode && ./extract-osm-features.sh && python -m kaap_geocode.cli`. Read `data/geocode-report.md` for the six routes. Accept an `osm-match` only if the matched feature is the trail or its start, not just a same-named place.
- [ ] **Step 2: Curate the rest.** Each override needs a `source` naming the OSM object and the extract date, and a `note` saying which point it is.
  - Donkey Trail: its start at the operator's Groenfontein base, as the operator's page names it.
  - Swartberg: the guide page points to CapeNature's Swartberg reserve. Pin the start of the Swartberg Hiking Trail at De Hoek, which CapeNature's info sheet names.
  - Gamkaberg: the reserve office.
  - Elandsberg Stanley's Light: the trail's start at Ladismith, as the guide gives it.

  Check the Otter Trail's existing pin: it is at the Storms River Mouth end, inside the box. Anysberg stays where it is, outside every box.
- [ ] **Step 3: Run** `cd app && npm run build:data`. Then check with a one-off `tsx` snippet (not committed) that `entriesInRegion(index, regionById('garden-route'))` holds Otter and Robberg and neither Donkey nor Swartberg, and that `little-karoo` holds Donkey, Swartberg, Gamkaberg and Elandsberg, and not Anysberg. Expected: exactly that.
- [ ] **Step 4: Commit** "The Donkey Trail, Swartberg, Gamkaberg and Elandsberg are located in the Little Karoo".

### Task 5: Areas from OSM park outlines

Spec pipeline change 1.

**Files:**
- Create: `tools/network/osm_area_outlines.py`, `tools/network/test_osm_area_outlines.py`, `tools/network/build-area-outlines.sh`
- Modify: `app/src/lib/data/area-map.ts` (`AreasFile` and the area entry type), `app/scripts/trails.ts` (`outlineAreaNames`, the names passed to `areaPathAt`), `app/scripts/transform.ts` (`validateAreas`; pass the areas file to `withTrails`), `app/scripts/transform.test.ts`, `app/scripts/trails.test.ts` (or wherever `areaPathAt` is tested)

**Interfaces:**
- Produces:
  - The area entry gains `osm?: string` (`"relation/123"` or `"way/123"`) and `clip?: [number, number, number, number]`. `AreasFile` gains `refile?: string[]`, which is used by Task 6.
  - An **outline area** is one whose id starts with `<regionId>--` for a region in `REGIONS`. Its shape comes from OSM (with `osm`) or is drawn by hand (without it). Its id must equal `` `${regionId}--${slugify(short)}` ``.
  - `outlineAreaNames(file: AreasFile): Map<string, string[]>`: area id to `[region.label, area.short]`, so `areaIdOf` of that path is the id.
  - `trailRoutes` and `withTrails` take `areas: AreasFile`. The names map given to `areaPathAt` is `outlineAreaNames(areas)` overlaid with `areaNamesOf(guides)`, so a guide's spelling still wins for guide areas.
  - Python: `outline(features: list[dict], box: tuple[float, float, float, float], clip: tuple | None) -> list[list[float]]`, which returns a closed ring. `merge_into(collection: dict, area_id: str, ring: list, replace: bool) -> dict`. CLI: `python3 osm_area_outlines.py <in.geojsonseq> <area-id> W S E N <areas.geojson> [--clip W S E N] [--replace]`.
  - `build-area-outlines.sh <region>` (WSL). For each `areas.json` entry with the region's prefix and an `osm`, it runs `osmium getid -r` on the extract, then `osmium export -a type,id -f geojsonseq`, then the Python CLI. It skips an id already in `areas.geojson` unless given `--replace <id>`, which keeps hand corrections.

`outline`: union the feature's polygons (shapely, as in `$WORK/venv`), cut to the region box and to `clip` if given, and take the largest polygon's outer ring (holes dropped). Simplify at 0.0002° preserving topology, and round coordinates to 5 decimals.

- [ ] **Step 1: Write the failing Python tests** in `test_osm_area_outlines.py`:
  - A square half outside the box comes back cut at the box edge.
  - A two-part multipolygon with `clip` around the smaller part returns that part.
  - The ring is closed and has at most 5 decimals.
  - `merge_into` with an existing id and `replace=False` leaves the existing feature unchanged; with `replace=True` it swaps it.
  - Empty input raises `ValueError` naming the area id.
- [ ] **Step 2: Run** `wsl -d Ubuntu -- bash -lc 'cd /mnt/c/.../tools/network && ~/kaapspoor-tiles/venv/bin/pytest test_osm_area_outlines.py -q'`. Expected: FAIL (no module).
- [ ] **Step 3: Implement** `osm_area_outlines.py` and `build-area-outlines.sh`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Write the failing TypeScript tests.**
  - `areaPathAt` with a shape `garden-route--robberg` and names from `outlineAreaNames` returns `['Garden Route', 'Robberg']`, and `areaIdOf({ area: that })` is `'garden-route--robberg'`.
  - A point in both a large `garden-route--harkerville` shape and a smaller nested `garden-route--robberg` shape files under Robberg (Review Focus 2).
  - A point in no shape returns `['garden-route']` (Review Focus 2).
  - `validateAreas` accepts an outline area with `popular: []`, and reports `area garden-route--robberg-nr: id does not match garden-route--robberg` when the id and `short` disagree.
- [ ] **Step 6: Run** `cd app && npx vitest run scripts`. Expected: FAIL. **Implement.** **Run** again. Expected: PASS. Then `npm run build:data`. Expected: no change to any existing region's routes. Diff `static/data/routes-index.json` areas before and after for the five live regions; expect them identical.
- [ ] **Step 7: Commit** "An area can be a park's outline from OpenStreetMap, named by the area list when no guide names it".

### Task 6: Guide routes filed by the outline that holds them

The guide area `garden-route--little-karoo` spans both regions, and `cape-karoo` reaches Anysberg. Without refiling, the Otter Trail would sit in its own "Garden Route and Little Karoo" area beside the park areas, and that guide area would need one shape across two regions.

**Files:**
- Modify: `app/scripts/trails.ts` (`refileGuideAreas`), `app/scripts/transform.ts` (call it in `withTrails`; `validateAreas` check), `app/scripts/transform.test.ts`, `data/areas.json` (`"refile": ["cape-country--garden-route-little-karoo", "cape-country--cape-karoo"]`)

**Interfaces:**
- Consumes: `outlineAreaNames`, `areaPathAt` (Task 5); `regionAt` (`region.ts`).
- Produces: `refileGuideAreas<T extends { coords: { lat: number; lon: number } | null; area: string[] }>(items: T[], refile: string[], shapes, names: Map<string, string[]>): T[]`. A located item whose `areaIdOf` is in `refile` gets `area = areaPathAt([lon, lat], shapes, names, regionAt(coords).id)`. An unlocated one is returned unchanged. Route ids never change. It is applied to both the index entries and the content entries.

- [ ] **Step 1: Write the failing tests.**
  - An Otter-like entry at (23.84, -34.01) in guide area `['cape-country', 'garden-route--little-karoo']`, with a `garden-route--tsitsikamma` shape around it, comes back with area `['Garden Route', 'Tsitsikamma']` and the same id.
  - An entry in an area not in `refile` is untouched.
  - `validateAreas` reports `route cape-country--garden-route-little-karoo--donkey-trail-1 is in refiled guide area cape-country--garden-route-little-karoo and has no location` for an unlocated member (Review Focus 1).
  - `entriesInRegion` on the refiled index puts no Donkey entry in `garden-route`.
- [ ] **Step 2: Run** `cd app && npx vitest run scripts`. Expected: FAIL.
- [ ] **Step 3: Implement**, and add `refile` to `data/areas.json`.
- [ ] **Step 4: Run** the tests. Expected: PASS. `npm run build:data`. Expected: it passes, because Task 4 located every member. The six routes are filed under `['Garden Route' | 'Little Karoo', <outline or region>]`.
- [ ] **Step 5: Commit** "Guide routes in an area split across two regions are filed by the park they are in".

### Task 7: A purpose with nothing to show is not offered

Spec pipeline change 9. Today `PurposeCards` "says when there are none, and still lets it be chosen".

**Files:**
- Modify: the purpose card component and its test (`app/src/lib/components/PurposeCards*.ts`/`.svelte`; find the "still lets it be chosen" test), `app/src/lib/components/PurposeControl.svelte` if it opens a purpose directly

**Interfaces:**
- Consumes: `PURPOSES` (`app/src/lib/data/purposes.ts`): `routes()`, `places()`, `listsPlaces`; the region's overviews.
- Produces: a card is disabled (`aria-disabled="true"`, not clickable) and reads "None in <region label> yet" when its purpose has no routes, no places (if `listsPlaces`) and no overview for the region. A card with an overview stays choosable even with an empty list, because the overview is something to show.

- [ ] **Step 1: Change the test.** In a region whose index has no graded route and no scrambles overview, the Scrambles card has `aria-disabled="true"`, reads "None in Garden Route yet", and a click leaves the purpose unset (Review Focus 5). Multi-day with one hike stays enabled.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/components`. Expected: FAIL.
- [ ] **Step 3: Implement.** If the stored purpose is a disabled one when the region changes, clear it as choosing it again would.
- [ ] **Step 4: Run** the tests. Expected: PASS. Then run the purposes e2e for the existing regions: `npx playwright test e2e/purposes.spec.ts --workers=2`. Expected: PASS. No live region loses a card, because each has content or an overview.
- [ ] **Step 5: Commit** "A purpose with nothing in the region says so and is not opened".

### Task 8: Build the Garden Route

**Files:**
- Create: `data/network-garden-route.geojson`, `tools/network/garden-route-osm-routes.json`, `tools/network/garden-route-osm-paths.json`, `data/map-names-garden-route.json`
- Modify: `data/areas.json` (outline entries from Task 1), `data/areas.geojson`, `tools/tiles/regions.json` (`"areas": ["cape-country/garden-route--little-karoo"]`), `app/src/lib/map/tile-regions.json`, `tools/tiles/README.md` (Measured table), `tools/network/osm_named_paths.py` (only if a bike trail gets through by name)

**Interfaces:**
- Consumes: Tasks 1 to 6.
- Produces: `app/static/tiles/{trails,contours,hillshade,terrain}-garden-route.pmtiles` (git-ignored) and the committed data above.

- [ ] **Step 1: Build the archives in WSL,** from `tools/tiles`: `./build-trails.sh garden-route` (this includes pois and parks), `./build-contours.sh garden-route` (it downloads the new Copernicus cells), `./build-hillshade.sh garden-route`, `./build-terrain.sh garden-route`, then `node report-size.mjs`. Expected: `verify-layers.sh` passes for trails (with `parks`, `parks_label` and `pois`) and contours; hillshade under 30 MB; the total within the spec's 35-50 MB estimate, and under 70 MB (otherwise stop; see Global Constraints).
- [ ] **Step 2: Read** `$WORK/work/pois-garden-route-drops.txt`. Expected: no real mountain hut in it. If one is, the rule needs fixing before going on.
- [ ] **Step 3: Build the network:** `sh tools/network/build-osm-routes.sh garden-route <tmp>`, then `build_network.py` as for the Overberg (from the OSM routes and named-paths files). Look through `garden-route-osm-paths.json` for bike trails named in a way the `BIKE_NAME` pattern misses (Harkerville and Diepwalle have MTB routes). Add only real misses, with a test in `test_osm_named_paths.py`.
- [ ] **Step 4: Add the outline areas** to `data/areas.json`: id `garden-route--<slug of short>`, `name`, `short`, `osm`, optional `clip`, `parent: null`, `overview: ""`, `popular: []`, and a `color` chosen as the Overberg's was, different from its neighbours. Then `build-area-outlines.sh garden-route`. Open the shapes over the map in `npm run dev` and correct any wash that is plainly wrong by hand in `areas.geojson`.
- [ ] **Step 5: Run** `cd app && npm run names && npm run build:data && npm run tiles:list`. Expected: no area or route problems; the tile list includes `garden-route`. Check `git diff data/map-names-*.json`: only the new file should be added, so revert any unrelated rewrites.
- [ ] **Step 6: Check in `npm run dev`:**
  - The Garden Route opens on its `focus`.
  - "Hiking areas" lists the outline areas. The Otter Trail is under Tsitsikamma and Robberg under Robberg.
  - No Little Karoo route is listed, and no Cape route.
  - Routes outside every outline are under "Other routes".
- [ ] **Step 7: Record** the four sizes in the README's Measured table. **Commit** "The Garden Route: its own map from George to Storms River, with <n> mapped routes in <m> park areas".

### Task 9: Build the Little Karoo

Task 8's steps with `little-karoo`. The differences:

- Its outline areas are Task 1's Little Karoo list (expected: Swartberg and Gamkaberg). `regions.json` gets `"areas": ["cape-country/garden-route--little-karoo", "cape-country/cape-karoo"]`.
- Its estimate is 60-67 MB, the largest yet after the Hex. If Step 1 reports more than 70 MB, stop and offer the owner the contour or hillshade lever.
- At Step 6, check that the Donkey Trail, Swartberg, Gamkaberg and Elandsberg are listed here; that Anysberg is listed nowhere; and that moving the map south across 33.75 S brings up the Garden Route.
- Commit "The Little Karoo: its own map from Ladismith to Meiringspoort, with <n> mapped routes".

### Task 10: Place cards

**Files:**
- Create: `data/places-garden-route.json`, `data/places-little-karoo.json`

**Interfaces:**
- Consumes: `PlaceEntry` and `validatePlaces` from the `places` branch; the `parks` features in the Task 8 and 9 trails archives.

- [ ] **Step 1: Garden Route.** From `gardenroute-magaliesberg.json`, take the nine Garden Route places: Tsitsikamma, Nature's Valley, Wilderness, Diepwalle, Harkerville and Kranshoek, Goudveld, Featherbed, Robberg and Outeniqua.
  - Join each to its `parks` feature's `osm_id`, read from the decoded tiles as the places plan's Task 8 did.
  - Drop every item in the research's `conflicts`, and any field resting on a page not read in full.
  - For the SANParks sections, drop fees, hours, rules and closures unless a SANParks page supports them (Global Constraints).
  - Fill `routes` with the route ids that start inside each place.
- [ ] **Step 2: Little Karoo.** No research exists yet. Research the Swartberg and Gamkaberg nature reserves (CapeNature's pages) and Groenfontein if it has a `parks` outline, under `BRIEF.md`. Write the research to `KaapSpoor-reviews\places-research\research\little-karoo.json`, then build the cards as in Step 1.
- [ ] **Step 3: Run** `cd app && npm run build:data`. Expected: no place problems.
- [ ] **Step 4: Show the owner every card's text** in one message, place by place, and wait for their yes.
- [ ] **Step 5: Commit** "Place cards for the Garden Route and the Little Karoo".

### Task 11: Little Karoo multi-day hikes

**Files:**
- Create: `data/multi-day-little-karoo.json`, `data/multi-day-little-karoo.geojson` (by `tools/multi-day/build.py`), `tools/network/little-karoo-multi-day-routes.json`
- Modify: `data/network-little-karoo.geojson` (via `build_network.py --add`), `data/route-same-as.json` if a network route needs pairing with its guide entry

**Interfaces:**
- Consumes: the multi-day model in `data/multi-day-cederberg.json` (`id`, `name`, `basis`, `route`, `closure`, `line`, `days`, `waypoints`, `text`, `variants`, `sources`, `permits`) and `tools/multi-day/build.py`.
- `route` is the id the route entry ends up with. That is the guide id when `trailRoutes` merges the network route into a guide entry (Donkey Trail), and otherwise `little-karoo--<id>`.

Hikes, from `multi-day-new.json`:
- Swartberg Hiking Trail (CapeNature). Its `closure` is CapeNature's words on Ou Tol hut and Gamkaskloof, with the date read. The total is left out, because the info sheet contradicts itself.
- Tierkloof (CapeNature). No closure.
- Donkey Trail. Include it only if the owner says yes (owner question 2). It uses the operator's day figures. Its `closure` is CapeNature's Gamkaskloof notice, and its text says the operator's page gives no status.

- [ ] **Step 1: Lines, down the ladder, for each hike.** First the network: a counted relation or named path from Task 1. Then targeted OSM ways through the places the managing body names, written into `little-karoo-multi-day-routes.json` with a `source` naming the ways. Then only dashed DEM inference through named points (`basis: approximate`). Never a stranger's GPX.
- [ ] **Step 2: Write** `multi-day-little-karoo.json`. Each fact is checked again on its cited page today, and `checked` is today's date.
- [ ] **Step 3: Run** `build_network.py --add` (never rebuild the network from scratch once areas reference it), then `python tools/multi-day/build.py little-karoo`, then `cd app && npm run build:data`. Expected: no problems; the Multi-day card lists each hike with its days.
- [ ] **Step 4: Commit** "Little Karoo multi-day hikes: the Swartberg Hiking Trail, Tierkloof<, the Donkey Trail>".

### Task 12: Garden Route multi-day hikes (only with SANParks' own pages)

Gated by owner question 1. If the owner has not saved SANParks' pages into `multi day hikes/` by the time Task 11 is done, skip this task. The Garden Route then ships with no multi-day hikes, and its Multi-day card says "None in Garden Route yet".

**Files:** as in Task 11, with `garden-route`.

- [ ] **Step 1: Read each saved page in full.** For each of the Otter, Outeniqua and Harkerville Coast trails, take the status in SANParks' words with its date. A trail whose status comes only from a third party stays out.
- [ ] **Step 2: Follow Task 11's Steps 1 to 3.** The Otter Trail's `route` is the guide id `cape-country--garden-route-little-karoo--otter-trail`. Leave out the day-5 distance and the total, because the sources conflict.
- [ ] **Step 3: Commit** "Garden Route multi-day hikes: <names>, with SANParks' notices".

### Task 13: Overviews and landmarks

**Files:**
- Create: `data/overviews-garden-route.json`, `data/overviews-little-karoo.json`, `data/landmarks-garden-route.json`, `data/landmarks-little-karoo.json` (either landmarks file may hold an empty list)

**Interfaces:**
- Consumes: the overviews format in `data/overviews-overberg.json` (`region`, `checked`, `overviews.<purpose>.intro`, `find[]`), and `readOverviews`/`validateOverviews` in `transform.ts`.

- [ ] **Step 1: Write the Multi-day and Explore overviews** only where the region has content for them. Use no Scrambles overview, so Task 7 keeps that card closed. Take everything from the sources already cited in Tasks 10 to 12.
- [ ] **Step 2: Landmarks:** huts and named points (Bothashoek, Ou Tol, Oukraal, the Otter huts if Task 12 ran), each with only what a cited page says about it.
- [ ] **Step 3: Run** `cd app && npm run build:data`. Expected: no problems.
- [ ] **Step 4: Show the owner** the overview text and wait for their yes.
- [ ] **Step 5: Commit** "Overviews and landmarks for the Garden Route and the Little Karoo".

### Task 14: End-to-end checks

**Files:**
- Create: `app/e2e/garden-route.spec.ts`

- [ ] **Step 1: Write the spec,** modelled on `e2e/winelands.spec.ts`:
  - Stored region `garden-route`: the map is ready; "Hiking areas" shows the Tsitsikamma and Robberg buttons; Tsitsikamma's list holds the Otter Trail; no `Donkey` route-link anywhere in the region.
  - Stored region `little-karoo`: the Donkey Trail (if Task 11 took it), Swartberg and Gamkaberg are listed.
  - The Emergency sheet in `little-karoo` shows 021 937 0300 and the declination sentence for the region's value.
  - In `garden-route`, the Scrambles card is disabled unless the region has graded routes.
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/garden-route.spec.ts --workers=2`. Expected: PASS.
- [ ] **Step 3: Run everything,** in the foreground with nothing heavy alongside:
  - `npx vitest run`
  - `npx playwright test --workers=2 --shard=1/2`, then `--shard=2/2`
  - `npm run test:subpath`
  - in WSL: `pytest` in `tools/tiles` and `tools/network`

  Expected: all PASS.
- [ ] **Step 4: Commit** "e2e: the Garden Route and the Little Karoo".

### Task 15: Release (each step needs the owner's yes)

- [ ] **Step 1: GitHub releases.** Create `tiles-garden-route-v1` and `tiles-little-karoo-v1`, each holding `trails`, `contours`, `hillshade` and `terrain` for its region plus `fonts.tar.gz`, not marked Latest (`gh release create … --latest=false`). Set `REGIONS` in `.github/actions/map-files/action.yml` to `… overberg-v2 garden-route-v1 little-karoo-v1`. If `places` bumped another region's release, keep its number. Expected: `gh release view` lists all five assets for each.
- [ ] **Step 2: R2.** `cd app && npm run tiles:publish`, then `npm run tiles:check`. Expected: every archive in the list is on `tiles.spoorsny.app`.
- [ ] **Step 3: Commit** the action change: "Map files: the Garden Route and Little Karoo releases".
- [ ] **Step 4: Push.** Merge `new-regions-1` into `main` and push. Expected: deploy and CI green; on `https://spoorsny.app`, the map moves into both regions, and each lists its areas.
- [ ] **Step 5: Phone.** `npm run build:native`; install; download both regions on Wi-Fi; then check them with no signal. Expected: the map, routes and the Emergency sheet work offline.
- [ ] **Step 6: Update the memory notes** (a new region note, `MEMORY.md` index) with what went live, the release numbers, and anything still waiting (SANParks pages, the Donkey Trail operator).

---

## Owner questions (before Tasks 11-12; nothing earlier waits on them)

1. **SANParks pages.** sanparks.org refuses fetches. Please save these pages into `multi day hikes/`: the Otter, Outeniqua and Harkerville Coast trail pages, any closure notices for them, and the Garden Route National Park tariff page. Without them those three hikes, and SANParks' fees on the place cards, wait (Task 12).
2. **Donkey Trail.** The operator's page gives no status, and CapeNature says Gamkaskloof, which the trail enters, is closed. Should the trail go in with CapeNature's notice at the top and a line saying the operator's page gives no status? Or should it stay out until the operator is asked?
3. **Forecast heights for the live regions.** These move to Cape Town 1,000 m, Overberg 900 m and Cape Winelands 1,500 m (from 1,700 m everywhere); Hex River and Cederberg stay at 1,700 m. Are those right?

## Owner answers (2026-12-21)

- Forecast heights: agreed — Cape Town 1,000 m, Overberg 900 m, Winelands 1,500 m, Hex River and Cederberg 1,700 m.
- SANParks pages: the owner saved the Otter Trail, Garden Route "Hikes, Walks & Trails" and Harkerville Forest pages; their content is in `multi day hikes/sanparks-garden-route-2026-12-21.md` (git-ignored folder; read it there). Findings: Otter days 4.8/7.9/7.7/13.8/10.8 km = 45 km (the page's intro says 42 km); ages 12–65; medical certificate compulsory. Harkerville coast trail 24 km on one SANParks page, 26 km on another. Salt River via Keurpad is closed per SANParks ("recent floods in the Nature's Valley area"). No SANParks closure notice for Outeniqua or Harkerville on these pages, so the third-party closure reports stay out. The park's Rates & Entry Fees page is still not saved: SANParks fees wait.
- Donkey Trail: no answer yet.
- Donkey Trail: owner unsure, so it is left out at release; revisit once the operator or CapeNature confirms Gamkaskloof access.
- Closure dates (owner warning): every closure and reopening shown carries the notice's date and our check date; undated or months-old notices are flagged "may have changed"; where an older official notice and a newer dated report disagree, list both dates for the owner rather than silently picking.
