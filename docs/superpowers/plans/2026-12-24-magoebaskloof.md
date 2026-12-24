# Magoebaskloof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** `magoebaskloof` (Limpopo: Haenertsburg, the Woodbush and Grootbosch forests, Debengeni, Tzaneen and the Wolkberg) as a downloadable region built by the Golden Gate recipe, left ready for the owner to review and publish.

**Architecture:** Data only. The recipe at the end of `2026-12-24-golden-gate.md` is followed step for step; no code, tile profile or server change.

**Tech Stack:** as the Golden Gate plan (WSL Ubuntu with osmium, Planetiler, GDAL, tippecanoe; SvelteKit, Vitest, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-21-four-new-regions-design.md`, "More provinces (proposed)".

**Worktree:** `.claude/worktrees/magoebaskloof`, branch `magoebaskloof` from `origin/main` (8076cbfb). Nothing is pushed, uploaded, released or deployed from here. `kzn-midlands` is built at the same time in its own worktree and touches the same registries: the two are joined afterwards, and `npm run tiles:list` run again.

## Global Constraints

All of the Golden Gate plan's. The ones that bite here:

- **The managing body's own words** for closures, permits, fees, hours, rules and safety. SAFCOL speaks for the hut trail and Debengeni. For the Wolkberg Wilderness Area no page by the managing body could be found, and every text about it says so.
- **A trail whose status cannot be confirmed is not presented as open.** SAFCOL's trail page (modified 6 September 2026) takes bookings and carries no closure notice. That is what the hike's text says, with "ask SAFCOL which huts and stages it is booking".
- **No guessed line.** Nothing here is guessed, and no day has a gap.
- **Where two pages disagree, both are given and credited:** paths in the Wolkberg ("There are no trails" against "There are marked trails"), its size, the Swartbos Trail's difficulty, the Iron Crown's height, the Three Matrons' species.
- No Darklife. The Friends of the Haenertsburg Grasslands' own site was not there on 24 December 2026 (one address now leads to an unrelated site), so it is neither cited nor linked.
- Owner-gated, each needing a fresh yes: `gh release create`, `npm run tiles:publish`, `git push`, any deploy, the phone.

## Review Focus

1. **The hut trail's stages.** SAFCOL's page gives no stages. The three days are the first three of SA-Venues' five-day example. Expected: the text says so, and each day's published figure is credited to SA-Venues.
2. **Waterfall Hut.** The mapped path passes about 280 m from it. Expected: day 2 ends on the path, the bed is at the hut, and the day's note says there is no mapped path between them.
3. **The Wolkberg.** Expected: no permit, fee, hours or open/closed statement anywhere, and "ask before you go".
4. **Rescue.** Expected: the MCSA Gauteng team's two standby numbers, which the MCSA's own list says cover Limpopo, then the national lines. No Limpopo ambulance number is shown because none could be read.
5. **Fees.** R55, R86 and R245 are SAFCOL's from 1 April 2026: they need rereading each April.

---

## Measured (step 0, 2026-12-24)

`tools/tiles/count-osm.sh magoebaskloof 29.75 -24.20 30.25 -23.65` on `backdrop-za.osm.pbf` (Geofabrik, 2026-12-16):

| | Approved box | One wider test box (29.65, -24.30, 30.40, -23.60) |
|---|---|---|
| `highway=path` | 285 ways, 43.6 km (2 named, 2.1 km) | 75.4 km |
| `highway=footway` | 227 ways, 103.2 km (40 named, 63.1 km) | 110.3 km |
| `highway=steps` | 5 ways, 0.1 km | |
| Path + footway | **146.8 km** (spec: 143) | 185.7 km |
| `highway=track` | 485.1 km | |
| Hiking relations | 4: Magoebaskloof Hiking Trail Routes 1 to 4 | the same |
| Peaks | 31, 18 named, 27 with `ele`: Iron Crown 2,126 m, Ribbokkop 2,051 m, Serala 2,050 m | |
| Huts | 7 named (the six trail huts and the Mountain Club's Wolkberg Hut), 2 unnamed | the same |

Where the walkable kilometres are (`tools/tiles/classify_walk.py`): tagged pavement 0.1 km; green or open ground 111.2; built ground 25.3 (unnamed village paths near Moria and Tzaneen); small named reserves 0.2; unclassified 10.1. No path carries a street's name. So the plain rule is enough and `areas` is empty.

| Outline | OSM | Hectares | Walkable km |
|---|---|---|---|
| Woodbush State Forest | `r19470060` | 3,973 | 15.6 |
| Grootbosch Forest Nature Reserve | `r19470061` | 4,636 | 14.9 |
| Wolkberg Wilderness Area | `r15762314` | 19,795 | 11.1 |
| New Agatha Forest Reserve | `r19470111` | 3,059 | 0.5 |
| Tzaneen Dam Nature Reserve | `w1242510485` | 1,820 | 0.2 |
| Lekgalameetse (cut south and east), Bewaarkloof (cut) and seven more | | | 0 |

The box edge cuts Lekgalameetse and Bewaarkloof, but neither has any mapped path in the wider test box either.

**The box is the approved one, unchanged.** Focus: 29.89 to 30.14 E, 24.06 to 23.77 S. Declination: 17.99 W at the focus centre (WMM-2025 for 2027.0), so -18; the same script gives Hex River's 26.93 as recorded. Forecast height 1,600 m: the listed lines run from about 1,010 m to 2,040 m and the hut trail from 1,116 m to 1,732 m.

## Tasks

- [x] Counts, box, declination.
- [x] Registries and pins (pins first; they failed until the entries existed).
- [x] Four archives, from a cut of the 2026-12-16 extract (`OSM_PBF`, the wider test box): the full extract was abandoned after the WSL machine ran out of room with other builds on it. Layer verification passed for all.
- [x] `build_network.py` on the two generated lists; two links added with `--add`; names; `build:data`; `tiles:list`; `tiles:verify`.
- [x] `tools/multi-day/build.py magoebaskloof`.
- [x] Landmarks with permanent ids, trail notes, place cards, overviews, generated summaries (each read).
- [x] Quotations checked by script against the saved pages.
- [x] `app/e2e/magoebaskloof.spec.ts`.
- [x] Full checks and pictures (below).

## Built

| Archive | Bytes |
|---|---|
| trails | 2,541,963 |
| contours | 8,353,909 |
| hillshade | 8,636,288 |
| terrain | 4,911,672 |
| All four | 24,443,832 |

- **Routes (11 rows):** the three-day hut trail; Route 4 of the same trail; Louis Changuion Trail, Swartbos Trail, Iron Crown Trail, Doggy Walk; in the Wolkberg Serala Trail, Serala-The Horns, Kruger's Nose, Nose to Wonderwoud Camp Site, Wonderwoud Trail.
- **Multi-day (1):** Magoebaskloof Hiking Trail, three-day loop, 32.9 km mapped against SA-Venues' 41 km (20% less; the recipe stops at 25%). Days 7.3, 11.4 and 14.2 km against 9, 14 and 18.
- **Landmarks (15):** the six trail huts, Wolkberg Hut, Debengeni Falls, Iron Crown, Serala Peak, the Three Matrons, O'Connor Monument, Long Tom View Site, John Buchan Monument, Haenertsburg Village Hall.
- **Place cards (2):** Wolkberg Wilderness Area, Woodbush State Forest.
- **Overviews (3), trail notes (9), generated summaries (10).**

### Not built, and why

- **Makgeng Mountain Trail** (8.6 km, booked by email with an indemnity form): no mapped line.
- **Rooikat Trail** (New Agatha): OpenStreetMap has its boards but no named line, and no managing body's page was found.
- **Lekgalameetse, Grootbosch, New Agatha, Tzaneen Dam:** no card. Either no path in the box or nothing published by a body that manages them. South African Tourism does describe Lekgalameetse, but the box cuts it and holds none of its paths.
- **The champion gum trees** (the Fourth Kin, 83.7 m) are told on the Woodbush card, not marked: no page read gives where they stand.
- **SAFCOL's other versions of the trail** (2 to 5 nights): no published stage list from SAFCOL.

## Judgment calls

1. **One hike, three days.** Of the versions SA-Venues lists, this is the one it says hikers recommend, and all of it is on mapped paths.
2. **The start is Dokolewa Pools Hut,** as in SA-Venues' stages, though the road ends at De Hoek Hut. The walk between them is not part of the line, and the text says so.
3. **Relations 1 to 3 are folded into the hike; Route 4 stays a row.** The hike walks only its first 1.2 km, and its own note says it is unfinished.
4. **Two short links of mapped track** (115 m and about 50 m) join the relations.
5. **Bramasole Walk and River Walk are not listed.** They are in the grounds of a hotel and a guest farm. Both stay drawn on the map.
6. **"Swartbos Hikking Trail"** is OpenStreetMap's spelling and shows on the list and the map. The note's text calls it the Swartbos Trail and says why. The fix belongs in OpenStreetMap.
7. **The Mountain Club's 074 125 1385, not 3385.** Its Johannesburg section's rescue and contact pages and the club's national list print 1385; the section's home page prints 3385.
8. **The Letaba Herald's R50 permit** for a "55 km Woodbush Reserve Trail" is given as the newspaper's, beside SAFCOL's own pages, which have no such permit.
9. **Debengeni was closed in February 2020** after drownings (Letaba Herald). SAFCOL's 2026 page and tariff offer it, so no closure is shown; its warnings are quoted.
10. **The generated summary of the Serala Trail** says the line "starts near Serala Peak" and that the high point is at the end. Both are true (both ends are within 240 m of the peak), but it reads oddly. The note above it says plainly that the path climbs to the peak.

## Wanted from the owner

1. A page or contact from LEDET or Limpopo Wildlife Resorts for the **Wolkberg Wilderness Area**: permit, fee, gate, hours, rules, whether there are marked trails; and the same for **Lekgalameetse**. LEDET's site has no reserves page, and limpopowildliferesorts.co.za did not resolve.
2. From SAFCOL: the hut trail's **stage list and map**, which huts are open now, and whether there is a day permit (the R50 the Letaba Herald speaks of).
3. **Debengeni's hours.**
4. The **Friends of the Haenertsburg Grasslands'** current site and trail map.
5. The **Iron Crown**: whose land the path crosses and whether you may walk it without a guide.
6. The **Swartbos Trail**: who manages it, its length and its grade.
7. **Rooikat Trail**: who manages it and whether it is open.
8. A **Limpopo ambulance number** from the province's own page.
9. Which is right for the **Three Matrons**: Pinus oocarpa or Pinus pseudostrobus.
10. A word to the Mountain Club's Johannesburg section that its **home page prints a different rescue number**.
11. Whether **Bramasole Walk** and the Herb Cottage's **River Walk** are open to other walkers.

## To publish (each step needs the owner's yes)

1. Review the pictures and texts.
2. Join with `kzn-midlands`; `npm run tiles:list` again; checks again.
3. `gh release create tiles-magoebaskloof-v1` with the four archives from `C:\Users\keega\Documents\magoebaskloof-check\tiles-magoebaskloof-v1\`.
4. Add `magoebaskloof-v1` to `.github/actions/map-files/action.yml`.
5. `npm run tiles:publish`, then `npm run tiles:check`.
6. The root README's region count; merge and push to `main`, archives first.
7. The phone.

## Checks

Run on 24 December 2026 on a machine shared with several other builds and browser suites.

- `python -m pytest -q tools/network tools/multi-day tools/tiles`: 203 passed.
- `npm run build`: passes. One earlier attempt stopped with "no space left on device" (the disk was full at that moment).
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 281 files, 5,155 tests, all pass. An earlier full run had 2 failures in `trail-notes.test.ts`, because two notes did not carry the exact names of their routes; the names were corrected.
- `npm run tiles:verify`: all 74 archives match the list.
- `@core` suite, two workers: 57 passed, 4 failed, every failure a time limit reached while waiting for the map to draw (`map.spec.ts` "selecting a route with a line draws it", `osm-trails.spec.ts` "tapping a line selects its route", `photos.spec.ts` "a pinned photo shows on its track", `tracks.spec.ts` "a GPX file is imported"). The same four run alone with one worker: 4 passed.
- `e2e/magoebaskloof.spec.ts`: 5 passed, run again on the final build. The core suite ran before three last edits to texts (two overview sentences' wording and two notes' names).
- 58 quotations checked by script against the saved pages: 57 found (capitals and a closing full stop aside). The other is OpenStreetMap's own spelling of a trail's name, which is not on any page.
- The four archives are hash-identical in `app/static/tiles/` and `C:\Users\keega\Documents\magoebaskloof-check\tiles-magoebaskloof-v1\`.
