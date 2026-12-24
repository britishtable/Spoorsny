# Golden Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `golden-gate` (Free State: Golden Gate Highlands National Park and Clarens) as a downloadable region built by the Garden Route recipe, with the Ribbok as its multi-day hike, left ready for the owner to review and publish. It is the first of the ten regions of "More provinces", so it also writes down the recipe for the other nine.

**Architecture:** Data only. The Garden Route plan (`2026-12-21-garden-route-little-karoo.md`) and the seven-more-regions plan (`2026-12-22-seven-more-regions.md`) made the pipeline region-agnostic: rescue numbers, forecast height and declination per region, the Lesotho extract (`za+ls`), a closed purpose card when there is nothing to show. This plan adds one entry to each registry, builds the four archives, and writes the region's data files. No app code changes beyond the registries and their test pins.

**Tech Stack:** as the Garden Route plan (WSL Ubuntu with osmium, Planetiler, GDAL, tippecanoe; SvelteKit, Vitest, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-21-four-new-regions-design.md`, "More provinces (proposed)", build order step 1.

**Worktree:** `.claude/worktrees/golden-gate`, branch `golden-gate` from `origin/main` (0de0540). Nothing is pushed, uploaded, released or deployed from here.

## Global Constraints

All of the Garden Route plan's and the region-content plan's (`2026-12-23-region-content.md`) Global Constraints. The ones that bite here:

- **SANParks-only facts wait.** Golden Gate is SANParks'. Fees, hours, rules, booking, closures and safety go in only from a SANParks page. sanparks.org refuses fetches, so the sources are the owner's copies in `multi day hikes/`: `golden-gate-hiking-trail-guide.pdf` (the Hiking Trail Guide, undated, uploaded January 2024), `sanparks-golden-gate-mountain-zebra-2026-12-22.md` (the hikes page, last modified 2025-06-20) and the contact row in `sanparks-tmnp-and-contacts-2026-12-22.md` (modified 2026-04-17). Each is cited by its public URL.
- **Where the two SANParks sources disagree, the hikes page's figure is kept** (owner, 2026-12-22: Mushroom Rock about 1 hour, Boskloof medium). Wodehouse Peak's "4 hours" is the page's, start and end at the Glen Reenen camping site.
- **No closure is shown**, because neither source carries a notice. The text says so with the read date; it does not say the trails are open.
- Wikipedia only for what the park is, its history, nature and geology, never for status. No Darklife, no AllTrails, no stranger's GPX.
- The Clarens Nature Reserve's managing body is the Clarens Village Conservancy. Its own site did not answer (2026-12-24), so its permit rule, hours and fees wait for its own words. What the reserve is comes from Greater Clarens Tourism's page, attributed.
- Multi-day line ladder: repo network, targeted OSM ways, a managing body's or club's GPX, then cautious DEM inference drawn dashed.
- The hillshade stays under the 30 MB gate; the region total is expected at 17-20 MB.
- Owner-gated, each needing a fresh yes: `gh release create`, `npm run tiles:publish`, `git push`, any deploy, the phone.

## Review Focus

1. **The Ribbok's unmapped descent.** OpenStreetMap has the Ribbok from Glen Reenen to Ribbok Hut and from the hut to about 2,550 m under Generaalskop, and the ridge path above Glen Reenen. About 3 km between them is not mapped. Expected: that stretch is an `approx` leg, drawn dashed, the hike's `basis` is `approximate`, and the text says which part is a guess. It must never read as a mapped path.
2. **The Lesotho third of the box.** South of the Caledon the box is Lesotho (Butha-Buthe). Expected: the map is not blank there (`extract: za+ls`), and the emergency sheet gives Lesotho's numbers below South Africa's, as the Drakensberg does.
3. **The shared edge with `drakensberg-north` at 28.78 E.** Expected: no route listed in both; the park outline is cut at the box (the QwaQwa section east of 28.78 E is the Berg's).
4. **SANParks' two sources on times.** Expected: only the hikes page's durations appear; the guide's "one way" clocks do not.
5. **"Trail B"**, an 11 km named OSM path at De Ark, a private game reserve. Expected: listed only as the pipeline lists any named path, with no write-up and no claim of access.

---

## Measured (step 0, 2026-12-24)

`tools/tiles/count-osm.sh golden-gate 28.20 -28.70 28.78 -28.35` (new with this plan), on `backdrop-za.osm.pbf` (Geofabrik, 2026-12-16), and again on `za-ls.osm.pbf` (the same day's South Africa and Lesotho merged).

| | South Africa extract | With Lesotho |
|---|---|---|
| `highway=path` | 352 ways, 139.7 km (17 named, 41.2 km) | 969 ways, 312.1 km |
| `highway=footway` | 30 ways, 22.8 km (none named) | 303 ways, 230.1 km |
| `highway=steps` | 5 ways, 0.1 km | the same |
| Path + footway | **162.5 km** (the spec's 162 km) | 542 km |
| Hiking relations | 1: `relation/14637471` Wodehouse Trail (13 ways, `lwn`, operator South African National Parks) | the same |
| Peaks | 42 (28 named, 27 with `ele`) | 62 (48 named, 30 with `ele`) |
| Huts | `way/207900000` Ribok Hut (`alpine_hut`, 28.5845 E, 28.5281 S); `node/4577124281` Bokpoort Bushcamp (`wilderness_hut`) | the same |

The extra 380 km with Lesotho is village footpaths around Butha-Buthe, not hiking trails. No hiking relation, hut or named path is in the Lesotho part.

Where the South African paths are (kilometres of path, footway and steps inside each outline and the box):

| Outline | OSM | Hectares | Walkable km |
|---|---|---|---|
| Golden Gate Highlands National Park | `relation/15952284` (`boundary=national_park`) | 33,195 (cut by the east edge: it runs to 28.807 E) | **32.8** |
| Clarens Nature Reserve | `way/1422280104` | 655 | **30.1** |
| Mount Horeb Estate | `way/1422280694` | 718 | 2.3 |
| Eureka Nature Reserve | `way/1422542415` | 1,620 | 0 |
| De Ark Game Reserve | `way/1422283041` | 233 | 0 |
| Cheetau Game Lodge | `way/508971609` | 6 | 0.2 |
| Outside every outline | | | about 97 |

So the park and the Clarens reserve hold about 63 km between them, almost evenly. The other 97 km is farm and estate paths, among them "Trail B" (11.2 km) beside De Ark.

Highest peaks with `ele`: 3,166 m (unnamed, 28.72 E 28.68 S, on the Lesotho border), Kgotjwanepiek 3,061 m, Metjhatijhane 3,013 m, Ribbokkop 2,812 m, Generaalskop 2,757 m, Thabaputswa 2,567 m, Koeberg 2,470 m, Mount Horeb 2,450 m.

A test box to 28.83 E added 5 km of path and 3 km of footway (Witsieshoek's and QwaQwa's), so the edge stays.

**Named routes the build found** (`build-osm-routes.sh`): the Wodehouse Trail relation (9.4 km), and nine named paths: Ribbok Hiking Trail (way 52021956, 5.7 km, only its first part), Echo Ravine Trail, Holkrans Trail, and in the Clarens reserve Sky Contour, Spruit Walk, Porcupine Trail, Caracal Contour and Titanic Trail; and Trail B. Mushroom Rock Trail (0.77 km) and Boskloof Trail (0.38 km) are named ways under the 500 m floor or inside the relation.

### The numbers settled

| | Value | Why |
|---|---|---|
| bbox (W, S, E, N) | 28.20, -28.70, 28.78, -28.35 | The spec's box, unchanged. No counted relation or reserve is cut except the park's QwaQwa section, which is the Berg's by the spec. |
| `extract` | `za+ls` | About a third of the box is Lesotho. With `za` it would be blank beside the park. The merged file already exists for the Drakensberg. |
| `focus` | 28.38, -28.60, 28.68, -28.44 | Clarens and its reserve to Glen Reenen, the Brandwag and the whole Ribbok. The farmland north and west and the Lesotho valley are left to panning. |
| `declination` | -25 | 24.7° W: WMM-2025 for 2027.0 at the focus centre (28.53 E, 28.52 S, 2 km), pygeomag. The check value for the Hex River came out at 26.9° W, as recorded. |
| `forecastHeightM` | 2200 | Glen Reenen is at about 1,910 m and Ribbok Hut at about 1,890 m (Copernicus heights); the Wodehouse Trail tops out near 2,370 m and SANParks puts the Ribbok's top at 2,800 m. 2,200 m is about where the high walks are, not the highest peak, as the field's comment asks. |
| Rescue | South Africa: MCSA Gauteng standby 1 and 2, the Free State ambulance line, police, ambulance and 112, with the park's reception for daytime. Lesotho's set below. | Every line was already read and dated for the Northern Drakensberg's Free State side (`rescue-numbers.json`, 2026-12-22); the reception number is from SANParks' contact page, which lists no emergency number. |
| Label | Golden Gate | |
| Group | none | Its own trip (spec). |

### Archives (built 2026-12-24)

| trails | contours | hillshade | terrain | Total |
|---|---|---|---|---|
| 2.18 MB | 5.21 MB | 6.92 MB | 3.62 MB | **17.9 MB** (estimate 17-20 MB) |

`pois-golden-gate-drops.txt` is empty: no hut was dropped by the landmark rules.

---

## Tasks

### Task 1: Count, and settle the numbers

- [x] `tools/tiles/count-osm.sh` written (the Garden Route plan named it; it was never committed). It also reports the walkable kilometres inside each park outline, which the Durban and Nelson Mandela Bay boxes need ("how much of that mapping is in the reserves rather than on streets").
- [x] Run on both extracts and the wider test box. Results above.
- [x] Declination and forecast height. Results above.
- [ ] Commit this plan and the script: "Counts of what OpenStreetMap has in the Golden Gate box, and the plan for the region".

### Task 2: The region in the registries and their pins

**Files:** `tools/tiles/regions.json`, `app/src/lib/map/region.ts` (`REGIONS`), `app/src/lib/map/rescue.ts` (`RESCUE`), and the pins: `app/src/lib/map/region.test.ts` (forecast heights), `app/src/lib/map/rescue.test.ts` (two-country regions), `app/native-build.test.ts` (region regex), `app/scripts/native-assets.test.ts` (region list), `app/src/lib/seo/seo.ts` (`WITH_THE`, only if the label reads better with "the": it does not).

- [ ] Pins first: add `golden-gate` to each list; `npx vitest run src/lib/map scripts native-build.test.ts`. Expected: FAIL (no such region).
- [ ] Add the entries. Run again. Expected: PASS.
- [ ] Not `.github/actions/map-files/action.yml`: the existing pattern adds a region's release there in its own commit, after the release exists (3f85724 followed the regions; Garden Route plan Task 15 Step 3). It is in the publishing steps below.

### Task 3: Build the archives and the network

- [ ] WSL, from `tools/tiles`: `JAVA_XMX=3g ./build-trails.sh golden-gate`, `./build-contours.sh`, `./build-hillshade.sh`, `./build-terrain.sh`; then `sh tools/network/build-osm-routes.sh golden-gate ~/kaapspoor-tiles/work/net-golden-gate`. The S29 E028 height cell is already downloaded. Expected: `verify-layers.sh` passes for trails and contours, hillshade under 30 MB, total 17-20 MB.
- [ ] Read `pois-golden-gate-drops.txt`.
- [ ] `python tools/network/build_network.py tools/network/golden-gate-osm-routes.json,tools/network/golden-gate-osm-paths.json <ways.geojson> <dem.npy> 28.2 -28.7 28.78 -28.35 data/network-golden-gate.geojson`.
- [ ] `cd app && npm run names -- golden-gate` (only `data/map-names-golden-gate.json` may change), `npm run build:data`, `npm run tiles:list` (adds the region to `tile-regions.json`), `npm run tiles:verify`.
- [ ] Record the sizes in `tools/tiles/README.md` if it keeps a measured table for the newer regions.

### Task 4: The Ribbok as a multi-day hike

**Files:** `tools/network/golden-gate-multi-day-routes.json`, `data/network-golden-gate.geojson` (via `--add`), `data/multi-day-golden-gate.json`, `data/multi-day-golden-gate.geojson` (by `tools/multi-day/build.py`).

What SANParks' guide gives: two days and one night; at most 18 people; booked ahead; hikers bring everything. Day 1 starts with a steep climb up Brandwag, follows Boskloof, and ends at Ribbok Hut (bunk beds, kitchen area, outside braai area, ablution block). Day 2 can take up to 8 hours: along the Ribbokspruit, a stop at the top at 2,800 m with a view of Lesotho, then down past a rocky ridge, the watershed between the Buffelspruit and the stream that reaches the Little Caledon further west, to the Glen Reenen campsite. High winds are common. The hikes page gives 28 km for the whole trail. Neither gives a distance per day, so no day has `published`.

The line, down the ladder:

| Leg | From OSM | Basis |
|---|---|---|
| Glen Reenen to the start of the named way | ways 52018614, 173530048, 173530050, 52018907, 173530042, 173530054, 1098857357 (2.9 km) | `osm` |
| "Ribbok Hiking Trail" | way 52021956 (5.7 km) and its continuation to the road (0.7 km) | `osm` |
| Across the road | a 109 m gap between two unjoined OSM ways | `approx` |
| To Ribbok Hut | tracks 694102668, 694102667, 694102661 and their neighbours (3.1 km) | `osm` |
| Hut to the end of the mapped climb | ways 207897449, 694102664 (7.4 km, to about 2,550 m under Generaalskop) | `osm` |
| The unmapped descent | about 3 km of ridge between that point and the head of way 207309478 | `approx`, dashed |
| Ridge path to Glen Reenen | ways 207309478, 52018903 and the camp paths (2.4 km) | `osm` |

- [ ] Write the `--add` spec with those legs; `build_network.py --add`. Expected: every `osm` point snaps within 120 m.
- [ ] Write `multi-day-golden-gate.json`: one hike `ribbok`, `basis: approximate` (one leg is a guess), two days, the sleep "Ribbok Hut" (`kind: hut`, the name SANParks uses; OpenStreetMap spells it "Ribok Hut"), a `permits` entry for SANParks with what the guide says about booking, no `closure`, `text` saying which stretch is approximate, sources the two SANParks documents.
- [ ] `python tools/multi-day/build.py golden-gate <dem.npy>`. Expected: two days that sum to roughly SANParks' 28 km. Record the measured figures here. If the total is more than 25% off 28 km, stop: the line is wrong.

### Task 5: Places, landmarks, trail notes, summaries, overviews

**Files:** `data/places-golden-gate.json`, `data/landmarks-golden-gate.json`, `data/trail-notes-golden-gate.json`, `data/route-summaries-golden-gate.json` (by `npm run summaries -- golden-gate`), `data/overviews-golden-gate.json`.

- **Place cards** (each joined to its `parks` feature's `osm_id`, read from the tiles):
  - Golden Gate Highlands National Park. `about`, `trails`, `gettingIn` (Ribbok and Cathedral Cave booking, where each short trail starts), `rules` (the guide's prohibited activities), `safety` (the Brandwag chain, high winds on the Ribbok, both SANParks'), `facilities` (Ribbok Hut), `nature`, `history`, `geology` (Wikipedia, credited). Fees are left out: no SANParks tariff page has been read.
  - Clarens Nature Reserve. What it is, from Greater Clarens Tourism. No permit, fee or hours line until the Conservancy's own words are read.
- **Landmarks**, only where a source says something, positions from OSM: Ribbok Hut, Glen Reenen Rest Camp, Brandwag Buttress, Mushroom Rock, Echo Ravine, Holkrans, Wodehouse Peak, Cathedral Cave (only if OSM has it and only as SANParks' guided hike), Generaalskop and Ribbokkop (only what a source gives).
- **Trail notes** for the routes SANParks describes and OSM names: Wodehouse Trail (relation 14637471), Echo Ravine Trail, Holkrans Trail, Ribbok Hiking Trail (the named way: points to the multi-day hike).
- **Route summaries**: generated from the map for every route with a line.
- **Overviews**: Multi-day (the Ribbok) and Explore (the short trails at Glen Reenen, the Clarens reserve). No Scrambles: no graded routes, so that card stays closed.
- [ ] Self-check with the region-content plan's `check-region.py` (a copy pointed at this worktree), then `npm run build:data`. Expected: no problems.

### Task 6: Tests

- [ ] `app/e2e/golden-gate.spec.ts`, tagged `@core`, modelled on `e2e/multi-day-regions.spec.ts`: with the stored region `golden-gate` the map is ready on its focus; the route list has the Wodehouse Trail; the Multi-day choice lists the Ribbok with two days and one hut; the park's place card opens with SANParks' booking line; the emergency sheet shows the Free State lines and the declination sentence for 25° west.
- [ ] `npm test`, `npm run check`, `npm run tiles:check`, `npm run test:core`, and the `areas`, `multi-day`, `multi-day-regions`, `places` and `purposes` specs.

`tiles:check` asks tiles.spoorsny.app for every archive in the list, so it fails for `golden-gate` until the archives are published. That failure is expected and is reported as it is.

### Task 7: Look at it

- [ ] A local run with Playwright (not the Chrome extension); screenshots of the region overview, a trail card and the Ribbok into `C:\Users\keega\Documents\golden-gate-check\`.

### Task 8: Publish (each step needs the owner's yes; none is done here)

1. Read the place cards, the overviews and the Ribbok text, and look at the dashed descent on the map.
2. `gh release create tiles-golden-gate-v1 --latest=false` with `trails-`, `contours-`, `hillshade-` and `terrain-golden-gate.pmtiles` from `app/static/tiles/`.
3. Add `golden-gate-v1` to `REGIONS` in `.github/actions/map-files/action.yml` and commit it ("CI map files: Golden Gate's release").
4. `cd app && npm run tiles:publish`, then `npm run tiles:check`.
5. Merge `golden-gate` into `main` and push. Deploy and CI should then be green.
6. The phone: download the region on Wi-Fi and check it with no signal.

---

## Wanted from the owner

Listed as each turns up, and repeated in the final report.

1. SANParks' Golden Gate "Rates & Entry Fees" page (conservation fees, the Ribbok's tariff, the Cathedral Cave hike's price).
2. SANParks' own distance for each Ribbok day, if any page gives one. The guide gives none; its map says "18 hours".
3. The Clarens Village Conservancy's own page or leaflet: permit rule and price, hours, the trail list, dogs and bicycles.
4. Whether the Ribbok's descent line should stay dashed from the height model, or wait for a mapped path or a SANParks map to scale.
