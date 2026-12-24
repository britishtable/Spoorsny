# Nelson Mandela Bay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** `nelson-mandela-bay` (Eastern Cape: Gqeberha and its metro, from the Van Stadens gorge to Cape Recife and the Swartkops) as a downloadable region built by the Golden Gate recipe, left ready for the owner to review and publish.

**Architecture:** Data, plus one line of the tile profile. The recipe at the end of the Golden Gate plan (`2026-12-24-golden-gate.md`) is followed step for step. What is new here is the city: half of the box's foot mapping is pavement, so the trail tiles leave tagged pavements out (a change to `tools/tiles/profile/trails-profile.yml` that every region gets the next time it is rebuilt) and the route list is read by hand against a reserves-versus-streets count.

**Tech Stack:** as the Golden Gate plan (WSL Ubuntu with osmium, Planetiler, GDAL, tippecanoe; SvelteKit, Vitest, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-21-four-new-regions-design.md`, "More provinces (proposed)", build order step 2.

**Worktree:** `.claude/worktrees/nelson-mandela-bay`, branch `nelson-mandela-bay` from `origin/main` (f40bf5e). Nothing is pushed, uploaded, released or deployed from here.

## Global Constraints

All of the Golden Gate plan's. The ones that bite here:

- **The managing body's own words** for closures, permits, fees, hours, rules and safety. Here that is the Nelson Mandela Bay Municipality for its reserves and the Eastern Cape Parks and Tourism Agency (ECPTA) for The Island. SANParks has no land with a path in the box (Addo's outline only touches the north-east corner, with 0 km of path).
- **The municipality speaks through Nelson Mandela Bay Tourism (nmbt.co.za).** Its "About" page lists it under the municipality's "Economic Development, Tourism and Agriculture - Tourism Sub Directorate", with staff at `mandelametro.gov.za`, and the municipality's own site links to it as its tourism pages. Its trail listings and the "Hiking Trail Guide and Map" PDFs they link to are therefore cited as the municipality's. nelsonmandelabay.gov.za itself has no page on the reserves that could be found.
- **Crime and personal safety only in an official body's words.** The municipality's trail pages do say something, and it is quoted, never paraphrased or added to: "A minimum number of three persons is recommended as a safety precaution" (most trails), "Be vigilant. It is recommended to hike in groups of eight" (the Aloe Trail), "For safety purposes, you must sign the Visitors' Book" (the Grysbok Trail). No other safety or crime statement is made anywhere in the region.
- **No tide or sea warning** is written: no page read gives one for these trails.
- **No closure is shown**, because no page read carries a notice. The texts say when the pages were read; they do not say a trail is open.
- **The pages are undated.** The listings carry only the site's "Copyright 2026" and the PDFs no date. Each is cited as "undated, read 24 December 2026".
- **Where the municipality's listing and its own guide PDF disagree**, both are given and credited, and the question goes on the wanted list. Nothing is averaged or chosen silently.
- No Darklife, no AllTrails, no sa-venues or other third-party listing for any fact. Wikipedia is not used at all in this region: the municipality's pages give the history and nature themselves.
- A named person's cell phone, which the municipality's pages give for some reserve managers, goes on that reserve's card in the municipality's words, never on the emergency sheet.
- Owner-gated, each needing a fresh yes: `gh release create`, `npm run tiles:publish`, `git push`, any deploy, the phone.

## Review Focus

1. **Pavements.** Expected: no line of the trail layer is a tagged pavement or road crossing; the roads layer still shows the street. The profile change is one `exclude_when` on `footway=sidewalk|crossing|traffic_island`, and it applies to every region at its next rebuild (Cape Town has 854 km of tagged pavement in its tiles today).
2. **The route list.** Expected: every listed route is in a reserve, on the coast or in a green valley; none is a street-named footway; no mountain-bike trail is listed as a walk.
3. **The west edge.** The spec's box (west 25.20) cut the Van Stadens Wild Flower Reserve and left most of the gorge out. Expected: west is 25.15, the reserve is whole, and the gorge's paths are in.
4. **Safety wording.** Expected: every sentence about group size, vigilance, sign-in or who to phone is inside quotation marks and credited to the municipality (or the university's page as the municipality relays it), and nothing else is said.
5. **Contradictions between the municipality's two documents** (dogs on the Sacramento and Van der Kemp's Kloof trails; the Sacramento's and Lady's Slipper's hours; Van der Kemp's Kloof's length). Expected: both versions shown, credited.
6. **Private and club ground.** Lady's Slipper is climbed from Falcon Rock Adventure Centre, which the municipality's guide says issues the permit. Expected: that is said in the guide's words and no fee is invented.

---

## Measured (step 0, 2026-12-24)

`tools/tiles/count-osm.sh nelson-mandela-bay W S E N` on `backdrop-za.osm.pbf` (Geofabrik, 2026-12-16), for the spec's box and for the box as built.

| | Spec's box (25.20, -34.10, 25.75, -33.75) | As built (west 25.15) |
|---|---|---|
| `highway=path` | 1,039 ways, 213.0 km (66 named, 38.3 km) | 1,106 ways, 268.9 km (83 named, 63.2 km) |
| `highway=footway` | 4,573 ways, 709.5 km (11 named, 1.8 km) | 4,574 ways, 709.6 km |
| `highway=steps` | 275 ways, 4.1 km | the same |
| Path + footway | **922.5 km** (the spec's 869 km counted lines only: 213 + 656; footways drawn as areas add 53 km) | 978.5 km |
| Hiking relations | 1: `relation/17784059` Sacramento Trail (7 ways, no operator tagged) | the same |
| Peaks | 7 (4 named, all with `ele`): 590 m unnamed, Lady's Slipper 571 m, Van Stadensberg 514 m, Signal Hill 200 m, Coegakop 142 m | the same |
| Huts | none | none |

The extra 0.05 degree in the west is all `highway=path`: 56 km, 25 km of it named, almost none of it footway.

### Reserves versus streets

Every segment of path, footway and steps was put in the first class that fits (`tools/tiles/classify_walk.py`, new with this plan: a point-in-polygon test of each segment's midpoint against OpenStreetMap's own outlines):

| Class | path | footway | steps | All | Of which named |
|---|---|---|---|---|---|
| 1. Tagged pavement (`footway=sidewalk`, `crossing`, `traffic_island`, or a footway with `crossing=*`) | 0.0 | 490.8 | 0.0 | **490.8 km** | 0.0 |
| 2. Inside a named reserve's outline (under 5,000 ha, so not the Garden Route biosphere or Addo) | 69.0 | 24.3 | 0.1 | **93.3 km** | 23.9 |
| 3. Other green or open ground (wood, scrub, heath, grassland, forest, beach, sand, dune, wetland, park, garden) | 33.2 | 26.5 | 0.6 | **60.3 km** | 12.7 |
| 4. Built ground (residential, commercial, retail, industrial, a campus, a school, a hospital, a golf course, a sports ground) | 33.0 | 48.4 | 0.9 | **82.4 km** | 2.2 |
| 5. None of those outlines | 133.7 | 119.6 | 2.6 | **255.9 km** | 26.2 |
| Total | 268.9 | 709.6 | 4.1 | 982.6 km | 65.0 |

So half of everything (491 km, 69% of the footways) is pavement by its own tag, and another 82 km is on built ground. About 154 km is in a reserve or on mapped green ground. The 256 km of class 5 is mixed: OpenStreetMap has no landuse outline under it. Its paths (134 km) are mostly real: the Van Stadens gorge outside the reserves, the Maitland dunes, the Baakens valley outside the park outline, the Swartkops escarpment and the coast. Its footways (120 km) are mostly untagged pavements and township lanes.

Walkable kilometres inside each reserve outline:

| Outline | OSM | Hectares | Walkable km |
|---|---|---|---|
| Van Stadens Natural Heritage Site | `way/383440098` | 1,724 | 20.8 (2.7 in the spec's box) |
| The Island Nature Reserve | `way/466034651` | 500 | 17.2 |
| Sardinia Bay Nature Reserve | `relation/3591024` | 365 | 11.4 |
| Nelson Mandela University Nature Reserve | `way/401002583` | 528 | 9.9 |
| Van Stadens Wildflower Reserve | `way/444914270` | 300 | 9.9 (8.9, and CUT, in the spec's box) |
| Robert Searle Park (the Baakens valley) | `way/30142006` | 249 | 9.8 |
| Maitland Nature Reserve | `way/466370195` | 116 | 7.4 |
| Cape Recife Nature Reserve | `relation/3591028` | 301 | 3.8 |
| Lady's Slipper Nature Reserve | `way/383440097` | 456 | 2.6 |
| Groendal Wilderness Area (ECPTA) | `relation/18130721` | 22,357, CUT at the north edge | 1.8 |
| Swartkops River Estuary | `way/1027668951` | 979 | 0.5 |
| Sylvic, Happy Valley, Royalston, Varsvlei | | | 0 to 1.1 |

### The rule used

**How Cape Town is filtered, for comparison.** It is not, in its tiles: the trails profile takes every `path`, `footway`, `track`, `steps`, `bridleway` and `cycleway`, and Cape Town's archive carries 854 km of tagged pavement beside 868 km of path. Only its route list is filtered, by `osm_named_paths.py`: a route is a named `path`, `footway` or `steps` of 500 m or more in all, not tagged `footway=sidewalk|crossing`, not a bike trail by tag or name, not closed to walkers, and not already in a hiking relation. Cape Town gets away with it because its paths are on the mountain and its route list comes mostly from the guide.

**Here, two rules.**

1. **Tiles.** A way tagged `footway=sidewalk`, `crossing` or `traffic_island` is not put in the `paths` layer. That removes 491 km (half the box's foot mapping) by the mapper's own word, with no guess. Untagged footways stay: the tag is the only evidence, and a polygon test cannot be made inside Planetiler's YAML profile. The rule is in the shared profile, so each other region loses its tagged pavements when it is next rebuilt; no published archive changes until then.
2. **Routes.** The list is what `osm_named_paths.py` and `osm_relations.py` make, then read by hand against the classes above. A route is dropped when it carries a street's name, or more than half its length is on built ground or tagged pavement (classes 1 and 4), or it is a mountain-bike trail that carries no bike tag. A route mostly in class 5 is looked at on the map before it is kept: in the Van Stadens gorge class 5 is veld with no land use mapped, not street. (As first written this rule asked for half the length in class 2 or 3; that would have dropped the gorge's hikes for want of a mapped outline, so it was reworded before the list was read.) Dropping is done by adding the name to a short region drop list (see Task 3). What was dropped and why is listed under "Built".

### The numbers settled

| | Value | Why |
|---|---|---|
| bbox (W, S, E, N) | **25.15**, -34.10, 25.75, -33.75 | The spec's box with the west edge moved 0.05 degree (4.6 km). At 25.20 the Van Stadens Wild Flower Reserve, the first place the spec names for this region, is cut (its outline runs to 25.195 E) and the Van Stadens gorge beside it is mostly outside: the Natural Heritage Site holds 20.8 km of path, of which the spec's box has 2.7. Nothing else changes: no other region is near (Baviaanskloof's proposed box ends at 24.90 E). Woody Cape and the Alexandria Trail stay out, as the spec says. |
| `extract` | `za` | No border. |
| `focus` | 25.18, -34.06, 25.71, -33.84 | Van Stadens to Cape Recife, and north to the Aloe Trail above the Swartkops. Kariega, Coega and the open sea are left to panning. |
| `declination` | -31 | 30.6 deg W: WMM-2025 for 2027.0 at the focus centre (25.445 E, 33.95 S, 0.1 km), pygeomag. The Hex River check value came out at 27.0 deg W against the recorded 26.9. |
| `forecastHeightM` | 200 | The coast trails are under 50 m, the Van Stadens plateau about 250 m, and Lady's Slipper, the one real hill, 571 m in OpenStreetMap (603 m by the municipality's guide). 200 m is about where most of the inland walking is. |
| Rescue | MCSA Eastern Province (041 585 1555, then standby 073 755 2250), NSRI Emergency Operations Centre (087 094 9774), ambulance and fire 10177, police 10111, 112 from a cell phone | Every line is from `rescue-numbers.json` in the places research (read 2026-12-22): the MCSA's list v28, NSRI's own page, SAnews. The municipality's trail guides print the same 041 585 1555 for "Fire Department" and "Search and Rescue". One country. |
| Label | Nelson Mandela Bay | See below. |
| Group | none | Its own trip. |
| Size | estimated 12-16 MB (the spec's) | A third of the box is sea and the land is low. |

**The label.** "Nelson Mandela Bay". The box is the metro, not the city: Van Stadens, Maitland and Kariega are not in Gqeberha. It is the name of the body that runs most of the reserves and the name its own trail guides use for the place ("Nelson Mandela Bay Hiking Trails"), and it has not changed, where the city's name did in 2021 (the municipality's pages still write "Gqeberha (Port Elizabeth)"). The region's comment and its place cards say Gqeberha, so the search finds either. If the owner prefers "Gqeberha", it is one word in two files.

---

## Sources read (all in full, 2026-12-24)

| Source | What it gives |
|---|---|
| NMB Tourism listings: Sacramento Trail, Van Stadens Wild Flower Reserve, Lady's Slipper (Falcon Rock), Maitland Nature Reserve, Roseate Tern Hiking Trail, Cape Recife Nature Reserve, Sardinia Bay Nature Reserve, Coastal Fynbos Trail, Lower Guinea Fowl Trail, Grysbok Trail, Aloe Trail, Van der Kemp's Kloof, Grootkloof, Island Nature Reserve, Bushbuck Trail, Green Flag Trails, About NMBT, Tourism Safety Tips | Lengths, times, grades, hours, rules, permits, who to phone, history and nature |
| NMB Tourism "Hiking Trail Guide and Map" PDFs: Sacramento, Van Stadens, Lady's Slipper, Roseate Tern, Coastal Fynbos, Grysbok, Aloe, Van der Kemp's Kloof, Grootkloof | The same, in the municipality's printed form, with start co-ordinates |
| ECPTA: Island Nature Reserve page (visiteasterncape.co.za/parks/island) and the ECPTA Hiking Reserves Brochure (2024) | The Island: gate times, trail list, the reserve manager's number |
| NSRI, MCSA v28, SAnews | Already read for `rescue-numbers.json` (2026-12-22) |
| nelsonmandelabay.gov.za: home and emergency numbers page | Read. The emergency page gives numbers beside icons with no text labels, so nothing is taken from it. No reserves page found. |

The "Tourism Safety Tips" page is general city advice (parking, ATMs, hotel rooms). It has one line on walking, "It is better to explore in groups: there is safety in numbers", and beach lines ("Do not walk alone along an isolated beach", "Only swim in the designated bathing areas patrolled by lifeguards"). Those may be quoted on the Explore overview; nothing else from it is used.

---

## Tasks

### Task 1: Count, and settle the numbers

- [x] Run `count-osm.sh` on the spec's box and a wider west box. Results above.
- [x] Classify every walkable segment into pavement, reserve, green, built and other. Results above.
- [x] Count Cape Town's tagged pavements for comparison (854 km).
- [x] Declination and forecast height. Results above.
- [x] Commit this plan.

### Task 2: The region in the registries and their pins

**Files:** `tools/tiles/regions.json`, `app/src/lib/map/region.ts`, `app/src/lib/map/rescue.ts`; pins in `region.test.ts`, `rescue.test.ts`, `app/native-build.test.ts`, `app/scripts/native-assets.test.ts`. `seo.ts`'s `WITH_THE` is not touched ("in Nelson Mandela Bay").

- [x] Pins first, then the entries; `npx vitest run src/lib/map scripts native-build.test.ts`.
- [x] Not `.github/actions/map-files/action.yml` and not the root README's region count: both follow the release.

### Task 3: The pavement rule, the archives and the network

- [x] `trails-profile.yml`: `exclude_when: footway: [sidewalk, crossing, traffic_island]` on the `paths` layer.
- [x] Check no other tile build is running in WSL (the `durban` region is being built on this machine too), then from `tools/tiles`: `JAVA_XMX=3g ./build-trails.sh nelson-mandela-bay`, `./build-contours.sh`, `./build-hillshade.sh`, `./build-terrain.sh`, then `sh tools/network/build-osm-routes.sh nelson-mandela-bay ~/kaapspoor-tiles/work/net-nelson-mandela-bay`. The S34 and S35 E025 height cells are fetched by the build.
- [x] Confirm from the built archive that no pavement is in `paths` and compare its kilometres with the count.
- [x] Read the generated `nelson-mandela-bay-osm-paths.json` against the classes. Drop what the routes rule drops. If anything must be dropped, `osm_named_paths.py` gains an optional per-region drop list (`tools/network/<region>-osm-drop.json`: names, each with its reason), with a test, so the list survives a rebuild; a hand edit of the generated file would not.
- [x] `build_network.py` on the two lists; `npm run names -- nelson-mandela-bay` (then `git checkout --` every other region's names file); `npm run build:data`; `npm run tiles:list`; `npm run tiles:verify`.
- [x] Sizes into `tools/tiles/README.md`.

### Task 4: Places, landmarks, trail notes, summaries, overviews

No multi-day hike: nothing in the box is one (the Alexandria Trail is outside, by the spec).

- **Place cards**, each joined to its `parks` feature's `osm_id` as read from the built tiles, each only from the pages above:
  - Van Stadens Wild Flower Reserve (municipality): trails and their lengths, hours, no dogs, "A minimum number of two people is recommended as a safety precaution", who to phone, nature.
  - Lady's Slipper Nature Reserve (reached through Falcon Rock Adventure Centre): the trail, the permit "obtainable at Falcon Rock Adventure Centre", the wind warning at the summit in the municipality's words.
  - Maitland Nature Reserve (municipality): three trails. No hours, fee or rule is on its page, so none is given.
  - The Island Nature Reserve (ECPTA): Bushbuck Trail and the shorter trails, gate times, the entrance fee only as the municipality's listing gives it and credited to that listing (ECPTA's own page gives no fee).
  - Sardinia Bay Nature Reserve (municipality): the Sacramento Trail, the beach, "Fishing is not permitted as the coast has been declared a Marine Reserve".
  - Cape Recife Nature Reserve (municipality): the Roseate Tern Trail, the vehicle permit from Pine Lodge and that walkers who park outside the gate need none, hours.
  - Nelson Mandela University Nature Reserve: the Grysbok Trail, the Visitors' Book, no dogs.
  - The Baakens valley: no card. The tiles carry Settlers Park and Robert Searle Park, but no page read is about either park; the municipality's Lower Guinea Fowl Trail page is about the trail, so it is that trail's note.
- **Landmarks**, only where a page says something, positions from OpenStreetMap, and only if OpenStreetMap has the point: the Sacramento cannon and memorial, Cape Recife Lighthouse, the Cape Recife bird hide, Lady's Slipper (peak), Van Stadens Bridge, the Van Stadens bird hide, the Island's trig beacon, the Shell Mill ruins.
- **Trail notes** for the routes the pages describe and OpenStreetMap names: Sacramento Trail (relation 17784059), and whichever of Aloe Trail, Guinea Fowl Trail, Lady Slipper Trail, De Stades Trail, Sir Peregrine Maitland Trail, Igolomi Trail, Forest Walk, Boulder Trail and the Bushbuck Trail the build lists.
- **Route summaries**: `npm run summaries -- --tiles static/tiles nelson-mandela-bay`, each read against the sources before it is committed.
- **Overviews**: Day hikes and Explore. No Multi-day (nothing to show; the card stays closed) and no Scrambles.
- [x] Self-check with a copy of the region-content plan's `check-region.py`, then `npm run build:data`.
- [x] Check in the browser that the region's routes land in the right Day hikes group (the day-hikes design: written guides ahead of mapped paths).

### Task 5: Tests

- [x] `app/e2e/nelson-mandela-bay.spec.ts`, tagged `@core`, modelled on `e2e/golden-gate.spec.ts`: with the stored region the map is ready on its focus; the route list has the Sacramento Trail; Multi-day is closed; a reserve's place card opens with the municipality's group-size sentence in quotation marks; the emergency sheet shows the Eastern Cape lines and the NSRI line. The declination sentence is not asserted there: the sheet says it beside a bearing to a shelter, and no hut or shelter is written up in this region. The declination is pinned in `region.test.ts` instead.
- [x] `python -m pytest -q tools/network tools/multi-day`; `npm test`; `npm run check`; `npm run tiles:verify`; then, last, `E2E_PORT=4204 npx playwright test --grep "@core" --workers=2` and the region's spec.

`tiles:check` asks tiles.spoorsny.app for every archive, so it fails for this region until the archives are published. It is not run as a gate here.

### Task 6: Look at it

- [x] Playwright screenshots, desktop and phone, of the region overview, Day hikes, Explore, a trail card, a place card and the emergency sheet, into `C:\Users\keega\Documents\nelson-mandela-bay-check\`; the four archives copied to `tiles-nelson-mandela-bay-v1\` there.

### Task 7: Publish (each step needs the owner's yes; none is done here)

1. Read the place cards, trail notes and overviews, and look at the map over the city for anything that is still a pavement.
2. `gh release create tiles-nelson-mandela-bay-v1 --latest=false` with the four archives from `app/static/tiles/` (or the copy in the check folder).
3. Add `nelson-mandela-bay-v1` to `REGIONS` in `.github/actions/map-files/action.yml` and commit it.
4. `cd app && npm run tiles:publish`, then `npm run tiles:check`.
5. Merge `nelson-mandela-bay` into `main` (the registries and pins will conflict with `durban`'s: keep both entries, then `npm run tiles:list` again) and push.
6. The root README's region count.
7. The phone: download the region on Wi-Fi and check it with no signal.

---

## Built (2026-12-24)

**Archives** (`app/static/tiles/`, git-ignored; a copy is in `C:\Users\keega\Documents\nelson-mandela-bay-check\tiles-nelson-mandela-bay-v1\`), from a cut of `backdrop-za.osm.pbf` (2026-12-16):

| Archive | Bytes |
|---|---|
| `trails-nelson-mandela-bay.pmtiles` | 3,159,947 |
| `contours-nelson-mandela-bay.pmtiles` | 1,828,291 |
| `hillshade-nelson-mandela-bay.pmtiles` | 5,193,278 |
| `terrain-nelson-mandela-bay.pmtiles` | 2,184,760 |
| In all | 12,366,276 (12.4 MB) |

**The pavement rule in the built tiles.** At zoom 14 the `paths` layer carries 233.4 km of footway (709.6 km counted in the extract, 490.8 km of it tagged pavement), 287.3 km of path, 4.4 km of steps, 963.0 km of track and 89.8 km of cycleway. `verify-layers.sh` passed for trails and contours.

**Routes: 15.** One relation (Sacramento Trail) and 14 named paths. Dropped by the drop list: "Redhouse Road", a paved footway beside the road of that name (ways 1157608524, 1157608525, 1157608528, 1157608529). Left out by the tool's existing rules: the mountain-bike trails (Black Mamba, Main Loop, Puttergill Lane, Bridge View, Dodds Farm to Thomas Road and others), by their bike tags. Added by a change to the tool: the Lady Slipper Trail, tagged `access=no, foot=permit`; `foot=permit` now counts as walkable, with a test.

**Not routes, because OpenStreetMap has no named path for them:** the Roseate Tern, Coastal Fynbos, Grysbok, Van der Kemp's Kloof and Grootkloof trails, and the Bushbuck Trail on The Island. Each of the first five is a trailhead landmark at the start co-ordinates the municipality's guide prints; the Bushbuck Trail is on The Island's card.

**Listed with a line and no note:** Cairn Loop, Trig Beacon Hike, Van Stadens Dam Hike, Room with a View and Forest Hike in the Van Stadens gorge, and "Maitlands Nature Reserve Trails". No page read is about them. The gorge hikes look like one private venue's; who runs them and on what terms is on the wanted list.

**Content:** 7 place cards, 16 landmarks, 9 trail notes, 15 summaries (generated), overviews for Day hikes and Explore. No Multi-day and no Scrambles.

**POI drops** (`pois-nelson-mandela-bay-drops.txt` in the WSL work folder): 5 `hut -> shelter` and 13 `hut -> dropped` ways (buildings tagged as huts with no name, in town or on farms), and 2 `water -> dropped (in town)`. No named mountain hut is in the box, so the emergency sheet has no shelter to point to.

**Planned and not built:** landmarks for Van Stadens Bridge, the Shell Mill ruins and the Cape Recife bird hide (OpenStreetMap had no point to place them on, or the pages gave too little to say).

**Checks (2026-12-24):** `python -m pytest -q tools/network tools/multi-day`: 56 passed. `npm test`: 268 files, 4,876 tests passed. `npm run check`: 0 errors, 0 warnings. `npm run tiles:verify`: all 66 archives match the list. `E2E_PORT=4204 npx playwright test --grep "@core" --workers=2`: 44 passed (4.5 minutes), the region's four among them. The region's spec alone with `--workers=2`: 4 passed. Every quotation in the four content files (97) was searched for in the saved copies of the pages; one, ECPTA's "Requires endurance in hot weather", is split over two lines of the brochure's layout and was read by eye.

**Screenshots:** `C:\Users\keega\Documents\nelson-mandela-bay-check\`, desktop and phone.

## Wanted from the owner

Listed as each turns up, and repeated in the final report.

1. The municipality's own word on **dogs on the Sacramento Trail**: its listing says "Dogs on a leash are allowed but only on the lower trail", its guide PDF "Dogs on a leash are allowed only along the beach".
2. The same for **Van der Kemp's Kloof**: the listing says "Dogs allowed on a leash", the guide "No dogs allowed"; the listing 6.4 km and 2 to 3 hours, the guide 6.7 km and "1 / 2 Hours".
3. **Hours**: the Sacramento listing recommends 08h00 to 17h30, its guide says open daily 08h00 to 16h30. Van Stadens: the listing says the gate closes at 16h30 and, lower down, that the reserve is open daily 08h00 till 17h00; the guide says 07h30 to 18h00 in summer and 07h30 to 17h30 in winter.
4. **Fees.** The Island's R30 entrance fee is on the municipality's listing only, undated; ECPTA's own tariff page was not found. Cape Recife's vehicle permit prices (weekly R32.10, annual R163.30) are on an undated listing. The Lady's Slipper permit's price is on no page read.
5. **A closure or status notice** for any of these trails, if the municipality or ECPTA publishes one: none was found, and the texts say only when the pages were read.
6. **Any tide or sea-safety wording** from the municipality or the NSRI for the Sacramento and Roseate Tern trails. None was found, so none is written.
7. **The municipality's emergency numbers page** (nelsonmandelabay.gov.za/emergency-numbers) as a person sees it: the labels are images, so an automated read gets numbers without their names.
8. **Van Stadens Wild Flower Reserve's landline**: the municipality's listing prints (041) 956 0155, its guide 041 956 1055. Neither is on the card.
9. **Dogs on the Aloe Trail**: the guide says "Dogs on a leash are allowed", the listing "NO DOGS are allowed". Both are given.
10. **The Van Stadens gorge hikes** (Cairn Loop, Trig Beacon Hike, Van Stadens Dam Hike, Room with a View, Forest Hike): who runs them, whether the public may walk them and on what terms. vanstadensgorge.co.za did not resolve. They are drawn from OpenStreetMap with no access claim; say if they should be dropped.
11. **Lady's Slipper's height**: 603 m in the municipality's guide, 571 m in OpenStreetMap. Both are given.
12. **Maitland Nature Reserve's size and rules**: the municipality says 250 ha, OpenStreetMap's outline is 116 ha; its page has no hours, fee, dog rule or safety line.
13. **The Island's trail lengths and fee from ECPTA itself**: its brochure and the municipality's listing differ by a few hundred metres, and only the municipality's undated listing gives the R30 fee.
14. **Grootkloof's walking time**: the guide prints "1 / 2 Hours", the listing "1/2 HOUR". Both are quoted.
