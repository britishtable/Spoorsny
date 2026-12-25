# KZN South Coast Implementation Plan

**Goal:** `kzn-south-coast` (KwaZulu-Natal from Durban's southern edge to the Mtamvuna River: Oribi Gorge, Lake Eland, Umtamvuna, Vernon Crookes, Mpenjati, the Red Desert and the coast towns) as a downloadable region built by the Golden Gate recipe, left ready for the owner to review and publish.

**Architecture:** Data only. The recipe at the end of `2026-12-24-golden-gate.md` is followed step for step, with Durban's street rule and the KZN Midlands' way of drawing a trail from a reserve's own map. New since those regions: ways out for the emergency sheet, with their joins.

**Worktree:** `.claude/worktrees/kzn-south-coast`, branch `kzn-south-coast` from `origin/main` (2ea8e40a). Nothing is pushed, uploaded, released or deployed from here.

## Measured (step 0, 2026-12-25)

`tools/tiles/count-osm.sh` on `backdrop-za.osm.pbf` (Geofabrik, 2026-12-16), box 30.10, -31.10, 31.00, -29.95.

| | |
|---|---|
| `highway=path` | 1,720 ways, 244.7 km |
| `highway=footway` | 516 ways, 35.8 km |
| `highway=steps` | 89 ways, 1.6 km |
| Hiking relations | none |
| Peaks | 7 (5 named): Sihlutankungu 1,058 m, Mount Misery 982 m, Mkunya 905 m, Msikazi 560 m and one more |
| Huts | none |

Most named "paths" are numbered lanes from the eThekwini street register, as in Durban. Only four names of 500 m or more are trails.

Walkable km inside each reserve's outline: Lake Eland 26.5, Oribi Gorge 12.8, Umtamvuna 3.9, Frederika 0.9, Mpenjati 0.6, Red Desert 0.5, Umdoni Park 0.2. Vernon Crookes, Mbumbazi, Skyline and Mehlomnyama have none.

### The box

- **North, -29.95:** Durban's south edge. The two boxes share it and do not overlap.
- **South, -31.10:** just past the mouth of the Mtamvuna, and the whole Red Desert reserve.
- **West, 30.10:** takes in the west ends of Umtamvuna (30.12) and Lake Eland (30.14).
- **East, 31.00:** as far as the coast goes at 29.95 S, so no land is left between the two regions.

A strip of the Eastern Cape across the river is inside. About a third of the box is sea.

### The street rule: off-street, as Durban

| | km of path, footway and steps |
|---|---|
| Kept | 107.8 (53.6 away from houses, 54.2 in green) |
| Left out | 180.5 (131.4 street-named, 48.3 among houses, 0.8 pavement) |

The longest unnamed path left out is under 1 km, and none is a named trail, so no `keepPaths` are needed.

## Built

- [x] Four archives, 55,480,973 bytes (55.5 MB): trails 7,976,525, contours 16,758,237, hillshade 19,863,918, terrain 10,882,293. A copy is in `C:\Users\keega\Documents\kzn-south-coast-check\tiles-kzn-south-coast-v1\` with `SHA256SUMS`.
- [x] `regions.json`, `region.ts` (declination -29: WMM-2025 gives 29.00 W at the focus centre for 2027.0; the same run gives 26.98 for Hex River), forecast height 400 m, `rescue.ts`, `tile-regions.json`, the pin tests, the size row.
- [x] Five listed walks: Fish Eagle, Hoopoe Falls, Mziki, Samango Waterfalls, Nkonka.
- [x] 9 place cards, 4 landmarks, names, summaries, trail notes, overviews for Day hikes and Explore.
- [x] 7 ways out, six from a page that was read and one (the end of Old Pont Road) from the map and marked so, with their joins; no shelter.
- [x] `app/e2e/kzn-south-coast.spec.ts`, 8 tests, all `@core`.

## Judgment calls

1. **Nkonka is drawn from the reserve's own map.** OpenStreetMap has the path (ways 751043595, 751043596, 751043597) without a name. Ezemvelo's map of November 2025 was laid over OpenStreetMap on the boundary, the road and the other trails; the ways lie under its Nkonka line within a few tens of metres.
2. **Samango Waterfalls keeps OpenStreetMap's name.** Ezemvelo's map draws a path there and does not name it. The way is in two pieces. The second, 60 m, is a link down to the road and not part of the walk; the note says so. It stays drawn and is not counted: the walk is 1.5 km there and back.
3. **Baboon View is not drawn:** no mapped path lies under its line.
4. **Lake Eland's 26 km are drawn and not listed:** none has a name.
5. **Umtamvuna's other five trails, and the walks at Vernon Crookes, Umdoni Park, Skyline and River Valley, are described and not drawn.** They are not named, or not mapped.
6. **No closure is stated.** No page read, Ezemvelo's or another's, says that a trail at Oribi Gorge or Umtamvuna is closed or open again. The Day hikes page says exactly that and gives the numbers to ask.
7. **Fees are dated.** Ezemvelo's newest tariff found ran out on 31 October 2026. The chips say "old tariff" and the notes that it has ended.
8. **Hours that disagree are both given,** with their dates: Mpenjati (map and page). Words about closures, permits, fees, safety and access come from the managing body alone; BirdLife, SANRAL and the tourism office are used for nature, history and lengths only. So Red Desert and Umdoni Park say nothing of when or how one may visit.
9. **No Scrambles and no Multi-day hikes.** Fish Eagle has a "steep scramble" in Ezemvelo's words, but no page read grades it, and no hut trail is known here.
10. **Beaches, promenades and golf-estate paths are not listed.** Umdoni Park has a card, because the golf club's own page says it offers hiking trails.
11. **Rescue order:** mountain rescue's provincial cell, police, ambulance, 112, sea rescue, then eThekwini's line, marked as for Amanzimtoti to Umkomaas only: in OpenStreetMap that municipality ends at 30.27 S. Left out: the disaster centres of uMdoni (039 974 1130) and the Ugu district (039 682 2414), which uMdoni's page prints without hours and without saying they answer a call for rescue; Ugu's water call centre; the toll-free 0800 205 334.
12. **Clearwater farm is not a way out,** though a path joins the Fish Eagle Trail there: it is the farm's own road, and its site is gone.

13. **Twelve hut icons near Isipingo are not huts.** OpenStreetMap tags twelve roofs there (30.953 E, 29.988 S) as weather shelters, and the shared rule in `classify_pois.py` draws those as huts. The rule was left as it is; the emergency sheet does not name them.
14. **The Fish Eagle Trail's first 470 m are not on Ezemvelo's map.** The trails map in its plan for 2009 to 2013 draws the circle inside the reserve, and one entrance gate far to the north. OpenStreetMap's line starts outside, beside a road tagged private. The note says so and does not offer that road as the way in. The way out is where the public road ends, 280 m from the start; the point BirdLife gives for a main entrance was dropped, because the app joined it to the trail straight across unmapped ground.
15. **Changed when the regions were joined:** Hoopoe Falls, Samango Waterfalls and Nkonka are now marked there and back (`2026-12-25-there-and-back.md`), so their figures are of the whole walk and the notes no longer say one way. Mziki, whose ends the tar road joins, still says it. Before that: **one-way lengths are said in the first sentence of the note.** The app has a Shape chip, but "One way" there means a walk that ends elsewhere, and makes Start hike finish elsewhere; "Out and back" does not say that the length is of one leg.

## Could not be read

- `reddesert.co.za`: its certificate is for another name. Not bypassed.
- Ray Nkonyeni Municipality (`rnm.gov.za`): refuses automated reading (403).
- `clearwatertrails.co.za`: gone (410).
- Ezemvelo's trail maps for Umtamvuna and Vernon Crookes: only the small maps in the 2009 to 2013 management plans were found.

## Wanted from the owner

- **Ezemvelo:** the state of the trails at Oribi Gorge and Umtamvuna now, the tariff from 1 November 2026, and trail maps for Umtamvuna, Vernon Crookes and Skyline.
- **Lake Eland and River Valley:** a trail map they agree to have shown.
- **Red Desert:** whether visitors may still walk in by themselves.
- **Port Shepstone and Margate:** the municipality's own fire and emergency number.

## Publishing (each needs the owner's yes)

1. Review on the local build or the phone.
2. Merge. If `baviaanskloof` goes in first, both lists of regions conflict in the registries: keep both, then run `npm run tiles:list` again and `npm run tiles:verify`.
3. `gh release create tiles-kzn-south-coast-v1 --latest=false` with the four archives.
4. Add `kzn-south-coast-v1` to `.github/actions/map-files/action.yml` and raise the root README's region count.
5. `npm run tiles:publish`, then `npm run tiles:check`.
6. Push, then check on the phone.

## Checks

Results are in the hand-over report; logs and screenshots are in `C:\Users\keega\Documents\kzn-south-coast-check\`. All 14 quotations in the content were matched by script against the saved pages.
