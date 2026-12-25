# Wild Coast Implementation Plan

**Goal:** the Eastern Cape coast from the Great Kei River to the Mtamvuna as downloadable maps built by the Golden Gate recipe, left ready for the owner to review and publish.

**Architecture:** Data, and one new step in the tile build. The recipe at the end of `2026-12-24-golden-gate.md` is followed step for step, with Durban's street rule. New: footpaths end at the rivers they cross (`tools/tiles/crossings.py`), because this coast's rivers have no bridges.

**Worktree:** `.claude/worktrees/wild-coast`, branch `wild-coast` from `origin/main` (2ea8e40a). Nothing is pushed, uploaded, released or deployed from here.

## Two regions, one for the free limit

`wild-coast` and `pondoland`, as `docs/superpowers/specs/2026-12-21-four-new-regions-design.md` proposed. The coast runs south-west to north-east, so one box from the Kei to the Mtamvuna would be mostly sea and empty inland corners. The owner decided on 22 December 2026 that the two boxes count as one region for the free-region limit, so both have `"group": "wild-coast"`, as the Drakensberg pair has its own.

| | West | South | East | North | Archives |
|---|---|---|---|---|---|
| `wild-coast` | 28.375 | -32.70 | 29.45 | -31.75 | 41,811,620 B (41.8 MB) |
| `pondoland` | 29.30 | -31.75 | 30.20 | -31.10 | 28,520,232 B (28.5 MB) |

- They share the edge at 31.75 S and do not overlap.
- **Pondoland meets the KZN South Coast's box** (30.10 to 31.00, -31.10 to -29.95) along 31.10 S from 30.10 to 30.20 E, and does not overlap it. The coast is at about 30.18 E there. The last stretch of the Eastern Cape, from there to the Mtamvuna, is already in the KZN South Coast's box.
- **The Kei end is included.** The design of 21 December started at 28.70 E. Starting at the Kei mouth keeps the archives well under the KZN South Coast's 55.5 MB, so the whole coast asked for is there, though no walk is listed west of Dwesa.

## Measured (step 0, 2026-12-25)

`backdrop-za.osm.pbf` (Geofabrik, 2026-12-16).

| | `path` | `footway` | Named, 500 m or more | Hiking relations |
|---|---|---|---|---|
| wild-coast (counted from 28.30, -32.75) | 397 ways, 196.1 km | 123 ways, 69.6 km | Mphu Tshenge | 3697432, in part |
| pondoland (counted to 30.10, -31.05) | 91 ways, 35.6 km | 103 ways, 106.3 km | Waterfall Bluff, Cathedral Rock | 3697432, in part |

Walkable km inside the reserves: Mkambati 13.0, Hluleka 6.5, Silaka 4.7, Dwesa-Cwebe none.

### The street rule: off-street

Path, footway and steps left out as among houses: 17.3 of 217.5 km (wild-coast), 4.1 of 167.3 km (pondoland). No named trail is lost, so there are no `keepPaths`.

### Rivers: the new step

OpenStreetMap draws single footways over river mouths and on along the beach, tagged `ford=yes`, `ford=boat` or nothing. The map's `paths` layer would show those crossings as plain path. `crossings.py` ends the path at the water: inside a mapped estuary, at a mapped river, and at a stream where the way is tagged `ford`. 19 ways are cut in each region: 1.2 km of crossings in wild-coast, 3.4 km in pondoland. The route list, the ways out and the map come from the same cut.

It cannot find a mouth that is mapped as a plain stream with no `ford` tag. The Mkhosi, east of Mbotyi, is one. The overview and the way out both say so.

## Built

- [x] Eight archives, sizes in `tools/tiles/README.md`. A copy with `SHA256SUMS` is in `C:\Users\keega\Documents\wild-coast-check\`.
- [x] Registries and pins. Declination -30 for both: WMM-2025 gives 30.07 W and 29.56 W at the focus centres for 2027.0, and the same run gives 26.91 for Hex River. Forecast height 100 m for both.
- [x] Three listed walks, all from OpenStreetMap: Mphu Tshenge; Waterfall Bluff; Cathedral Rock.
- [x] 4 place cards, 10 landmarks, names, summaries, trail notes, overviews for Day hikes and Explore.
- [x] 5 ways out, all from a page that was read, with their joins; no shelter.
- [x] `app/e2e/wild-coast.spec.ts` and `app/e2e/pondoland.spec.ts`, 7 tests each, all `@core`.

## Judgment calls

1. **No multi-day hike.** The agency describes a 100 km hike from Coffee Bay to Port St Johns. The site it links to is a domain for sale, and the one operator's site found was last changed on 13 September 2022. Nothing read shows it can be booked today.
2. **Relation 3697432, "Port St. Jones to Coffee Bay", is not listed** (`skipRelations`). It never reaches Coffee Bay, runs mostly on roads and village streets, and has gaps at the rivers. Its paths are still drawn.
3. **No Scrambles.** Nothing read describes one.
4. **Day hikes has one walk in one region and two in the other.** The unnamed paths at Mkambati, Hluleka and Silaka are drawn, and the cards say they have no names.
5. **Hole in the Wall is a landmark and not a walk.** No official page gives the way from Coffee Bay.
6. **Mapuzi Viewpoint Track is not listed:** it is tagged for bicycles and motor vehicles.
7. **Changed when the regions were joined.** Mphu Tshenge and Waterfall Bluff are marked there and back (`2026-12-25-there-and-back.md`), and their figures are of both ways. Cathedral Rock is in two pieces, which the build refuses for there and back, so it stays "3.1 km mapped" and its note says that it is walked there and back. Waterfall Bluff's note no longer calls its line the last part of the day from Mbotyi: it comes to the waterfall from the east, and that day from the west. Before that: **one-way lengths.** All three walks are marked `out-and-back` in `data/route-shapes.json`, and each note opens by saying that the distance is one way. The Distance chip in a list still shows the one-way figure: the app has no "each way" mark.
8. **Mountain rescue.** The Eastern Province lines come first, then the KwaZulu-Natal duty cell, which the same list says also helps here. The municipalities' disaster numbers are left out: their pages give no hours.
9. **No current day visitor's fee is given.** The only figures found are from 2020/21.
10. **From Waterfall Bluff the emergency sheet names no way out.** A mapped road is about 300 m from the start of the line, but it has no name or number, and the rules in `app/scripts/exits.ts` leave such roads out.
11. **"Hikers Huts" at Hluleka is drawn as a shelter** by the shared rule in `classify_pois.py`. No page read mentions it, so the emergency sheet does not name it, and the reserve's card says not to count on it.
12. **Dwesa-Cwebe's size is not given.** The agency's page says 39 000 ha, and OpenStreetMap's outline is about 5,100 ha.
13. **Crime is given in the agency's words with its date**, 26 April 2023. No newer notice for this coast was found.

## Routes in several pieces

- **Cathedral Rock:** one walk in two pieces (1.2 and 1.9 km) with one gap of about 40 m at the Mlambomkulu River. No branches.
- Mphu Tshenge and Waterfall Bluff are each one piece.

## Could not be read

- `ecpta.co.za`: no answer.
- `wildcoasthikes.com`, which the agency links to: a domain for sale.
- Hluleka's reserve map: the agency's link opens a web page, not a map.
- King Sabata Dalindyebo Municipality's tourism safety tips: the page came back unreadable.
- Port St Johns Municipality's public notice of 2 December 2026: the page has no text.

## Wanted from the owner

- **The agency (043 492 0881):** trail maps and names for all four reserves, the day visitor's fees now, whether Mphu Tshenge is open, and what it says about buffalo on foot at Dwesa.
- **Waterfall Bluff:** whose land it is, where cars may be left, and whether a guide is required or only advised.
- **Port St Johns to Coffee Bay:** whether anyone takes bookings, and a line they agree to have shown.

## Publishing (each needs the owner's yes)

1. Review on the local build or the phone.
2. Merge. `baviaanskloof` and `kzn-south-coast` touch the same registries: keep every region, then run `npm run tiles:list` and `npm run tiles:verify` again.
3. `gh release create tiles-wild-coast-v1 --latest=false` and `gh release create tiles-pondoland-v1 --latest=false`, four archives each.
4. Add `wild-coast-v1` and `pondoland-v1` to `.github/actions/map-files/action.yml`, and raise the root README's region count.
5. `npm run tiles:publish`, then `npm run tiles:check`.
6. Push, then check on the phone.
