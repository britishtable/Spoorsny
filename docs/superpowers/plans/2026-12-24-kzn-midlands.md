# KZN Midlands Implementation Plan

**Goal:** `kzn-midlands` (KwaZulu-Natal: Howick, the uMngeni valley, the Karkloof to Blinkwater, Midmar, Hilton, and Pietermaritzburg with its reserves) as a downloadable region built by the Golden Gate recipe, left ready for the owner to review and publish.

**Architecture:** Data only. The recipe at the end of `2026-12-24-golden-gate.md` is followed step for step. New here: two walking trails drawn from a reserve's own published map, on OpenStreetMap ways that lie under its lines.

**Spec:** `docs/superpowers/specs/2026-12-21-four-new-regions-design.md`, "More provinces (proposed)", build order step 5.

**Worktree:** `.claude/worktrees/kzn-midlands`, branch `kzn-midlands` from `origin/main` (8076cbfb). Nothing is pushed, uploaded, released or deployed from here.

## Measured (step 0, 2026-12-24)

`tools/tiles/count-osm.sh` on `backdrop-za.osm.pbf` (Geofabrik, 2026-12-16).

| | Design's box (29.95, -29.60, 30.45, -29.20) | As built (29.95, -29.68, 30.50, -29.20) |
|---|---|---|
| `highway=path` | 250 ways, 87.9 km (16 named, 11.6 km) | 427 ways, 128.3 km (17 named, 11.7 km) |
| `highway=footway` | 184 ways, 54.8 km (4 named, 1.7 km) | 243 ways, 59.3 km (5 named, 1.8 km) |
| `highway=steps` | 0.3 km | 27 ways, 0.3 km |
| Path + footway | **142.7 km** (the design says 141) | **187.6 km** |
| `highway=track` | not counted | 3,263 km of ways that touch the box, mostly plantation and farm |
| Hiking relations | none | none |
| Peaks | 8 (7 named) | 11 (8 named): Nhlosane 1,977 m, Mount Gilboa 1,772 m, Johnstone's Kop 1,670 m, Swartkop 1,451 m, Loskop 1,325 m, The Knoll 1,263 m, Town Hill 1,058 m, Signal Hill 895 m; the highest, 2,022 m, has no name |
| Huts | none | none |

Walkable km inside each reserve's outline: uMngeni Valley 19.5, Mahathunzi Estate 17.4, Bisley Valley 9.1, Hilton College Estate 7.0, Mbona 6.1, Michaelhouse 5.3, Karkloof 1.8, Beacon Hill 0.9, Queen Elizabeth Park 0.7, Midmar 0.4, Blinkwater 0.2. Doreen Clark, James Wakelin and Albert Falls have none.

Where the 187.9 km (steps included) lies, by `classify_walk.py`:

| Class | km | Named km |
|---|---|---|
| Tagged pavement | 1.0 | 0.0 |
| Named reserve | 68.6 | 9.8 |
| Other green or open ground | 20.5 | 0.8 |
| Built ground | 32.9 | 0.6 |
| Unclassified ground | 65.0 | 2.3 |

### The box: two edges moved

- **South, -29.60 to -29.68.** The design's edge runs through the middle of Pietermaritzburg. It cuts off Bisley Valley (9.1 km of path, the second-best public reserve here) and the National Botanical Garden.
- **East, 30.45 to 30.50.** The design's edge cuts Blinkwater Nature Reserve in two. It stops short of Cumberland Nature Reserve (30.500 to 30.525), whose own site says it "is not open to day visitors".

No overlap with Durban (from 30.65 E) or the Drakensberg regions (to 29.85 E).

### The street rule: the plain one

The off-street rule was run in full and not used.

| | km of path, footway and steps |
|---|---|
| Kept | 174.8 (86.1 away from houses, 88.7 in green) |
| Left out | 11.9 (9.8 among houses, 1.0 pavement, 1.1 street-named) |

(The run counts whole ways that touch the box, so its total is 186.6 km, not 187.9.)

It would take out 6% of the foot mapping, in 189 short pieces: the longest is 530 m and only two pass 250 m. There is no register of numbered lanes as in Durban. It would also drop 62 km of `track`, which in this farming country are real ways. The plain rule already leaves the 1.0 km of tagged pavement out.

## Built

- [x] Four archives, 23,402,823 bytes (23.4 MB): trails 5,283,864, contours 4,676,595, hillshade 8,880,698, terrain 4,561,666. A hash-checked copy is in `C:\Users\keega\Documents\kzn-midlands-check\tiles-kzn-midlands-v1\` with `SHA256SUMS`. The design guessed 12 to 16 MB; the box is larger, and hillshade and terrain are over half of it.
- [x] `regions.json`, `region.ts` (declination -27: WMM-2025 gives 26.99 W at the focus centre for 2027.0, and the same run gives 26.90 for Hex River, as recorded; forecast height 1,200 m), `rescue.ts`, `tile-regions.json`, the pin tests, the size row.
- [x] Two listed trails: Bisley's hiking and birding trails.
- [x] 11 place cards, 3 landmarks, names, summaries, overviews for Day hikes and Explore.
- [x] `app/e2e/kzn-midlands.spec.ts`, 6 tests, all `@core`.
- [x] One small change to the app: an area's slug `kzn` is written "KZN" (`areas.ts`); a trail's preview said "Kzn Midlands".

## Judgment calls

1. **Bisley's two trails.** The reserve's map (June 2022) draws a 5 km hiking and a 2.4 km birding trail. It was laid over OpenStreetMap on seven shared corners and junctions, which agree to about 50 m. The routes in `tools/network/kzn-midlands-routes.json` follow the mapped ways under the published lines. Where none lies under, nothing is drawn: about 120 m between junctions 24 and 23, and about 800 m between 7 and 8. A mapped path does join 7 to 8, but up to about 200 m from the published line, so it was not used. The hiking trail is therefore 3.5 km in three pieces; the birding loop is 1.6 km, without the map's short spurs.
2. **The two named paths by the uMngeni are not listed.** "Pinnacles to Ellis Hut Path" (3.0 km) and "Falcon Hut Path" (0.8 km) look like part of WESSA's reserve and were first built as such. A check of every point against the outlines put both wholly on Hilton College Estate, across the river. The school's page calls its reserve its boys' "backyard" and says nothing about public visits. They stay drawn on the map. WESSA's own 19.5 km of paths have no names in OpenStreetMap, so they are drawn and cannot be listed.
3. **Blinkwater Trails is not a multi-day hike here.** Its site is undated (footer 2016, map of May 2022), and OpenStreetMap has 0.2 km of it. It is on Blinkwater's card, with the words that its status is not known.
4. **The Yarrow Walk is described and not drawn.** Private farm, open on selected weekdays, and not mapped.
5. **"Woodland walk"** (way 1331915414) stays drawn and is not listed: nothing says whose land it is.
6. **Mbona's paths** are drawn and not listed; its card says they are for owners and their visitors. Hilton College has a card that says the same of its estate. Mahathunzi and Michaelhouse, also private or school land, have none.
7. **Karkloof Falls has no entry.** The access page refused automated reading, and no other page read says how the public gets there.
8. **Howick's gorge walk is not called open.** Time Out (February 2026) reports plans to lease it.
9. **Rescue order:** mountain rescue's provincial cell, Pietermaritzburg's fire service (two lines), uMngeni's control room, police, ambulance, 112. The toll-free 0800 205 334 stays out, as in the other KwaZulu-Natal regions: two MCSA lists disagree on it. No private person's cell is given.
10. **Ezemvelo's https certificate has expired.** It was not bypassed; its plain http address was read, and is the link given.
11. **Sizes differ between bodies and OpenStreetMap** (uMngeni Valley 900 and 670 ha, Bisley 350 and 300, Karkloof 3,655 and 1,760). Both are given.

**Changed when the two regions were joined (`regions-wave3`):** a route drawn in several pieces gives their sum, said as "mapped", with no estimated time; before, it gave the longest piece alone. Bisley's hiking trail reads 3.5 km mapped, not 1.8 km.

## Checks

Results are in the hand-over report; logs and screenshots are in `C:\Users\keega\Documents\kzn-midlands-check\`. All 16 quotations in the content were matched by script against the saved pages.

## Wanted from the owner

- **WESSA, uMngeni Valley:** hours, dogs, a trail list or map, and which areas close and when.
- **Hilton College:** whether the public may walk on its estate, and how to book.
- **Msunduzi Municipality:** any page or notice on Bisley and on Ferncliffe (hours, fees, rules, safety).
- **Ezemvelo:** pages for Queen Elizabeth Park, Midmar, Doreen Clark and Blinkwater; gate, hours and fee for Karkloof.
- **Blinkwater Trails:** whether they are open, and a GPX of the line.
- **Karkloof Falls:** `karkloof.co.za` answered 403. A saved copy of its page on access and permits.
- **Howick Falls:** the municipality's notice on the falls (its page answers 404) and the state of the gorge walk.
- **Botanical garden:** the entrance fee, and which dog fee is right (R20 or R5 a visit).
- **Yarrow Walk:** open days, and a GPX from a walker.
- **A walk at Bisley** between junctions 7 and 8, to close the gap.

## Publishing (each needs the owner's yes)

1. Review on the phone or the local build.
2. Merge after `magoebaskloof`, then run `npm run tiles:list` again and `npm run tiles:verify`.
3. `gh release create tiles-kzn-midlands-v1 --latest=false` with the four archives.
4. Add `kzn-midlands-v1` to `.github/actions/map-files/action.yml` and raise the root README's region count.
5. `npm run tiles:publish`, then `npm run tiles:check`.
6. Push, then check on the phone.
