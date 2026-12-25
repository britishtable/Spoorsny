# Soutpansberg Implementation Plan

**Goal:** `soutpansberg` (Limpopo: the range from Lajuma in the west, past Louis Trichardt, to Entabeni, Thathe Vondo and Lake Fundudzi) as a downloadable region built by the Golden Gate recipe, left ready for the owner to review and publish.

**Architecture:** Data only. The recipe at the end of `2026-12-24-golden-gate.md` is followed step for step; two trails are drawn from a farm's own published map on the OpenStreetMap ways under its lines, as at Bisley (`2026-12-24-kzn-midlands.md`).

**Worktree:** `.claude/worktrees/soutpansberg`, branch `soutpansberg` from `origin/main` (2ea8e40a). Nothing is pushed, uploaded, released or deployed from here.

## Measured (step 0, 2026-12-25)

`tools/tiles/count-osm.sh` on `backdrop-za.osm.pbf` (Geofabrik, 2026-12-16).

| | First look (29.10, -23.25, 31.00, -22.55) | As built (29.30, -23.10, 30.50, -22.80) |
|---|---|---|
| `highway=path` | 575 ways, 138.7 km (2 named, 0.9 km) | 250 ways, 58.9 km (none named) |
| `highway=footway` | 101 ways, 20.8 km (40 named, 16.3 km) | 48 ways, 3.1 km (3 named, 0.4 km) |
| Hiking relations | 2 | 2: Small Falls Trail and Baobab Trail, both Morning Sun Nature Reserve |
| Peaks | 61 (31 named) | 34 (15 named): Letsume 1,734 m, Hanglip 1,692 m, Lamiludzi 1,576 m, Tshiya 1,547 m |
| "Huts" | 5 | 5, all of them lodges in the Leshiba area |

This is thin. Of the first look's paths, 64.9 km are in the Kruger Park at its east edge. Inside the outlines of Medike, Leshiba, Luvhondo (Lajuma), Entabeni and Thathe Vondo OpenStreetMap has no path at all, only tracks. About 15.6 km of unnamed path lie on Hanglip's south slope above Louis Trichardt.

### The box

- **West, 29.30.** Takes in all of Luvhondo Nature Reserve (from 29.348) and the range's highest peak.
- **East, 30.50.** Takes in Lake Fundudzi, Thathe Vondo, Phiphidi and the botanical garden in Thohoyandou. It stops before the villages whose lanes OpenStreetMap names "Walking Path" (30.6 to 30.7) and before Kruger.
- **South, -23.10.** Holds Louis Trichardt, Entabeni and Goedehoop. Magoebaskloof's box begins about 60 km further south, so there is no overlap.
- **North, -22.80.** Holds Lake Fundudzi, Tshiya and the N1's way through the range.

No street rule: there are almost no pavements.

## Built

- [x] Four archives, 26,495,221 bytes (26.5 MB): trails 2,565,015, contours 6,574,537, hillshade 11,910,043, terrain 5,445,626. A hash-checked copy is in `C:\Users\keega\Documents\soutpansberg-check\tiles-soutpansberg-v1\` with `SHA256SUMS`.
- [x] `regions.json`, `region.ts` (declination -16: WMM-2025 gives 16.44 W; forecast height 1,300 m), `rescue.ts`, `tile-regions.json`, the pin tests, the size row.
- [x] Two listed trails, both on Zvakanaka Farm.
- [x] 6 place cards, 8 landmarks, names, summaries, overviews for Day hikes and Explore.
- [x] One way out (the farm's campsite) and no shelter.
- [x] `app/e2e/soutpansberg.spec.ts`, 5 tests, all `@core`.
- No areas, no scrambles, no multi-day hike, no `closed` mark: there is nothing listed that a managing body says is closed.

## Judgment calls

1. **The old hut trail is not a route.** SAFCOL lists Entabeni, Hanglip and Thathe Vondo among its sites (RFB007/2026), but its hiking and ecotourism pages name four trails, none of them here. They do not say that the Soutpansberg trail is closed either. The app says exactly that, and to phone 013 754 2724 first.
2. **Zvakanaka's trails are listed though they are for guests.** The farm publishes a map, and its lines match OpenStreetMap ways 1344080688, 1344080689, 1344080692, 1344988736 and 1344988737 at every bend. Its pages do not say whether day visitors may come, so each trail's text begins with that. The farm gives 4.9 km for the whole route; the mapped circle is 3.0 km without the two side paths. Both figures are given and no reason is claimed for the rest.
3. **"FAR SIDE - PRIVATE".** The farm's map prints these words over the south-east corner of both trails. The trails' text says so, and says to ask.
4. **Trail text sits on the leg.** Trail notes key on an OpenStreetMap id, and a hand-built route has none, so the text is the leg's `note` in `tools/network/soutpansberg-routes.json`. The preview shows it.
5. **Morning Sun's two trails are drawn and not listed.** Its own site is a parked domain and the lodge's refuses readers from this country.
6. **Leshiba's ten trails are told, not listed:** no day visitors, two nights at least, and no line that may be used.
7. **Leshiba's lodges have cards.** OpenStreetMap tags them as huts, so the map draws hut signs. Each card says that it is a lodge and not a shelter.
8. **Lake Fundudzi and Thathe Vondo have no walk.** No page by the people who look after them could be read, so the cards say that we cannot say who may go.
9. **The Old Salt Trail** (73 km, guided, booked with the Endangered Wildlife Trust) is described and not mapped: OpenStreetMap has no line for it.
10. **The botanical garden is not a way out.** It is a gate in a town, and would only be named, in a straight line, to people far off in the hills.

## Shape of the routes

Both are single unbroken loops that start and end at the campsite. None is in pieces and none is one-way.

## Wanted from the owner

- **SAFCOL:** whether the Hanglip and Entabeni trails are open, and any map.
- **Zvakanaka Farm:** whether day visitors may walk, at what price, and where to walk in the private corner. A GPX of the 4.9 km.
- **Endangered Wildlife Trust:** Medike's trail list, day visits, and a line of the Old Salt Trail that may be used.
- **Morning Sun / Mashovhela:** whether day visitors may walk its two trails.
- **Makhado municipality:** who may use the paths on Hanglip's slope.
- **Lake Fundudzi and the Thathe forest:** whom a visitor must ask.

## Publishing (each needs the owner's yes)

1. Review on the phone or the local build.
2. Merge after `wild-coast`, `kzn-south-coast` and any other open region, then run `npm run tiles:list` again and `npm run tiles:verify`.
3. `gh release create tiles-soutpansberg-v1 --latest=false` with the four archives.
4. Add `soutpansberg-v1` to `.github/actions/map-files/action.yml` and raise the root README's region count.
5. `npm run tiles:publish`, then `npm run tiles:check`.
6. Push, then check on the phone.
