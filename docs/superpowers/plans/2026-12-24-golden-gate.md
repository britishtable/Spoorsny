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

1. **The Ribbok's unmapped descent.** OpenStreetMap has the Ribbok from Glen Reenen to Ribbok Hut and from the hut to about 2,550 m under Generaalskop, and the ridge path above Glen Reenen. About 3 km between them is not mapped. Expected: that stretch is an `approx` leg, drawn dashed, the hike's `basis` is `approximate`, and the text says which part is a guess. It must never read as a mapped path. (Changed by the owner on 2026-12-24: no guess is drawn. Expected now: a gap in the line there, no day dashed, every distance said to be of what is mapped, and the text saying where the line stops and starts again. See "Built".)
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
- [x] Commit this plan and the script: "Counts of what OpenStreetMap has in the Golden Gate box, and the plan for the region".

### Task 2: The region in the registries and their pins

**Files:** `tools/tiles/regions.json`, `app/src/lib/map/region.ts` (`REGIONS`), `app/src/lib/map/rescue.ts` (`RESCUE`), and the pins: `app/src/lib/map/region.test.ts` (forecast heights), `app/src/lib/map/rescue.test.ts` (two-country regions), `app/native-build.test.ts` (region regex), `app/scripts/native-assets.test.ts` (region list), `app/src/lib/seo/seo.ts` (`WITH_THE`, only if the label reads better with "the": it does not).

- [x] Pins first: add `golden-gate` to each list; `npx vitest run src/lib/map scripts native-build.test.ts`. Expected: FAIL (no such region).
- [x] Add the entries. Run again. Expected: PASS.
- [x] Not `.github/actions/map-files/action.yml`: the existing pattern adds a region's release there in its own commit, after the release exists (3f85724 followed the regions; Garden Route plan Task 15 Step 3). It is in the publishing steps below.

### Task 3: Build the archives and the network

- [x] WSL, from `tools/tiles`: `JAVA_XMX=3g ./build-trails.sh golden-gate`, `./build-contours.sh`, `./build-hillshade.sh`, `./build-terrain.sh`; then `sh tools/network/build-osm-routes.sh golden-gate ~/kaapspoor-tiles/work/net-golden-gate`. The S29 E028 height cell is already downloaded. Expected: `verify-layers.sh` passes for trails and contours, hillshade under 30 MB, total 17-20 MB.
- [x] Read `pois-golden-gate-drops.txt`.
- [x] `python tools/network/build_network.py tools/network/golden-gate-osm-routes.json,tools/network/golden-gate-osm-paths.json <ways.geojson> <dem.npy> 28.2 -28.7 28.78 -28.35 data/network-golden-gate.geojson`.
- [x] `cd app && npm run names -- golden-gate` (only `data/map-names-golden-gate.json` may change), `npm run build:data`, `npm run tiles:list` (adds the region to `tile-regions.json`), `npm run tiles:verify`.
- [x] Record the sizes in `tools/tiles/README.md` if it keeps a measured table for the newer regions.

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

- [x] Write the `--add` spec with those legs; `build_network.py --add`. Expected: every `osm` point snaps within 120 m.
- [x] Write `multi-day-golden-gate.json`: one hike `ribbok`, `basis: approximate` (one leg is a guess), two days, the sleep "Ribbok Hut" (`kind: hut`, the name SANParks uses; OpenStreetMap spells it "Ribok Hut"), a `permits` entry for SANParks with what the guide says about booking, no `closure`, `text` saying which stretch is approximate, sources the two SANParks documents.
- [x] `python tools/multi-day/build.py golden-gate <dem.npy>`. Expected: two days that sum to roughly SANParks' 28 km. Record the measured figures here. If the total is more than 25% off 28 km, stop: the line is wrong.

### Task 5: Places, landmarks, trail notes, summaries, overviews

**Files:** `data/places-golden-gate.json`, `data/landmarks-golden-gate.json`, `data/trail-notes-golden-gate.json`, `data/route-summaries-golden-gate.json` (by `npm run summaries -- golden-gate`), `data/overviews-golden-gate.json`.

- **Place cards** (each joined to its `parks` feature's `osm_id`, read from the tiles):
  - Golden Gate Highlands National Park. `about`, `trails`, `gettingIn` (Ribbok and Cathedral Cave booking, where each short trail starts), `rules` (the guide's prohibited activities), `safety` (the Brandwag chain, high winds on the Ribbok, both SANParks'), `facilities` (Ribbok Hut), `nature`, `history`, `geology` (Wikipedia, credited). Fees are left out: no SANParks tariff page has been read.
  - Clarens Nature Reserve. What it is, from Greater Clarens Tourism. No permit, fee or hours line until the Conservancy's own words are read.
- **Landmarks**, only where a source says something, positions from OSM: Ribbok Hut, Glen Reenen Rest Camp, Brandwag Buttress, Mushroom Rock, Echo Ravine, Holkrans, Wodehouse Peak, Cathedral Cave (only if OSM has it and only as SANParks' guided hike), Generaalskop and Ribbokkop (only what a source gives).
  - As built: nine. Ribbok Hut, Glen Reenen Rest Camp, Brandwag Buttress, Mushroom Rock, Echo Ravine, Boskloof, Wodehouse Kop, Cathedral Cave and Ribbokkop. Holkrans has no point in OSM (its trail has a note instead) and no source says anything about Generaalskop, so neither has an entry. Mushroom Rock is filed as `cliff`, not `rock`: as `rock` the summary generator wrote that the Wodehouse Trail goes "over" it, which no source says.
- **Trail notes** for the routes SANParks describes and OSM names: Wodehouse Trail (relation 14637471), Echo Ravine Trail, Holkrans Trail, Ribbok Hiking Trail (the named way: points to the multi-day hike).
  - As built: the first three. The Ribbok needs no note: the hike's `route` is the named way's own id (`osm-way-52021956`), so the list has one Ribbok row and it opens the days.
- **Route summaries**: generated from the map for every route with a line.
- **Overviews**: Multi-day (the Ribbok) and Explore (the short trails at Glen Reenen, the Clarens reserve). No Scrambles: no graded routes, so that card stays closed.
- [x] Self-check with the region-content plan's `check-region.py` (a copy pointed at this worktree), then `npm run build:data`. Expected: no problems.

### Task 6: Tests

- [x] `app/e2e/golden-gate.spec.ts`, tagged `@core`, modelled on `e2e/multi-day-regions.spec.ts`: with the stored region `golden-gate` the map is ready on its focus; the route list has the Wodehouse Trail; the Multi-day choice lists the Ribbok with two days and one hut; the park's place card opens with SANParks' booking line; the emergency sheet shows the Free State lines and the declination sentence for 25° west.
- [x] `npm test`, `npm run check`, `npm run tiles:check`, `npm run test:core`, and the `areas`, `multi-day`, `multi-day-regions`, `places` and `purposes` specs.

`tiles:check` asks tiles.spoorsny.app for every archive in the list, so it fails for `golden-gate` until the archives are published. That failure is expected and is reported as it is.

### Task 7: Look at it

- [x] A local run with Playwright (not the Chrome extension); screenshots of the region overview, a trail card and the Ribbok into `C:\Users\keega\Documents\golden-gate-check\`.

### Task 8: Publish (each step needs the owner's yes; none is done here)

1. Read the place cards, the overviews and the Ribbok text, and look at the gap in the Ribbok's line on the map.
2. `gh release create tiles-golden-gate-v1 --latest=false` with `trails-`, `contours-`, `hillshade-` and `terrain-golden-gate.pmtiles` from `app/static/tiles/`.
3. Add `golden-gate-v1` to `REGIONS` in `.github/actions/map-files/action.yml` and commit it ("CI map files: Golden Gate's release").
4. `cd app && npm run tiles:publish`, then `npm run tiles:check`.
5. Merge `golden-gate` into `main` and push. Deploy and CI should then be green.
6. The phone: download the region on Wi-Fi and check it with no signal.

---

## Built (2026-12-24)

**The Ribbok, as first built.** Two guessed stretches from the height model joined the mapped ways into one loop: 109 m across the road on day 1 and 3,741 m of the day 2 descent. It measured 26.2 km against SANParks' 28 km, and the app drew the whole hike dashed, because a day with any guessed stretch is dashed from end to end.

**The Ribbok, as it now is (the owner's decision, 2026-12-24): only what is mapped.** Both guessed legs are out of `golden-gate-multi-day-routes.json` and the network. No other region draws a short join across a road as a guess, so the 109 m went with the descent. The hike's line now has two gaps, and nothing is drawn or counted across them:

| Day | Drawn | Up | Down | Gap |
|---|---|---|---|---|
| 1, Glen Reenen Rest Camp to Ribbok Hut | 12.5 km | 524 m | 555 m | 109 m at the R712, between the end of the path and the start of the track to the hut |
| 2, Ribbok Hut to Glen Reenen Rest Camp | 9.8 km (7.4 km up from the hut, then 2.4 km of ridge path to the camp) | 730 m | 179 m | the descent, from about 2,550 m under Generaalskop to the head of the ridge path, 3.1 km away in a straight line |

The list row reads "2 days · 22.3 km mapped · 1 hut", each day's figure reads "km mapped", the panel says "the rest not drawn" where it said "line approximate", and both days are solid lines. SANParks' 28 km stays in the text as SANParks' figure. The text says where the line stops and starts again and that the way between is not known; the "do not rely on it" sentence went with the guess.

**The app could not draw a gap, so it was taught to.** A day was one unbroken line. Now a hike's hand-kept `line` may hold a part `{"gap": "<why>"}`; `tools/multi-day/build.py` gives each unbroken stretch its heights on its own, leaves the step across a gap out of the distance, climb and parts, and writes `gaps` on the day; the transform marks the day and the hike `partial`; the map draws a gapped day as separate lines; the day's small profile steps from one stretch to the next with no ground made up; a waypoint's distance along counts nothing across a gap. A gapped hike must name a route that has its own line, and the transform refuses one that does not (its days joined into one line would be drawn across the gap). Every other hike's built data is unchanged: the new fields are absent unless a line has a gap. The data contract (`2026-12-17-multi-day-data-contract.md`) says so.

The route summaries leave multi-day hikes out, and regenerating them changed nothing. The network is not in the map tiles, so no archive changed.

**The region's routes** (10): Wodehouse Trail (relation 14637471, 9.4 km), Ribbok Hiking Trail (the multi-day hike, on the named way's id), Echo Ravine Trail, Holkrans Trail, and six of OpenStreetMap's named paths with no write-up: Sky Contour, Spruit Walk, Porcupine Trail, Caracal Contour and Titanic Trail at Clarens, and "Trail B" (11 km) by De Ark game reserve, which has a line and nothing said about access.

**A fault found on the way.** `build_network.py --add` stopped with `min()` of an empty list when a guessed leg was added to a route that is one of OpenStreetMap's own paths. Fixed, with a test that failed first (`tools/network/test_network_lines.py`).

**Checks, as run after the Ribbok's line was changed** (but for the row that says otherwise).

| Check | Result |
|---|---|
| `python -m pytest -q tools/network tools/multi-day` | 54 passed |
| `npm test` | 253 files, 4,614 tests passed. The run before it had one failure, a 5-second timeout in `src/lib/journal/io.test.ts` ("a file without tracks restores none") while the machine was busy; that file alone then passed (35 tests), and so did the whole suite |
| `npm run check` | 0 errors, 0 warnings (1,565 files) |
| `npm run tiles:verify` | all 62 archives at `static/tiles` match the list |
| `npm run tiles:check` | FAILS, as expected: the four `golden-gate` archives answer 404 at tiles.spoorsny.app until they are published. Nothing else is reported. |
| `npm run test:core` | 35 passed |
| `golden-gate`, `multi-day`, `multi-day-regions` specs | 26 passed |
| `areas`, `places`, `purposes`, `explore`, `backdrop` specs (with the two multi-day specs: 138 tests) | 137 passed, 1 skipped (a skip the spec declares itself); run before the Ribbok's line was changed and not repeated after |
| `verify-layers.sh` (WSL) | passed for trails and contours; `pois-golden-gate-drops.txt` empty |
| `report-size.mjs` | not run (WSL has no `node`); hillshade is 6.9 MB against its 30 MB gate |

**Archives.** In `app/static/tiles/` (git-ignored) and copied to `C:\Users\keega\Documents\golden-gate-check\tiles-golden-gate-v1\`: trails 2,183,064 B, contours 5,208,823 B, hillshade 6,922,093 B, terrain 3,624,746 B; 17,938,726 B (17.9 MB) in all. Their hashes are in `tile-regions.json`.

**Screenshots.** `C:\Users\keega\Documents\golden-gate-check\`, desktop and phone: the region, Explore, Multi-day, the Ribbok (days, text, booking and sources, the unmapped descent close up), the Wodehouse Trail's card, Brandwag Buttress, the park's place card, the emergency sheet.

## Wanted from the owner

Listed as each turns up, and repeated in the final report.

1. SANParks' Golden Gate "Rates & Entry Fees" page (conservation fees, the Ribbok's tariff, the Cathedral Cave hike's price).
2. SANParks' own distance for each Ribbok day, if any page gives one. The guide gives none; its map says "18 hours".
3. The Clarens Village Conservancy's own page or leaflet: permit rule and price, hours, the trail list, dogs and bicycles.
4. Settled 2026-12-24: the Ribbok's guessed stretches are gone and only what is mapped is drawn. Still wanted: a line for the day 2 descent (a mapped path, a GPX, or a SANParks map to scale), which would close the gap; the mapped climb tops out near 2,560 m and SANParks' top is 2,800 m.
5. A SANParks notice or status for the park's trails, if there is one: the sources read carry none, and the Ribbok's text says so.
6. Whether SANParks marks the Ribbok on the ground. No source read says, so the text does not.
7. Figures two sources give differently, left credited to each: Ribbokkop 2,829 m (Wikipedia) or 2,812 m (OpenStreetMap); the Wodehouse trail as "about four hours" (hikes page) while the guide's map words it differently; the Clarens reserve as 800 ha (Greater Clarens Tourism) or 655 ha (OpenStreetMap's outline).

---

## Recipe for the next nine

What follows is the order that worked for Golden Gate.

### Mechanical (a script or a copy; no decision)

1. **Worktree.** `git worktree add .claude/worktrees/<id> -b <id> origin/main`, `npm ci` in `app/`, then copy `app/static/tiles/*` and `app/static/fonts` from the `launch-base` worktree: the app's tests and `tiles:verify` want every region's archive present.
2. **Count.** In WSL, called from PowerShell (Git Bash rewrites `/mnt/c` paths): `tools/tiles/count-osm.sh <id> W S E N [za+ls]`. It prints kilometres by kind, hiking relations, peaks, huts, each park with its hectares and the walkable kilometres inside it, and `CUT` where an outline crosses the box edge.
3. **Declination.** WMM-2025 at the focus centre for 2027.0, rounded to a degree, checked against a region already settled (Hex River gives 26.9).
4. **Registries and pins**, pins first: `tools/tiles/regions.json`, `REGIONS` in `region.ts`, `RESCUE` in `rescue.ts`; pins in `region.test.ts`, `rescue.test.ts`, `native-build.test.ts`, `scripts/native-assets.test.ts`.
5. **Archives.** `build-trails.sh`, `build-contours.sh`, `build-hillshade.sh`, `build-terrain.sh`, then `tools/network/build-osm-routes.sh`.
6. **Network and names.** `build_network.py` on the two generated lists; `npm run names -- <id>` (it rewrites every region's names file: `git checkout --` the others); `npm run build:data`; `npm run tiles:list`; `npm run tiles:verify`.
7. **Summaries.** `npm run summaries -- --tiles static/tiles <id>` (without `--tiles` it looks for a `new-regions` worktree beside it), then `build:data` again.
8. **Checks and pictures.** `npm test`, `npm run check`, `npm run test:core` and the region's spec against one preview on a free port (`E2E_PORT=<port> E2E_REUSE=1`, `--workers=2`); the screenshot script in the scratch folder takes a region id.
9. **Sizes** into `tools/tiles/README.md`; the four archives copied somewhere that outlives the worktree.

### Judgment (read, decide, write it down)

- **The box and the focus.** The count's `CUT` flags and one wider test box answer "does the edge cut a park that has paths". Here the park ran past the east edge but only 5 km of path lay beyond it, and the edge is shared with a live region, so it stayed. Durban and Nelson Mandela Bay have the opposite question: how much of the count is on streets, which the per-park kilometres answer.
- **One country or two.** A box that reaches a border needs the `za+ls` extract and the neighbour's emergency numbers; otherwise the map is blank across the line. Decide from the count on both extracts.
- **Which rescue set.** From `rescue-numbers.json` in the places research, never from memory. The reserve's office line goes in only labelled as not an emergency line.
- **The multi-day line.** The ladder: the region's network, then named OSM ways, then the managing body's GPX, then the height model. Read the body's day descriptions against the map before choosing ways. Compare the measured total with the published one, and stop if they differ by more than a quarter. Any guessed leg makes its whole day dashed. For Golden Gate the owner chose no guess at all: a stretch with no mapped line is a `{"gap": ...}` part, nothing is drawn there, the figures read "km mapped", and the text says where the line stops and starts again.
- **`--add` with a guessed leg.** Put a mapped leg that overlaps nothing before the first guessed leg in the spec, or the overlap check reads a `line` the guessed leg does not have.
- **A hike that is one of OSM's named paths.** Give the hand route that path's own id (`osm-way-<id>`) and point the hike's `route` at it, so the list has one row, not two.
- **What gets a write-up.** Only what a source read in full says something about. A park with no managing-body wording for permits gets a card with no permit line, and the gap goes on the wanted list. A private reserve with a mapped path gets the line and no access claim.
- **Reading the generated summaries.** They are the generator's sentences about our line. One here said a trail goes "over" a rock formation because the landmark's kind was `rock`; read each one against the sources before committing.
- **Wording of every text** against the source rules: the managing body's words in quotes for booking, rules and safety; figures credited where two sources disagree.

### What can run in parallel

- **Per region, each in its own worktree and its own WSL work folder (`work/net-<id>`), nothing shared:** steps 1 to 4, the source reading, and all the writing. `durban`, `nelson-mandela-bay`, `magoebaskloof` and the others can be counted and researched at the same time.
- **Not in parallel on this machine:** the archive builds. Planetiler is given 3 GB (`JAVA_XMX=3g`) and they share one WSL machine and its downloads folder. Queue them, or build all the archives first in one pass (they depend only on `regions.json`) and hand each finished set to its region's worktree.
- **Not in parallel at all:** the files every region edits. `regions.json`, `region.ts`, `rescue.ts`, `tile-regions.json` and the four pin tests each gain a line or a block per region, so nine branches will conflict there. Either merge the branches one at a time in the approved order and run `npm run tiles:list` again after each merge, or land one small commit first that adds all nine registry entries and let the region branches add only their own data files.
- **Browser tests:** one preview per worktree on its own port; two workers each. The Playwright config already notes that a build slows badly with other builds and browsers on the machine, and map tests are the first to time out.
- **Publishing stays serial and the owner's:** a release, the CI list, `tiles:publish`, the merge and the push, per region, each after a yes.

### Sources to ask for before starting each

sanparks.org refuses automated reading, so for any SANParks park the owner's copies of the hikes page, the contact page, the tariff page and any trail guide are needed first. For municipal and provincial reserves (Durban, Nelson Mandela Bay, Magoebaskloof) find the managing body's own page before anything else; where it has none, as with the Clarens Village Conservancy here, the card stays short.
