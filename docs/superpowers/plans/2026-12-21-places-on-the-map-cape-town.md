# Places on the Map — Cape Town Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cape Town's map shows forests, gardens, reserves and parks by name and outline, every named trail, and which trails are for bikes; tapping a place opens a researched card; Skeleton Gorge and Nursery Ravine are two routes.

**Architecture:** A new `parks` layer is built into the trails archive the way `pois` is (osmium → a tested Python classifier → tippecanoe → tile-join). Our own outlines for places OSM lacks live in `data/places.geojson` and are drawn by the same style through a GeoJSON source. Place text lives in `data/places-<region>.json`, validated and copied by `app/scripts/transform.ts`, and opens in the existing `InfoCard`. The route split is a data override applied before `transform`.

**Tech Stack:** Planetiler YAML profile, osmium, Python 3 + pytest, tippecanoe/tile-join (WSL Ubuntu), SvelteKit + Svelte 5, MapLibre GL, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-places-on-the-map-design.md`

## Global Constraints

- Cape Town only in this plan. The profile and style changes are shared, but no other region is rebuilt here.
- No `Co-Authored-By: Claude` trailer on commits (owner's standing rule).
- Colours from the fynbos palette (`app/src/app.css` tokens for UI; the map's own drawing stays cartographic). Never cream, terracotta or warm clay for new UI.
- Every place card entry has at least one source and a `checked` date; the build fails otherwise. No darklife.co.za, no AllTrails.
- An archive without the `parks` layer or the new path attributes (a phone's older download) must draw nothing new and log no error.
- Each GitHub release upload, `tiles:publish`, push and server deploy waits for the owner's yes.
- Work on a branch `places` in a worktree; `route-lines.geojson` is committed (never leave it uncommitted).

## Review Focus

1. **An older Cape Town archive with no `parks` layer** (a phone that downloaded before this): the map draws as before, no console errors. Test in Task 4.
2. **A tap on a footpath inside Kirstenbosch** opens the path's info, not the garden's card; a tap on empty ground inside the national park closes the card. Test in Task 6.
3. **Nested places** (Kirstenbosch inside a national-park or protected-area outline): the smaller place's card opens. Test in Task 6.
4. **An OSM park with no entry in `places-cape-town.json`** opens a name-and-kind card, never an empty or broken one. Test in Task 6.
5. **A hike already logged on the old Skeleton id** still opens Skeleton Gorge after the split, and the Nursery Ravine segment no longer belongs to it. Test in Task 1.

---

### Task 1: Skeleton Gorge and Nursery Ravine as two routes

**Files:**
- Create: `data/route-splits.json`, `app/scripts/route-splits.ts`, `app/scripts/route-splits.test.ts`
- Modify: `app/scripts/transform.ts` (`main()`: apply splits to `raw` before `transform`), `data/route-lines.geojson` (Nursery segment), `data/route-locations.json` (new id), `data/areas.json` (check popular)

**Interfaces:**
- Produces: `applySplits(raw: RawDataset, splits: RouteSplits): RawDataset` and `type RouteSplits = { splits: { from: string; into: { slug: string; title: string; sections: string[]; grade?: string }[] }[] }`.

`data/route-splits.json`:

```json
{
  "comment": "One guide page that describes two routes. Each part keeps the page's url and only the named sections; the first part keeps the original slug so logged hikes and links still resolve.",
  "splits": [{
    "from": "skeleton-gorge",
    "into": [
      { "slug": "skeleton-gorge", "title": "Skeleton Gorge", "sections": ["Location", "Overview", "Skeleton Gorge and Smuts Track", "Route Description"] },
      { "slug": "nursery-ravine", "title": "Nursery Ravine", "sections": ["Location", "Overview", "Nursery Ravine", "Route Description"] }
    ]
  }]
}
```

The scraped section key is `"Nursery Ravine"`, and its text holds a `"Skeleton Gorge and Smuts Track:"` heading in-line. `applySplits` splits that text at the heading line so each part gets only its own prose. Section names in the file refer to the split result.

- [ ] **Step 1: Write the failing tests** in `route-splits.test.ts`:
  - `applySplits` on a raw dataset containing the real Skeleton record yields two routes, slugs `skeleton-gorge` and `nursery-ravine`, same `area`, same `url`.
  - `skeleton-gorge`'s `description` contains `"Smuts track"` and not `"ladder at the top which some dogs"`; `nursery-ravine`'s the reverse.
  - Both keep `stats` (Height gain `"580m : from 160m to 740m"`) and the grade `"1 **..."`.
  - A dataset without the `from` slug is returned unchanged; a split whose section name does not exist throws, naming it.
- [ ] **Step 2: Run** `cd app && npx vitest run scripts/route-splits.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `applySplits`** in `app/scripts/route-splits.ts`, and call it in `transform.ts` `main()` on `raw` when `data/route-splits.json` exists.
- [ ] **Step 4: Move the line.** In `data/route-lines.geojson`, the feature with `segmentId` `table-mountain--newlands-east--skeleton-gorge/main/nursery-ravine` gets `routeId` `table-mountain--newlands-east--nursery-ravine` and `segmentId` `table-mountain--newlands-east--nursery-ravine/main/nursery-ravine`. Add the new id to `data/route-locations.json`, copying the Skeleton entry's location but placed at the Nursery segment's first coordinate. Keep Skeleton in `areas.json` popular.
- [ ] **Step 5: Run** `cd app && npx vitest run scripts/route-splits.test.ts && npm run build:data`. Expected: PASS, and the build log's route count rises by one with no junction warning for either route.
- [ ] **Step 6: Review-focus test (5).** Add to `route-splits.test.ts`: after `transform(applySplits(raw), …, lines)`, the index entry `table-mountain--newlands-east--skeleton-gorge` has one main segment named `Skeleton Gorge`, and `…--nursery-ravine` has `hasLine: true`. Run, PASS.
- [ ] **Step 7: Server seeding.** `RouteIndexLoader` seeds from `routes-index.json`. Run `cd server && ./mvnw -q test -Dtest=RouteIndexLoaderTest`. Expected: PASS (a new id is an insert; nothing is deleted). Note in the commit message that the server needs a deploy for reviews and hikes on Nursery Ravine.
- [ ] **Step 8: Commit** `data/route-splits.json data/route-lines.geojson data/route-locations.json app/scripts/route-splits.ts app/scripts/route-splits.test.ts app/scripts/transform.ts`: "Skeleton Gorge and Nursery Ravine are two routes".

### Task 2: The `parks` layer, built and classified

**Files:**
- Create: `tools/tiles/classify_parks.py`, `tools/tiles/test_classify_parks.py`, `tools/tiles/build-parks.sh`
- Modify: `tools/tiles/build-trails.sh` (call `build-parks.sh` after `build-pois.sh`), `tools/tiles/classify_pois.py` (`is_wild` accepts the new places), `tools/tiles/README.md` (a "Places (`parks`)" section)

**Interfaces:**
- Consumes: `_rings`, `_on_surface`, `_osm_id` from `classify_pois.py`.
- Produces: tile layers `parks` (polygons) and `parks_label` (points), each feature with `name` (string), `kind` (`national_park` | `reserve` | `garden` | `park` | `forest`), `ha` (integer hectares), `osm_id` (string, as `_osm_id` makes it, e.g. `w123` / `r456`). Python: `place_kind(tags) -> str | None`, `hectares(geom) -> float`, `run(in_geojsonseq, out_polys, out_labels)`.

Rules (`place_kind`), first match wins, `None` drops it:

| Tags | kind | Minimum size |
|---|---|---|
| `access` in (`private`, `no`) or `protection_title` contains "Private" with no `access` allowing the public | None | — |
| `boundary=national_park` | `national_park` | none |
| `leisure=nature_reserve` or `boundary=protected_area` with `protect_class` in 1–6 | `reserve` | 5 ha |
| `leisure=garden` and (`garden:type=botanical` or name contains "Botanical") | `garden` | none |
| `leisure=park` | `park` | 10 ha |
| `landuse=forest` with a `name` | `forest` | 10 ha |

Unnamed features are dropped. "Cape Floral Region Protected Areas" (a World Heritage outline) is dropped by name pattern "World Heritage" or `protection_title` "World Heritage Site", as `is_wild` already does for pois. Label point: `_on_surface` of the largest ring; label `minzoom` property `lz`: 9 for ≥ 2,000 ha, 11 for ≥ 200 ha, 12 for ≥ 20 ha, else 13.

- [ ] **Step 1: Write the failing tests** in `test_classify_parks.py`:
  - `place_kind({"leisure":"garden","name":"Kirstenbosch Botanical Gardens"}) == "garden"`
  - `place_kind({"landuse":"forest","name":"Tokai Forest"}) == "forest"`; with no name, `None`
  - `place_kind({"leisure":"park","name":"Batts Road Park"})` is `"park"`, but `run` drops it below 10 ha (fixture: a 0.5 ha square)
  - `place_kind({"leisure":"nature_reserve","name":"X","access":"private"}) is None`
  - `place_kind({"boundary":"national_park","name":"Table Mountain National Park"}) == "national_park"`
  - `hectares` of a 0.01° × 0.01° square at −34° is within 2% of 102 ha
  - `run` on a two-feature fixture writes one polygon and one label point per kept feature, with `lz` set by the size table
- [ ] **Step 2: Run** `cd tools/tiles && python -m pytest test_classify_parks.py -q`. Expected: FAIL (no module).
- [ ] **Step 3: Implement** `classify_parks.py` and `build-parks.sh`. `build-parks.sh <region>`: osmium `tags-filter` on `downloads/region.osm.pbf` clipped to the region bbox with `--strategy=smart` (`nwr/boundary=national_park,protected_area wr/leisure=nature_reserve,garden,park wr/landuse=forest`), then `osmium export -f geojsonseq`, `classify_parks.py`, tippecanoe (`-l parks` and `-l parks_label`, `-Z8 -z14`, `--no-feature-limit --no-tile-size-limit` only for labels; polygons simplified with `--simplification=4`), then `tile-join` into the region's trails archive, the same way `build-pois.sh` joins `pois`.
- [ ] **Step 4: `is_wild` in `classify_pois.py`** also accepts any feature `place_kind` keeps as `garden`, `forest` or `reserve`. The osmium filter in `build-pois.sh` line 42 gains `wr/leisure=garden wr/landuse=forest`. Add a `test_classify_pois.py` case: toilets 50 m inside a `leisure=garden` "Botanical" polygon in town are kept.
- [ ] **Step 5: Run** `cd tools/tiles && python -m pytest -q`. Expected: all PASS.
- [ ] **Step 6: Commit** "Trails archives carry places: parks, reserves, forests and botanical gardens".

### Task 3: Path names and bike trails in the archive

**Files:**
- Modify: `tools/tiles/profile/trails-profile.yml` (`paths`)

- [ ] **Step 1:** In `paths`, add `cycleway` to `include_when.highway`, and attributes `bicycle` and `mtb:scale`.
- [ ] **Step 2: Build** Cape Town's trails archive in WSL: `wsl -d Ubuntu -- bash -lc 'cd /mnt/c/Users/keega/Documents/KaapSpoor/tools/tiles && ./build-trails.sh cape-town'`. Expected: it finishes, and `./verify-layers.sh cape-town` (extend it) lists `parks` and `parks_label`.
- [ ] **Step 3: Check the content.** Decode one z14 tile over Kirstenbosch (18.43, −33.987) and one over Tokai (18.41, −34.06) with `pmtiles show`/`tippecanoe-decode`. Expected: `parks` holds "Kirstenbosch Botanical Gardens" (garden) and "Tokai Forest" (forest); some `paths` features carry `mtb:scale` or `bicycle`; Yellowwood Trail has a `name`.
- [ ] **Step 4:** `node tools/tiles/report-size.mjs`, and add the row to the README's size table. Expected growth under 10% of the trails archive; if more, raise the park thresholds before going on.
- [ ] **Step 5: Commit** "Paths carry bike tags; cycleways join the trails" (profile, verify-layers.sh, README).

### Task 4: Drawing places, all trail names and bike trails

**Files:**
- Modify: `app/src/lib/map/style.ts`, `app/src/lib/map/style.test.ts`, `app/src/lib/map/detail.ts` (new layers join the detail slider's list where paths do)

**Interfaces:**
- Produces: layer ids `parks-fill`, `parks-outline`, `parks-label`, `paths-bike-shared`, `paths-bike-only`, `paths-named-all`; exported `PLACE_LAYERS = ['parks-label', 'parks-outline', 'own-places-label', 'own-places-outline']` (the own-places ones are added in Task 5); exported `bikeState(p): 'foot' | 'shared' | 'bike'` with its MapLibre expression twin `BIKE_STATE`.

Rules:
- `bike` = `foot=no`, or `highway=cycleway` and `foot` not in (`yes`, `designated`, `permissive`).
- `shared` = not `bike`, and (`bicycle` in (`designated`, `yes`, `permissive`) or `mtb:scale` present).
- `foot` = everything else: drawn exactly as `paths` is today.
- `paths` is filtered to `foot` + `shared`, so a bike-only line is drawn only by `paths-bike-only` in its own colour (`#6b4f8a`, solid, 0.8→1.6 px). `paths-bike-shared` draws a small bike icon along the line from z14 (`symbol-placement: line`, spacing 300), over the ordinary path line.
- `parks-fill`: `fill-opacity` 0.06, from z9; `parks-outline`: 1 px, dashed `[4, 2]`, opacity 0.6, colour by kind (`national_park`/`reserve` `#2f5d4e`, `forest` `#3f6b3a`, `garden` `#4f7d5a`, `park` `#6a7f5a`); `parks-label`: from `parks_label`, `minzoom` 9, filtered `['>=', ['zoom'], ['get', 'lz']]`, italic-free Open Sans Regular, 11→14 px by zoom, letter-spacing 0.05, colour as its outline, `symbol-sort-key` above peaks-minor but below route pins.
- `paths-named-all`: every named path, `minzoom` 14, `symbol-sort-key` 2 (the referenced tier `paths-named` stays at 1 and minzoom 13), text colour lighter than `paths-named` (`#8f7a68`).

- [ ] **Step 1: Write the failing tests** in `style.test.ts`:
  - `bikeState({highway:'path', foot:'no'}) === 'bike'`; `({highway:'path', 'mtb:scale':'2'}) === 'shared'`; `({highway:'cycleway', foot:'yes'}) === 'shared'`; `({highway:'footway'}) === 'foot'`
  - `BIKE_STATE` evaluated with `maplibre-gl`'s `expression.createExpression` gives the same answers for the same four.
  - The style has the six new layers; `parks-label`'s source-layer is `parks_label`; `paths-named-all` has minzoom 14 and a sort key greater than `paths-named`'s.
  - Review-focus (1): build a style, load it in the existing MapLibre test harness against a stub archive with no `parks` layer and no bike attributes (the old `tiles-cape-town-v2` metadata). Expected: no `error` events, and `paths` renders the same feature count as before.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/map/style.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** in `style.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `npx vitest run src/lib/map` (all map tests). Expected: PASS.
- [ ] **Step 5: Look at it.** `npm run dev` with the local Cape Town archive from Task 3; Playwright screenshots at the opening view, z12 and z15 over Kirstenbosch, Tokai and Newlands, at 390×844 and 1440×900, saved to `C:\Users\keega\Documents\places-check\`. Check: place names are readable without hiding peaks or route pins; outlines don't drown the area washes; bike trails stand out in Tokai. Adjust values, keeping the tests green.
- [ ] **Step 6: Commit** "The map names forests, gardens and reserves, every trail, and which trails are for bikes".

### Task 5: Our own outlines where OSM has none

**Files:**
- Create: `data/places.geojson`
- Modify: `app/scripts/transform.ts` (copy to `static/data/places.geojson`), `app/src/lib/components/MapView.svelte` (add the `own-places` GeoJSON source and its `own-places-fill`, `own-places-outline`, `own-places-label` layers, styled from the same paint definitions as the `parks-*` layers), `app/src/lib/map/style.ts` (export those paint definitions for reuse)

**Interfaces:**
- Produces: `data/places.geojson`, a FeatureCollection of Polygons with properties `{ id: string; name: string; kind: PlaceKind; ha: number; lz: number }`; ids `newlands-forest`, `cecilia-forest`.

- [ ] **Step 1: Draw the outlines.** From the OSM extract (`landuse=forest` unnamed polygons, the jeep tracks, the contour paths and the national park boundary around them) and SANParks' own descriptions, write the two polygons. Newlands Forest runs from the M3 up to the contour path between Newlands Ravine and Kirstenbosch's north boundary; Cecilia Forest runs from Rhodes Drive up to the contour path between Kirstenbosch's south boundary and Constantia Nek. Compute `ha` and `lz` with `classify_parks.hectares`.
- [ ] **Step 2: Render for the owner.** Save a PNG of both outlines over the map (Playwright, z13) to `C:\Users\keega\Documents\places-check\own-outlines.png`, and show it to the owner. Wait for corrections before going on.
- [ ] **Step 3: Write the failing test** in `app/scripts/transform.test.ts`: `validatePlaceShapes(fc)` returns problems for a feature missing `id`, `name` or a valid `kind`, and for duplicate ids; returns `[]` for the real file.
- [ ] **Step 4: Run** `cd app && npx vitest run scripts/transform.test.ts`. Expected: FAIL. Then implement `validatePlaceShapes` in `transform.ts`, call it in `main()` (throwing on problems), copy the file, add the source and layers in `MapView.svelte`. Run again. Expected: PASS.
- [ ] **Step 5: Commit** "Newlands and Cecilia Forest drawn where the map data has no outline".

### Task 6: Place cards on tap

**Files:**
- Create: `data/places-cape-town.json` (an empty `{ "region": "cape-town", "places": [] }` for now; filled in Task 8), `app/src/lib/map/places.ts`, `app/src/lib/map/places.test.ts`
- Modify: `app/scripts/transform.ts` (`readPlaces`, `validatePlaces`, copy `places-<region>.json` for every region, empty when absent), `app/src/lib/map/info-card.ts` (`Card.sections`, `Card.checked`), `app/src/lib/components/InfoCard.svelte` (render them), `app/src/lib/components/MapView.svelte` (tap handling), the `cards` helper MapView uses (`showPlace`)

**Interfaces:**
- Produces:
  - `interface PlaceEntry { id?: string; osmId?: string; name: string; kind: PlaceKind; managedBy?: string; about: string; gettingIn?: string; rules?: string; facilities?: string; safety?: string; trails?: string[]; routes?: string[]; sources: { title: string; url: string }[]; checked: string }`. Exactly one of `id` (an own-outline id) or `osmId` is set.
  - `type PlaceKind = 'national_park' | 'reserve' | 'garden' | 'park' | 'forest'`
  - `placeCard(hit: { name: string; kind: PlaceKind; osmId?: string; id?: string }, entries: PlaceEntry[]): Card`
  - `pickPlace(hits: { ha: number; … }[]): hit | null`: the smallest `ha` wins.
  - `Card.sections?: { heading: string; text: string }[]`, `Card.checked?: string`
- Consumes: `PLACE_LAYERS` (Task 4), the `own-places-*` layers (Task 5).

Card shape: title = name; sub = kind label ("Botanical garden", "Forest", "Nature reserve", "National park", "Park") plus " · " + `managedBy` when set; text = `about`; sections in this order, each only when present: "Getting in", "Rules", "Facilities", "Safety", "Trails" (joined with ", "); routes as the card's existing route links; sources as today; `checked` shown as "Checked 21 Dec 2026" under the sources. With no entry: title, sub, and no text.

Tap order in MapView's map click handler: waypoint → landmark → (close the card) → owned lines → plain features (`paths`, `waterways`, `cliffs`) → **places**: query `PLACE_LAYERS` in an 8 px box; `pickPlace`; `cards.showPlace`. A place is never taken from the fill layers, so a tap on empty ground inside a park keeps closing the card.

- [ ] **Step 1: Write the failing tests** in `places.test.ts`:
  - `pickPlace([{ha: 22000, name:'Table Mountain National Park'}, {ha: 528, name:'Kirstenbosch Botanical Gardens'}]).name === 'Kirstenbosch Botanical Gardens'` (review-focus 3)
  - `placeCard` for a hit with a matching `osmId` entry has `sections` headed "Getting in", "Rules", "Safety" in that order, and `checked`
  - `placeCard` for a hit with no entry (review-focus 4): title is the name, sub is "Park", `text` undefined, `sections` undefined
  - `validatePlaces` (in `transform.test.ts`): problems for no sources, no `checked`, both or neither of `id`/`osmId`, an `id` not in `places.geojson`, a route id not in the index
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/map/places.test.ts scripts/transform.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `places.ts`, the transform functions, `Card.sections`/`checked`, the InfoCard rendering (headings in the page vocabulary: `.ks-group` style headings, body text as the card's text), the click handling, and loading `places-<region>.json` with the region's other data.
- [ ] **Step 4: Run** the tests. Expected: PASS. `npx vitest run` (whole app). Expected: PASS.
- [ ] **Step 5: Review-focus (2) e2e.** In `app/e2e/places.spec.ts` (Playwright, local archive): tap the Yellowwood Trail line inside Kirstenbosch → the card shows the path's info, not the garden's; tap the "Kirstenbosch" label → the garden card; tap empty ground inside Table Mountain National Park → no card. Run `npx playwright test e2e/places.spec.ts --workers=2`. Expected: PASS.
- [ ] **Step 6: Commit** "Tapping a place's name or outline opens its card".

### Task 7: Places in search and Explore

**Files:**
- Modify: `app/src/lib/data/search-sources.ts` (+ test), `app/src/lib/data/explore.ts` (+ test), `app/src/lib/components/ExploreView.svelte`

**Interfaces:**
- Consumes: `PlaceEntry`, `placeCard` (Task 6).

- [ ] **Step 1: Write the failing tests:** searching "kirsten" returns a result of kind label "Botanical garden" whose action opens `placeCard`; Explore's grouped list has a first group "Places" holding every entry of `places-<region>.json`, sorted by name.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/data/search-sources.test.ts src/lib/data/explore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** A search hit flies to the place's outline (its `centre` from the entry, at the label's `lz` + 1.5) and opens its card.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** "Places are found by search and listed first in Explore".

### Task 8: Cape Town's place cards

**Files:**
- Modify: `data/places-cape-town.json`

Input: the research files in `C:\Users\keega\AppData\Local\Temp\claude\s\813504282668\scratchpad\places\research\` (`kirstenbosch-cecilia.json`, `tokai.json`, `newlands.json`, `constantia-silvermine-signalhill.json`, `southern-peninsula.json`), written under the source rules in `…\places\BRIEF.md`.

- [ ] **Step 1: Join each researched place to its outline:** the `osm_id` of its `parks` feature (read from the Task 3 archive's decoded tiles), or an own id from `places.geojson`. A researched place with neither (Constantia Nek, Signal Hill, Tafelberg Road) is a trailhead, not an area: leave it out of this file and list it for the owner (it may become a landmark).
- [ ] **Step 2: Fill `routes`** with the route ids whose start lies inside the place (Kirstenbosch: Skeleton Gorge, Nursery Ravine and the others in newlands-east that start there).
- [ ] **Step 3: Drop** any field that rests on a page the research did not read in full, and every item in the research's `conflicts`.
- [ ] **Step 4: Run** `cd app && npm run build:data`. Expected: no place problems.
- [ ] **Step 5: Show the owner every card's text** (one message, place by place) and wait for their yes, as with the overviews.
- [ ] **Step 6: Commit** "Cape Town's place cards: Kirstenbosch, Newlands, Tokai, Cecilia, Silvermine, …".

### Task 9: Release Cape Town

Each step that publishes waits for the owner's yes.

- [ ] **Step 1: Whole-branch checks.** `cd app && npx vitest run`; `npx playwright test --workers=2 --shard=1/2` then `--shard=2/2` (the full suite starves this computer otherwise); `cd tools/tiles && python -m pytest -q`; `cd server && ./mvnw -q test`. Expected: all PASS.
- [ ] **Step 2:** Upload the Cape Town archives to a new release `tiles-cape-town-v3`; set `cape-town-v3` in `.github/actions/map-files/action.yml`; `npm run tiles:list`; `npm run tiles:publish`. Expected: `npm run tiles:check` passes.
- [ ] **Step 3:** Merge `places` into `main` and push; deploy the server (Nursery Ravine's id). Expected: deploy, site and CI green; `https://spoorsny.app` shows Kirstenbosch named and Nursery Ravine as its own route.
- [ ] **Step 4:** `npm run build:native` and install on the owner's phone; on the phone, delete and download Cape Town again to get v3. Expected: the places draw offline.
