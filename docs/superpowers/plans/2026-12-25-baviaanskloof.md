# Baviaanskloof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** `baviaanskloof` (Eastern Cape: the kloof from Nuwekloof Pass to Patensie, the reserve, the Baviaanskloof and Kouga mountains) as a downloadable region built by the Golden Gate recipe, left ready for the owner to review and publish.

**Architecture:** Data only. The recipe at the end of `2026-12-24-golden-gate.md` is followed step for step; no code, tile profile or server change.

**Tech Stack:** as the Golden Gate plan (WSL Ubuntu with osmium, Planetiler, GDAL, tippecanoe; SvelteKit, Vitest, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-21-four-new-regions-design.md`, "More provinces (proposed)".

**Worktree:** `.claude/worktrees/baviaanskloof`, branch `baviaanskloof` from `origin/main` (2ea8e40a). Nothing is pushed, uploaded, released or deployed from here. Other regions may be built at the same time and touch the same registries: join them afterwards and run `npm run tiles:list` again.

## Global Constraints

All of the Golden Gate plan's. The ones that bite here:

- **The managing body's own words** for closures, permits, fees, hours, rules and safety. The Eastern Cape Parks and Tourism Agency (ECPTA) speaks for the reserve, Go Baviaans for the Leopard Trail and Cedar Falls, each farm for its own walks.
- **A 4x4 road is not a hike.** Tracks are drawn as tracks and never listed.
- **Walking is not free here.** Every route says who may walk it. Buffalo live in the reserve.
- **Where two pages disagree, both are given and credited:** the road from Patensie, the reserve's size, the Kouga Dam's date.
- **No guessed line.** A hike that cannot be drawn whole is not offered as a hike.
- No Darklife. No GPX whose licence is not stated.
- Owner-gated, each needing a fresh yes: `gh release create`, `npm run tiles:publish`, `git push`, any deploy, the phone.

## Review Focus

1. **Is the reserve open?** ECPTA's pages carry no closure. A political party's press statement of 24 June 2026 says guests were being told the reserve is closed until the end of December 2026 for road damage. It is not the managing body, so the app does not repeat it: the card says ECPTA's pages do not say, and to phone first. **Get ECPTA's word before publishing.**
2. **The Leopard Trail row.** OpenStreetMap has 28.6 of about 60 km. Expected: its note opens by saying it is not the whole trail; it is not under Day hikes; there is no Multi-day purpose.
3. **The buffalo notice is from 2012.** Expected: its date is given wherever it is quoted.
4. **Three of the four day walks are for guests only.** Expected: each says so first.
5. **Way out.** Expected: three farms and camps with receptions, no shelter.

---

## Measured (step 0, 2026-12-25)

`tools/tiles/count-osm.sh` on `backdrop-za.osm.pbf` (Geofabrik, 2026-12-16):

| | Proposed box (23.80, -33.75, 24.90, -33.45) | As built (23.55, -33.76, 24.90, -33.45) |
|---|---|---|
| `highway=path` | 41.7 km (11.4 km named) | 111 ways, 75.3 km (5 named, 38.3 km) |
| `highway=footway` | | 8.8 km |
| Path + footway + steps | | **84.1 km** |
| `highway=track` | | about 1,845 km |
| Hiking relations | 0 | 0 |
| Peaks | | 50, 12 named: Cockscomb 1,768 m, Smutsberg 1,758 m, Kougakop 1,719 m |

**The box.** Moved 0.25° west of the proposal to hold Nuwekloof Pass, Cedar Falls and the Leopard Trail: more than half the named path is there. Moved 0.01° south to hold all of the Kouga Dam and Patensie's middle. That overlaps the Garden Route's box by 0.01° x 0.45°. A first build went 0.01° further and took in the Garden Route's Cycad Trail, which then stood under this region's Day hikes with nothing to say who may walk it: the edge was moved up and all four archives built again. East to 24.90 for the Cockscomb; Nelson Mandela Bay starts at 25.15. Left out: Willowmore (33.30 S), the reserve's southern tip (to 33.82 S), and about 7.5 km of unnamed path south of the box.

`tools/tiles/classify_walk.py`: tagged pavement 0; green or open ground 42.2 km; unclassified 43.1 (measured on the first build's box). No path carries a street's name. So the plain rule is enough and `areas` is empty.

Focus: 23.60 to 24.06 E, 33.65 to 33.47 S. Declination: 29.30 W at the focus centre (WMM-2025 for 2027.0), so -29; the same script gives Hex River's figure as recorded. Forecast height 800 m: the listed lines run from 515 to 1,180 m.

| Outline | OSM | Hectares | Card |
|---|---|---|---|
| Cape Floral Protected Area (the Baviaanskloof reserve) | `w1298634241` | 197,516 | yes |
| Kouga Nature Reserve | `w1278848810` | 4,072 | no page found |
| Sepree Rivier Private, Mierhoopplaat | `w729753108`, `w747495415` | 1,730, 1,156 | no (private or cut) |

## Tasks

- [x] Counts, box, declination.
- [x] Registries and pins.
- [x] Four archives, from a cut of the 2026-12-16 extract (`OSM_PBF`).
- [x] `build_network.py`, names, `build:data`, `tiles:list`, `tiles:verify`.
- [x] Landmarks with permanent ids, trail notes, place card, overviews, generated summaries (each read).
- [x] Ways out with `joins`; `check_nearest.py`.
- [x] Quotations checked by script against the saved pages.
- [x] `app/e2e/baviaanskloof.spec.ts`.
- [x] Full checks and pictures (below).

## Built

| Archive | Bytes |
|---|---|
| trails | 1,353,828 |
| contours | 17,673,122 |
| hillshade | 14,978,353 |
| terrain | 8,396,293 |
| All four | 42,401,596 |

- **Routes (5 rows, all OpenStreetMap ways, each one piece):** Leopard Trail (28.6 km, part of the trail), Cedar Falls (3.3 km one way), Watervalkloof (1.7), Voetpad se kloof (2.9), Dam se kloof (1.8).
- **Day hikes (4)**, **Explore.** No Scrambles (no route has a grade) and no Multi-day.
- **Landmarks (14):** Cedar Falls and its base camp, Nuwekloof Pass, Makkedaat Cave, Smitskraal, Rooihoek, Doodsklip, Bergplaas hut, Combrink's Pass, Grasnek Pass, the interpretive centre, Komdomo, Kouga Dam, Cockscomb.
- **Place cards (1), overviews (2), trail notes (5).**
- **Ways out (3):** Cedar Falls Base Camp, Bo-Kloof, Kamerkloof. **Shelters (0).** `check_nearest.py`: at all 129 network points the sheet names a way out by its walk, never over twice the shortest.

### Not built, and why

- **Leopard Trail as a multi-day hike:** the mapped line is over 50% short of the published length; the recipe stops at 25%.
- **Baviaans Canyon Trail** (five days, 75.8 km): its operator publishes GPX files for four of the five days with no licence.
- **Rietrivier Trail** (Makkedaat), **Witkruis** and **Kudu** (Bo-Kloof), **Gabriel's Loop** (Go Baviaans), and the reserve's **Poortjies, Komdomo river, Pete's Pools and Maqpeek** walks: no line in OpenStreetMap by name.
- **Bushman paintings** that OpenStreetMap marks on farms: no landowner's page read sends the public to them.
- **Bakkrans, Makkedaat and Leopard Trail huts and caves as shelters:** booked.
- **Komdomo and the reserve's gates as ways out:** no listed route is near, and whether they are staffed now could not be confirmed.

## Judgment calls

1. **The Leopard Trail stays a row.** Its line and name are on the map in any case, and the row is where a hiker reads that it is not the whole trail and needs a booking.
2. **Kamerkloof's two walks are listed** though they are for guests: the farm publishes them, and each note says so first.
3. **The card is called Baviaanskloof Nature Reserve.** The map's label is OpenStreetMap's "Cape Floral Protected Area", and the card says so.
4. **"Watervalkloof"** is OpenStreetMap's name; Bo-Kloof calls it Waterkloof. The fix belongs in OpenStreetMap.
5. **The Patensie road.** Go Baviaans says closed to all vehicles (undated); Baviaans Tourism says open to 4x4s (October 2026). Go Baviaans' words are the card's warning, and Baviaans Tourism's stand below them.
6. **There and back** (added when the regions were joined; `2026-12-25-there-and-back.md`). Cedar Falls, 6.5 km, and Watervalkloof, 3.3 km against the farm's 3, give the whole walk. Voetpad se kloof and Dam se kloof stay the line once, 2.9 and 1.8 km: each ends where the mapping stops, with nothing named there but the kloof itself and no published length to hold it against, and their notes say one way.
7. **No fee chip.** The conservation fee found is the 2024/2025 tariff's, so it is told in words with its year.

## Wanted from the owner

1. **ECPTA's word on whether the reserve is open,** and from when (Komdomo 087 286 6494).
2. A current ECPTA buffalo and walking rule: the only one found is from 2012.
3. ECPTA's current conservation fee and gate hours.
4. From Go Baviaans: leave to use a line for the Leopard Trail and the Canyon Trail's GPX files.
5. When high water closes Cedar Falls and Dam se kloof.
6. Maps of Poortjies, Komdomo river, Pete's Pools and Maqpeek.
7. Who may climb the Cockscomb, and across whose land.

## To publish (each step needs the owner's yes)

1. Get ECPTA's word on the closure; review the pictures and texts.
2. If another region has landed first: merge, `npm run tiles:list` again, checks again.
3. `gh release create tiles-baviaanskloof-v1` with the four archives from `C:\Users\keega\Documents\baviaanskloof-check\tiles-baviaanskloof-v1\`.
4. Add `baviaanskloof-v1` to `.github/actions/map-files/action.yml`.
5. `npm run tiles:publish`, then `npm run tiles:check`.
6. The root README's region count; merge and push to `main`, archives first.
7. The phone.

## Checks

Run on 25 December 2026 on a machine shared with other builds and browser suites. Browser tests on port 4231, two workers, against a preview of the finished build.

- `npm run build`: passes. `npm run check`: 0 errors, 0 warnings. `npm run tiles:verify`: all 82 archives match the list.
- `npm test`: 298 files, 5,448 tests, all pass. An earlier full run had one file fail to load (`LocatorMap.test.ts`, "__SVELTEKIT_PAYLOAD__ is not defined"); alone it passed.
- `python -m pytest -q tools` from the root stops while collecting (17 errors: `kaap_geocode`, `kaap_routelines` and `mm_scraper` are found only from their own folders, which have their own `pytest.ini`). Run folder by folder: geocode 98, routelines 39, scraper 75, the rest 217, all pass.
- `@core` suite: 84 passed, 5 failed (`map.spec.ts` 357 and 907, `profile.spec.ts` 37, `tracks.spec.ts` 27, `ways-out.spec.ts` 46). The same five alone with one worker: all pass. It ran before the last edit to the reserve card's text.
- The region, day-hikes, purposes, areas, backdrop, ways-out and map-lost specs, 118 tests: 115 passed, 3 failed (`areas.spec.ts` 353 and 770, `map-lost.spec.ts` 113). Alone with one worker the two in `areas` pass; `map-lost.spec.ts` 113 failed again.
- `map-lost.spec.ts` 113 ("a region picked while the map is lost is the one that comes back, in 3D too", Cape Town to Hex River) takes 60 to 80 s of its 90 s here. Three more runs: 2 passed, 1 failed. Then six on the base commit (2ea8e40a): 6 passed; and six on this branch: 6 passed. It is intermittent on this branch; it was not seen to fail on the base.
- `e2e/baviaanskloof.spec.ts`: 5 passed, run again on the final build.
- 27 quotations checked by script against the saved pages: 26 found. The other is from ECPTA's visitor guide, whose two-column PDF splits the sentence; it was read whole in ECPTA's activity leaflet.
- The four archives in `C:\Users\keega\Documents\baviaanskloof-check\tiles-baviaanskloof-v1\` have the hashes of those in `app/static/tiles/`.
