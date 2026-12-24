# New regions beyond the Cape: Garden Route, Little Karoo, Magaliesberg, Drakensberg, Mpumalanga, Amathole, West Coast, Groot Winterhoek

Drafted 2026-12-21; the owner answered its questions the same evening (see "Decided by the owner").
**Nothing here is built yet**: a plan comes next, then the build. Launch plan step 3, "country
coverage, as build-pipeline work" (`2026-12-21-launch-design.md`). Shaped after the Hex River design
(`2026-12-06-hex-river-navigation-design.md`), the closest earlier region: it too had no Mountain
Meanders guide. The filename keeps its first name ("four new regions"); the scope grew to nine.

## Intent

The app leads on written depth in five Western Cape regions and is behind on coverage. A hiker in
Johannesburg, Durban or George should open the app and find their mountains drawn as well as Table
Mountain is: the map, every OpenStreetMap trail, the places and their rules, the landmarks, and the
multi-day hikes. Then the guides deepen over time.

Each new region is mostly data. The build pipeline already turns a bbox into four archives. The
work is in the parts that quietly assume a Mountain Meanders guide, Western Cape rescue numbers, and
a South Africa-only OSM extract.

## Decided by the owner (2026-12-21)

1. **The list is nine regions, all now:** Garden Route (with Robberg and the Otter), Little Karoo
   (Swartberg, Donkey Trail, Gamkaberg, Elandsberg), Magaliesberg, Northern and Southern
   Drakensberg, Mpumalanga Escarpment, Amathole (Hogsback), West Coast (Postberg, Saldanha, the two
   Koeberg routes) and Groot Winterhoek. Anysberg and Mt Zebra wait.
2. **The Drakensberg is two regions that count as one** for the free-offline-region rule. The
   escarpment has no clean physical gap; the split is only for download size. See "Region pairs and
   premium".
3. **Lesotho's escarpment strip is in.** See pipeline change 2 and "Rescue across the border".
4. **The Grand Traverse is out at launch.**
5. **The Magaliesberg is Gauteng's only region for now.**
6. **Kaapsehoop is not added** to the Mpumalanga box.
7. **The owner has no tracks or club contacts** for these areas: every line comes from OSM, a
   managing body or a club's published file, or is drawn dashed as approximate.

## Goals

1. Each region downloadable like the five today: trails, contours, hillshade and terrain on R2, with
   the new `parks` layer and place cards from the places design
   (`2026-12-21-places-on-the-map-design.md`).
2. Every named OSM hiking relation in the region as a route, grouped into areas a hiker recognises
   (Royal Natal, Cathedral Peak, Tsitsikamma), not one flat list of a hundred routes.
3. The multi-day hikes the managing bodies publish, under the existing multi-day model and line
   ladder.
4. Safety that is right for each region: its own rescue numbers (both countries' in the
   Drakensberg), a forecast height that fits its mountains, its own declination.
5. Every Mountain Meanders route outside today's five regions joins a region, except Anysberg and
   Mt Zebra.

## The regions

Sizes are estimates (see "Estimated archive sizes"). Managing bodies are from the research files
listed under "Content inputs", and each is confirmed again when its card is written.

### Garden Route and Tsitsikamma

| id | label | bbox (W, S, E, N) | km² | Covers |
|---|---|---|---|---|
| `garden-route` | Garden Route | 22.35, -34.12, 24.00, -33.75 | ~6,200 (about a fifth of it sea) | George and the Outeniqua peaks, Wilderness, the Knysna forests (Goudveld, Diepwalle, Harkerville), Featherbed, Robberg, Nature's Valley, Tsitsikamma and the whole Otter Trail, the Outeniqua and Harkerville trails |

The coast and the first mountain range, George to Storms River. It ends at 33.75 S, where the
Little Karoo begins. Managing bodies: SANParks Garden Route National Park (Tsitsikamma, Knysna and
Wilderness sections), CapeNature (Robberg, Outeniqua), Featherbed (private).

### Little Karoo and the Swartberg

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `little-karoo` | Little Karoo | 21.20, -33.75, 22.70, -33.25 | ~7,700 | The Swartberg from Gamkaskloof (Die Hel) to Meiringspoort, the Swartberg Pass and the Swartberg Hiking Trail, Groenfontein and the Donkey Trail, Calitzdorp, Gamkaberg and the Tierkloof trail, Ladismith and the Elandsberg trail |

It meets the Garden Route along 33.75 S between 22.35 and 22.70 E, so no route is in both.
Together they would have made one box of about 15,000 km², with the Outeniqua passes and a hundred
kilometres of farmland between the coast and the Swartberg: two trips, two regions. Managing bodies:
CapeNature (Swartberg, Gamkaberg), the Donkey Trail's private operator (Living Waters, Groenfontein).

### Magaliesberg

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `magaliesberg` | Magaliesberg | 27.10, -25.95, 28.00, -25.60 | ~3,500 | Kgaswane above Rustenburg, Mountain Sanctuary, the Mountain Club's kloofs (Tonquani, Grootkloof, Castle Gorge, Dome Pools), Hartbeespoort, Hennops, the northern edge of the Cradle of Humankind |

Gauteng's and the North West's home range, an hour from three million hikers, and Gauteng's only
region for now. The west edge moved from 27.15 to 27.10 so Kgaswane (27.19 E) is not on the margin.
Low relief, so small. Managing bodies: North West Parks and Tourism Board (Kgaswane); the Mountain
Club of South Africa (Johannesburg and Magaliesberg sections) and the Johannesburg Hiking Club for the
permit kloofs; private reserves and trails (Mountain Sanctuary Park, Hennops, Harties).

### Drakensberg: two regions, north and south

The escarpment runs about 200 km from north-west to south-east. One rectangle around it
(28.78-29.85 E, 28.58-29.95 S, about 15,700 km²) is mostly empty corners and comes to an estimated
**140-175 MB**, with a hillshade near 50 MB, well over the 30 MB gate in `report-size.mjs`. Two boxes
stepping down the diagonal cover the same hiking at less than half the size each.

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `drakensberg-north` | Northern Drakensberg | 28.78, -29.22, 29.62, -28.58 | ~5,800 | Royal Natal and the Amphitheatre, the Sentinel car park and chain ladders (Witsieshoek), Mnweni, Cathedral Peak and Didima, Monk's Cowl and Champagne Castle, Injisuthi, Mafadi |
| `drakensberg-south` | Southern Drakensberg | 29.00, -29.95, 29.85, -29.22 | ~6,600 | Giant's Castle, Highmoor, Kamberg, Lotheni, Vergelegen, Sani Pass and Cobham, Garden Castle, Bushman's Nek, Sehlabathebe |

The split at 29.22 S falls between Injisuthi (29.12 S) and Giant's Castle camp (29.27 S): a line
between two of Ezemvelo's sections, not a gap in the mountains. Hikers already speak of the Northern
and Southern Berg. Both boxes take in about 10-15 km of the Lesotho plateau behind the escarpment:
the summits, the tops of the passes and the ground above them are on that side of the border.

Managing bodies: Ezemvelo KZN Wildlife for every section of the park; the Sentinel route is reached
through Witsieshoek Mountain Lodge (its managing authority not stated on the pages read: the card
says only what the pages say); community land at Mnweni; Lesotho's parks authority for Sehlabathebe.

### Mpumalanga escarpment

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `mpumalanga-escarpment` | Mpumalanga Escarpment | 30.55, -25.25, 31.05, -24.40 | ~4,750 | Sabie and the Fanie Botha forests, Graskop, God's Window and the Pinnacle, Mount Sheba, Pilgrim's Rest, Mac Mac, Bourke's Luck, the Blyde River Canyon to the Three Rondavels and Swadini |

Kaapsehoop (25.59 S) and Verloren Vallei (30.12 E) are outside, by the owner's choice; their research
waits for a later region. Managing bodies: Mpumalanga Tourism and Parks Agency (Blyde River Canyon,
God's Window); SAFCOL for the plantations and the Fanie Botha trail; Mount Sheba (private).

### Amathole (Hogsback)

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `amathole` | Amathole | 26.75, -32.80, 27.40, -32.45 | ~2,400 | Hogsback and its forest walks, the Amatola Trail from Maden Dam to the Tyume River, the Amathole forests |

Its own region rather than part of an "Eastern Cape" one: Mountain Zebra, the Baviaans and the Wild
Coast are 150 km or more away. Managing bodies: the Department of Forestry, Fisheries and the
Environment (DFFE) owns the Amatola Trail and its huts, with Amatola Trails as booking agent; village
walks cross private and community land.

### West Coast

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `west-coast` | West Coast | 17.85, -33.70, 18.50, -32.95 | ~5,000 (a large part sea and lagoon) | West Coast National Park and Postberg, Langebaan, Saldanha Nature Reserve, Koeberg |

Flat and coastal, so small. Koeberg (33.66 S) is 23 km north of Cape Town's box. Managing bodies
(to research): SANParks West Coast National Park, Saldanha's reserve, Eskom for Koeberg.

### Groot Winterhoek

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `groot-winterhoek` | Groot Winterhoek | 18.95, -33.25, 19.40, -32.85 | ~1,900 | The Groot Winterhoek Wilderness Area above Porterville: De Tronk, Die Hel, the jeep tracks and river routes |

Its own small box, 60 km from the West Coast box and just north of the Hex River's (north edge
33.10 S, west edge 19.15 E). It overlaps the Hex River box slightly in its south-east corner; the
region already up wins there, as for the Winelands and the Hex. Stretching the Hex box instead was
rejected: the Hex is already the largest archive (53 MB), and its approximate network lines are drawn
on its DEM grid. Managing body: CapeNature.

## The Mountain Meanders routes outside today's regions

Thirteen routes in `data/routes.json` sit in no region, so no region lists them today. Most have no
coordinates yet.

| MM area | Route | Joins | Note |
|---|---|---|---|
| `garden-route--little-karoo` | Otter Trail | `garden-route` | Multi-day; needs locating |
| | Robberg Trail | `garden-route` | Needs locating |
| | Donkey Trail | `little-karoo` | Multi-day, private; needs locating |
| | Swartberg | `little-karoo` | A pointer to CapeNature's page; needs locating |
| `cape-karoo` | Gamkaberg | `little-karoo` | Needs locating |
| | Elandsberg Stanley's Light Trail | `little-karoo` | Ladismith; needs locating |
| | Anysberg | none yet | 20.7 E, 50 km west of the Little Karoo box: waits |
| `west-coast` | Koeberg, Koeberg Dikkop trail | `west-coast` | Located |
| | Postberg Flower trail | `west-coast` | Located |
| | Saldanha Nature Reserve | `west-coast` | Needs locating |
| | Groot Winterhoek | `groot-winterhoek` | Located (19.11 E, 33.10 S) |
| `other-areas` | Mt Zebra Park | none yet | Cradock, Eastern Cape: waits |

**A trap to avoid.** `entriesInRegion` files an *unlocated* route with its MM area whenever any
*located* route of that area is in the region. With the Otter Trail located inside `garden-route`,
an unlocated Donkey Trail (same MM area) would be listed on the Garden Route. Every route in
`garden-route--little-karoo` and `cape-karoo` must be located before the Garden Route or Little
Karoo ships. Anysberg is already located outside every box, so it stays unlisted. The geocode tool's
overrides and provenance gate apply as usual.

## Content inputs

Research written for this design on 2026-12-21, in the session scratchpad
(`C:\Users\keega\AppData\Local\Temp\claude\s\813504282668\scratchpad\places\research\`). The files
are inputs to the build, not published as they are: each fact is re-checked against its cited page
when it goes into `data/`.

- `multi-day-new.json`: Otter, Donkey Trail, Swartberg Hiking Trail, Amatola, Outeniqua, Harkerville
  Coast, Tierkloof (Gamkaberg), Groot Winterhoek (De Tronk and Die Hel). Each has the managing body,
  days, sleeps, published distances, booking, fees, status, safety, sources and conflicts.
- `drakensberg-mpumalanga.json`: 15 place cards (Royal Natal, Sentinel, Cathedral Peak, Monk's Cowl,
  Giant's Castle, Injisuthi, Kamberg, Garden Castle, Sani Pass and Cobham, Blyde River Canyon,
  God's Window, Mount Sheba, Kaapsehoop, the Fanie Botha forests, Verloren Vallei).
- `gardenroute-magaliesberg.json`: 17 place cards (the Garden Route NP sections, the Knysna forests,
  Featherbed, Robberg, Outeniqua, the Mountain Club kloofs, Mountain Sanctuary, Kgaswane, Hennops,
  Harties).
- `hogsback.json`: Hogsback and the Amathole forests.

Still to research: West Coast places, the Little Karoo's places beyond its trails, the
Drakensberg's remaining sections (Highmoor, Lotheni, Vergelegen, Mnweni, Bushman's Nek,
Sehlabathebe), and every region's rescue numbers.

## What each region gets at launch, and what is later

**At launch, every region:**
- The map, built with the places profile: trails, the `parks` layer and its outlines, every named
  path, bike-trail states, landmarks (`pois`), contours, hillshade, terrain. Names for the search
  (`npm run names`).
- Every named OSM `route=hiking|foot|walking` relation as a route (`build-osm-routes.sh`,
  `build_network.py`), with climb, profile and SAC difficulty as the Cape regions have.
- Areas from the parks' own outlines (see the pipeline section), so routes group by place.
- Place cards for the most-walked places (the content inputs above; managing body first, only pages
  read in full, `checked` date).
- Landmark write-ups only where a cited page says something. An empty landmark file is acceptable;
  invented prose is not.
- Rescue numbers, forecast height and declination for the region.
- Purpose overviews for Multi-day and Explore once there is content; none for Scrambles.

**Multi-day hikes at launch**, under `data/multi-day-<region>.json` and the line ladder: repo network,
then targeted OSM ways, then a published GPX from the managing body or a club, then cautious DEM
inference drawn dashed. A stranger's GPX only corroborates. With no tracks from the owner, the third
rung is the most any line can claim beyond OSM.

| Region | Hike | Status in the research (to be confirmed in the managing body's words) |
|---|---|---|
| `garden-route` | Otter Trail (also in MM) | Open on 18 Nov 2026 per an independent site: SANParks' own wording still needed |
| `garden-route` | Outeniqua Hiking Trail | Closed per an independent site; Millwood Hut out after a fire: needs SANParks' notice |
| `garden-route` | Harkerville Coast Trail | Coastal section closed since 12 Jan 2026 per third-party reports: needs SANParks' notice |
| `little-karoo` | Swartberg Hiking Trail | CapeNature: Ou Tol hut closed until further notice; Gamkaskloof closed |
| `little-karoo` | Donkey Trail (also in MM) | No status on the operator's page; CapeNature says Gamkaskloof is closed, which the trail enters. Ask the operator |
| `little-karoo` | Tierkloof (Gamkaberg) | No closure notice on CapeNature's page |
| `amathole` | Amatola Trail | Open 1 September to 31 May (booking agent's page) |
| `groot-winterhoek` | De Tronk and Die Hel overnight | CapeNature: all overnight huts closed for repairs; overnight hiking and camping permitted |
| `drakensberg-south` | Giant's Cup Trail | To research |
| `mpumalanga-escarpment` | Prospector's, Blyde River Canyon, Fanie Botha | To research (Fanie Botha's status first) |
| `magaliesberg` | Kgaswane's overnight trail, if it still runs | To research |

The source rule decides what can go up: a closure or opening shows only in the managing body's own
words and date. Where the research has only a third party (the three SANParks trails), the hike
waits for SANParks' notice. sanparks.org refuses fetches, so the owner may need to save that page
into `multi day hikes/`.

**Later:** the Grand Traverse (out at launch, by the owner's decision: unofficial, mostly in Lesotho,
no managing body to quote, and its line would fall to dashed inference along an escarpment where the
wrong gully in mist is the danger); trail notes per OSM route; graded scrambles (no grades are
invented; MM's grades do not exist here); satellite packs; Anysberg, Mt Zebra, Kaapsehoop and the
rest of the country as map-only regions (a separate design); Gauteng beyond the Magaliesberg.

## What in the pipeline assumes Mountain Meanders, and must change

Measured in the code on 2026-12-21.

1. **Areas and their names come only from the guide.** `area-shapes.ts` seeds the washes from MM
   route points (`REGION_SHAPES`, per region), and `trails.ts` names an area only by a guide route's
   spelling (`areaNamesOf`). A route in a shape with no guide name falls back to the bare region, so
   today a region without MM is one flat "Routes" list (the Hex). For the Drakensberg that would be
   dozens of routes across 150 km.
   *Change:* an area can be defined by an OSM protected-area or park outline: an entry in
   `data/areas.json` with its own `name`, an `osm` id and a region-prefixed id
   (`drakensberg-north--royal-natal`), its polygon pulled from the OSM extract into `areas.geojson`
   once and committed (hand corrections kept, as today). `areaPathAt` uses that name when no guide
   names the area. `validateAreas` accepts these ids and an empty `popular` list (a popular route
   still needs sources).
2. **The OSM extract is South Africa only.** `build-trails.sh` (and, through the same file,
   `build-pois.sh` and `tools/network/build-osm-routes.sh`) read `$WORK/downloads/region.osm.pbf`,
   Geofabrik's South Africa. The Lesotho strip would come out blank.
   *Change:* a per-region `extract` in `regions.json`, `za` by default and `za+ls` for both
   Drakensberg regions. For `za+ls` the scripts read a merge of Geofabrik's South Africa and
   Lesotho extracts. `build-backdrop.sh` already fetches both (`backdrop-za.osm.pbf`,
   `backdrop-ls.osm.pbf`, with Eswatini) and merges them with `osmium merge`. They must be of the same
   day, because Planetiler refuses extracts of different dates ("Nodes must be sorted") and the two
   countries share their border nodes. The fetch-and-merge moves into one helper both scripts call.
   The DEM (Copernicus) already covers Lesotho; `clip-archive.sh` cuts at the box, not the border.
   The `pois` town rule and the `parks` layer are checked on Lesotho's villages and Sehlabathebe.
3. **`regions.json` says a bbox is the extent of the MM areas' routes plus 6 km.** True for four of
   the five. *Change:* the comment says a bbox is chosen for its hiking and its size. `areas` stays
   empty for regions with no guide (the Hex precedent). `garden-route` and `little-karoo` list
   their MM areas only after the locating above.
4. **Rescue numbers are the Western Cape's for every region** (`RESCUE` in `emergency.ts`, checked
   against the Western Cape Government's page). *Change:* rescue numbers per region, each from the
   provincial, managing body's or national page, with its checked date. This is safety: a region
   does not ship without it. The Drakensberg has two countries' numbers; see below.
5. **The forecast is for 1,700 m everywhere** (`HEIGHT_M` in `forecast.ts`, and the text in
   `MapToolbar.svelte`). The Drakensberg's summits are near 3,400 m, the West Coast's below 400 m.
   *Change:* a `forecastHeight` per region (also settles the open Overberg note).
6. **Declination is per region already**, but each value is looked up (WMM-2025) rather than copied
   as -25 from the Cape: it changes across the country.
7. **Region pairs.** A `group` on a region (`"group": "drakensberg"` on both halves) in
   `regions.json`, `region.ts` and the tile manifest. See "Region pairs and premium".
8. **The usual region chores:** `REGIONS` in `region.ts` and its test pin, `REGIONS` in
   `.github/workflows/deploy.yml`, a release number per region in
   `.github/actions/map-files/action.yml`, `tiles:list` and `tiles:publish`, a `focus` box per
   region.
9. **Purposes with nothing to show.** Scrambles has no graded routes in these regions. Its card must
   not offer an empty list (the builder checks what it does today).

Not affected: `tools/pathnames/extract.mjs` serves Cape Town only; the multi-day, landmarks,
overviews, exits and map-names readers already treat a missing file as empty.

## Rescue across the border

The Drakensberg's escarpment edge is the border, so a hiker on a summit or at the top of a pass is in
Lesotho. The emergency sheet must be right on both sides:

- **The numbers differ by country.** South Africa's rescue for the Berg is a KwaZulu-Natal (and on
  the Witsieshoek side, Free State) service, plus the national numbers. Lesotho has its own police
  and emergency numbers. Each is taken only from an official page (the provincial government,
  Ezemvelo, Lesotho's government or police), with its checked date, and shown under its country's
  name.
- **The sheet picks by position, not by region.** In the two Drakensberg regions it reads the
  position against the border (the backdrop already carries national borders; a simplified border
  line ships with the region data) and puts that country's numbers first, with the other country's
  below. It never hides either.
- **The phone network may not be the country you stand in.** On the escarpment a phone can pick up a
  Lesotho network, a South African one, or none. The sheet does not promise that a number connects.
  It says to try the country's number for where you are, then the other, and that 112 depends on the
  network. Say only what an official page supports.
- **Crossing the border on foot** (entry rules, the Sani Pass border post) is stated only in a
  government's or Ezemvelo's own words, with the date, or not at all.
- Coordinates on the sheet are the same in both countries; the position readout needs no change.

## Region pairs and premium

The owner decided that the two Drakensberg regions count as one for the free offline region. The
premium design (launch step 4) must treat a pair this way:

- The free allowance counts **groups**, not regions: a region with no `group` is its own group.
- Downloading either half offers the other, with both sizes and the total, under the group's name
  ("Drakensberg, north and south"). Each half can still be downloaded, updated and deleted alone.
- Choosing the Drakensberg as the free region makes both halves free. A hiker who has the north
  free and adds the south pays nothing more.
- The download list shows a pair together under one heading, and storage shows each half's bytes.
- On the website (online only) the pair needs nothing: the map moves between halves as it moves
  between any regions.
- A later pair follows the same rule. None other is proposed.

## Estimated archive sizes

Method: bytes per km² of each archive in the five live regions (`tile-regions.json`), applied to each
new box by its terrain. Rugged land runs at about 2.5-2.9 KB/km² for contours, 3.0-3.3 for hillshade
and 1.6-1.8 for terrain (Hex, Cederberg, Winelands); low or coastal land at about 1.2, 2.1 and 1.1
(Overberg). Trails run from 0.4 KB/km² (Cederberg) to 3.0 (Cape Town's suburbs). The Drakensberg is
taken above the Hex for contours: twice the relief at the same 20 m interval. Nothing was built to
measure these.

| Region | km² | trails | contours | hillshade | terrain | Total |
|---|---|---|---|---|---|---|
| Garden Route | 6,200 | 6-11 | 9-14 | 13-18 | 7-10 | **~35-50 MB** |
| Little Karoo | 7,700 | 3-7 | 20-22 | 24-25 | 13 | **~60-67 MB** |
| Magaliesberg | 3,500 | 5-10 | 2-4 | 5-7 | 3-4 | **~15-25 MB** |
| Northern Drakensberg | 5,800 | 4-8 | 20-29 | 18-19 | 10 | **~55-65 MB** |
| Southern Drakensberg | 6,600 | 4-8 | 23-33 | 21 | 11 | **~60-75 MB** |
| (Drakensberg as one box) | 15,700 | 10-20 | 55-80 | ~50, over the gate | 27 | ~140-175 MB |
| Mpumalanga Escarpment | 4,750 | 4-7 | 12-17 | 15 | 8 | **~40-47 MB** |
| Amathole | 2,400 | 2-4 | 6 | 7-8 | 4 | **~20-22 MB** |
| West Coast | 5,000 | 4-6 | 2-3 | 7-8 | 4-5 | **~17-22 MB** |
| Groot Winterhoek | 1,900 | <1 | 5 | 6 | 3 | **~15 MB** |

For comparison, today: Cape Town 8 MB, Overberg 24, Cederberg 28, Winelands 37, Hex River 53. The
nine new archives together come to about 320-390 MB on R2, which costs little. A phone holds only
what its hiker downloads. The Drakensberg pair downloaded whole is about 115-140 MB.

The levers if a Berg or Little Karoo archive comes out above about 70 MB: a 40 m contour interval at
zooms 10-12 (`build-contours.sh` is fixed at 20 m today, so this is a small change), or a lower top
zoom for hillshade.

## Build order

Step 0, before any of it: count what OSM has in each box from the existing extract (paths, hiking
relations, peaks, huts, protected areas), as the Hex design did. It is quick, and it may move a
bbox or the order.

1. **Garden Route**, with **Little Karoo** straight after. They share an edge and an MM area, so the
   unlocated-route trap is settled once for both. The Garden Route proves pipeline changes 1, 3, 4
   and 5 on a region with familiar managing bodies and no border.
2. **Magaliesberg.** The smallest of the inland regions, and the biggest audience. It tests areas
   from park outlines on mostly private land and permits.
3. **Northern Drakensberg**, then **Southern Drakensberg**, released together as the pair. They need
   the Lesotho extract, the region group, the two-country rescue sheet and the most care with
   safety text. They come once the pipeline is proven, as they are probably the most wanted.
4. **Mpumalanga Escarpment.**
5. **Amathole.**
6. **West Coast** and **Groot Winterhoek.** Small, near the existing Cape regions, and the least new
   work. They can be slotted in earlier if a quick win is wanted.

Each region ships as its own release: archives on its GitHub release and R2, then the code that lists
it. Each upload and push needs the owner's yes.

## More provinces (proposed)

Added 2026-12-22; the owner answered its questions the same day (see "Decided by the owner
(2026-12-22)" below). It extends the nine regions to the provinces that have
none: Free State, Limpopo, Northern Cape, North West beyond the Magaliesberg, KwaZulu-Natal beyond
the Berg, and the Eastern Cape beyond Amathole. Nothing here changes the nine or their order; these
come after them. Research is in
`KaapSpoor-reviews\places-research\research\empty-provinces.json`: 13 place cards from pages read in
full, 21 named candidates still to research, and the OSM counts below.

### How it was measured

OSM counts come from the South Africa extract already on disk (`backdrop-za.osm.pbf`, Geofabrik,
timestamp 2026-12-16), with osmium in WSL: kilometres of `highway=path` and `footway` inside each
box, named hiking relations, peaks and huts. For scale, three of the designed boxes measured the same
way:

| Box | km² | path km | footway km | Hiking relations |
|---|---|---|---|---|
| Cape Town (live) | 1,400 | 1,019 | 1,556 | many |
| Northern Drakensberg | 5,800 | 1,030 | 135 | |
| Magaliesberg | 3,500 | 374 | 110 | |
| Mpumalanga Escarpment | 4,750 | 45 | 103 | |
| Amathole | 2,360 | 130 | 6 | |

So the Mpumalanga box, already in the nine, has only about 150 km of foot paths. A new box with a
similar count is not weaker than one the owner has already accepted.

sanparks.org refused every fetch (403) and kznwildlife.com was down. Their pages were read as
Wayback Machine snapshots, each cited with its date. The older snapshots (the Richtersveld from
2022, Camdeboo from 2024) are re-read before anything from them goes into `data/`. Golden Gate,
Mountain Zebra and Augrabies no longer rest on snapshots: the owner supplied SANParks' Golden Gate
and Mountain Zebra hikes pages (last modified 2025-06-20 and 2025-04-01) and the Augrabies Dassie
(2006) and Klipspringer (revised 2012) brochures, all checked 2026-12-22.

### Proposed regions

Sizes use the method under "Estimated archive sizes" (rugged, low or coastal rates per km²). Durban
and Gqeberha use Cape Town's trails rate, because their OSM paths are dense and urban.

| id | Province | bbox (W, S, E, N) | km² | OSM path + footway | Covers | Size |
|---|---|---|---|---|---|---|
| `golden-gate` | Free State | 28.20, -28.70, 28.78, -28.35 | ~2,200 | 162 km; Wodehouse relation | Golden Gate Highlands NP (SANParks: Ribbok two-day trail, 28 km, with an overnight hut; Wodehouse Peak; Brandwag; Cathedral Cave, guided), Clarens and its conservancy trails | **~17-20 MB** |
| `durban` | KwaZulu-Natal | 30.65, -29.95, 31.10, -29.65 | ~1,450 | 965 km, mostly urban | Krantzkloof (no bicycles; trail status on its online map), Shongweni, Giba Gorge, Palmiet, Kenneth Stainbank, Pigeon Valley, the beachfront | **~11-16 MB** |
| `nelson-mandela-bay` | Eastern Cape | 25.20, -34.10, 25.75, -33.75 | ~1,950 (part sea) | 869 km; Sacramento Trail | Van Stadens, Maitland, Sardinia Bay and the Sacramento Trail, Baakens Valley, Cape Recife | **~12-16 MB** |
| `magoebaskloof` | Limpopo | 29.75, -24.20, 30.25, -23.65 | ~3,100 | 143 km; Magoebaskloof Hiking Trail routes 1-4 | Magoebaskloof Hiking Trail (Dokolewa, Grootbosch), Haenertsburg, Debengeni, Woodbush, the Wolkberg Wilderness (LEDET permit) | **~24-28 MB** |
| `baviaanskloof` | Eastern Cape | 23.80, -33.75, 24.90, -33.45 | ~3,400 | 42 km | ECPTA's Baviaanskloof: Bergplaas to Petes Pools, Poortjies Waterfall, Komdomo River, Maqpeek; the Leopard and Canyon trails (slackpacking) | **~25-29 MB** |
| `kzn-midlands` | KwaZulu-Natal | 29.95, -29.60, 30.45, -29.20 | ~2,150 | 141 km | Karkloof, Howick Falls, Umgeni Valley, Midmar | **~12-16 MB** |
| `kzn-south-coast` | KwaZulu-Natal | 30.05, -31.10, 30.45, -30.60 | ~2,100 | 77 km | Oribi Gorge (Ezemvelo: self-guided gorge and cliff-edge trails, no pets, no swimming for bilharzia), Umtamvuna | **~12-17 MB** |
| `wild-coast-central` | Eastern Cape | 28.70, -32.30, 29.45, -31.75 | ~4,300 (about 40% sea) | ~45-75 km (measured on nearby test boxes); Port St Johns to Coffee Bay relation | Coffee Bay and Hole in the Wall, Mdumbi, Hluleka, Dwesa-Cwebe | **~13-20 MB** |
| `wild-coast-pondoland` | Eastern Cape | 29.30, -31.75, 30.10, -31.05 | ~5,900 (about 40% sea) | ~105-135 km (nearby test boxes); same relation | Port St Johns, Silaka, Mbotyi, Waterfall Bluff, Msikaba, Mkhambathi (ECPTA) | **~18-26 MB** |
| `soutpansberg` | Limpopo | 29.40, -23.15, 30.50, -22.85 | ~3,700 | 71 km; two short relations | Hanglip Forest and the Hanglip (Soutpansberg) trail, Entabeni, Makhado | **~28-32 MB** |

Notes on the boxes:

- **`golden-gate`** shares the 28.78 E edge with `drakensberg-north`, so Witsieshoek and the
  Sentinel stay in the Berg. A wider test box (to 29.00 E) roughly doubled the paths, but all of the
  gain was Witsieshoek and QwaQwa, already in the Berg. It is not a group with the Drakensberg: it
  is its own trip, with no shared escarpment.
- **The Wild Coast** has the Drakensberg's shape: about 280 km of coast on a diagonal. One box would
  be mostly sea and empty corners. The two boxes share 31.75 S, so the Port St Johns to Coffee Bay
  relation crosses between them. They count as one
  for the free-region limit.
  OSM is thin, and the safety text (river crossings, tides, community land) is written only in an
  official body's words or left out.
- **`durban`** and **`nelson-mandela-bay`** were not in the brief's examples. They are each
  province's biggest audience, small to download, and densely mapped. Step 0 must measure how much of
  that mapping is in the reserves rather than on streets.
- **`magoebaskloof`** includes the Wolkberg. Its 4 huts and 4 relations are the best OSM coverage
  in Limpopo.
- **Tsitsikamma east** needs no new box: the Garden Route box already reaches 24.00 E, and east of it
  OSM has 15 km of path.

### Weak candidates: place cards, not regions

These go on the country map as place cards (the places design), with no region download. Most are
big-game parks where SANParks or the park allows walking only on set trails or with a guide; the rest
have almost nothing in OSM.

| Place | Province | Why not a region |
|---|---|---|
| Pilanesberg | North West | Big five. Walks are run by lodges and operators; NWPTB's own rules not yet read. 37 km of path, mostly around Sun City |
| Mapungubwe | Limpopo | Guided morning walks only (up to 8 people, ages 12-65) and the Tree Top Walk |
| Marakele, the Waterberg | Limpopo | No paths in OSM at Marakele; the Waterberg is 11,000 km² with 37 km of path, mostly private game farms |
| Hluhluwe-iMfolozi | KwaZulu-Natal | Guided wilderness trails in big-five country |
| iSimangaliso (St Lucia, Cape Vidal) | KwaZulu-Natal | Hippo and crocodile country; the Authority describes ranger-guided walks; 17 km of path |
| Mtunzini (Umlalazi, Siyaya) | KwaZulu-Natal | 24 km of path; small; a place card is enough |
| Addo (main, Zuurberg, Woody Cape) | Eastern Cape | Big five. SANParks lists set trails only: Zuurberg (Cycad 2 km, Doringnek 8 km), Woody Cape (Alexandria Trail 36 km over 2 or 3 nights, Tree Dassie, Cannon). Woody Cape is 80 km from Gqeberha, too far for its box. The Alexandria Trail waits for a region |
| Mountain Zebra | Eastern Cape | Big game. SANParks names two short trails (Imbila 1 km, Black Eagle 2.5 km); guided morning walks and the Salpeterkop hike. No closure notice on the page |
| Camdeboo | Eastern Cape | Self-guided day walks (Crag Lizard, Eerstefontein 5/11/14 km), but 781 km² and 100 km from anything else. Could be a small region later |
| Augrabies | Northern Cape | Place card for now. Two self-guided trails (Dassie about 5 km; Klipspringer 3 days, 35.8 km, 1 April to 14 October, booked). Enough for a small region once current status is confirmed; see below |
| \|Ai-\|Ais/Richtersveld | Northern Cape | No paths in OSM. The Vensterval Trail runs only 1 April to 30 September, and in 2022 SANParks said it was not open, except to groups with a qualified guide |
| Namaqua NP, Goegap | Northern Cape | 70 km of path across 7,250 km²; short flower-season walks (Skilpad 5 km, Korhaan 3 km, Heaviside 6 km) |
| Witsand | Northern Cape | 4 km of path |
| Platberg, Mount Everest GR (Harrismith) | Free State | 1 km of path in OSM; private and municipal |

So the **Northern Cape and the North West get no region for now**, only place cards. The North
West's walking is the Magaliesberg and Kgaswane, already in the nine.

**Augrabies, revisited with the brochures.** It now has enough to be a small region (about 5 MB)
rather than only a place card: two unguided trails, one of them a three-day hike with two huts, both
in OSM, and no guide needed. It stays a place card until SANParks' own current word on the trails is
read, because a third party relayed a closure "until further notice" on 8 May 2026 and the brochures
(2006, 2012) predate it. If the trails are open, it can follow the ten.

Not in the brief but worth a later look: the **Eastern Cape Highlands** (Rhodes, Ben Macdhui,
Naude's Nek; 131 km of path, the Skyrun relation).

### Build order (after the nine)

1. **`golden-gate`.** Next to the Drakensberg, one managing body, good OSM coverage, and a
   SANParks trail list already read.
2. **`durban`** and **`nelson-mandela-bay`.** Small, densely mapped, the biggest audiences. They need
   urban safety text and municipal managing bodies.
3. **`magoebaskloof`.** Limpopo's best-mapped hiking; its multi-day trail is already four OSM
   relations.
4. **`baviaanskloof`.** One managing body (ECPTA), its trails named on ECPTA's page.
5. **`kzn-midlands`** and **`kzn-south-coast`.**
6. **`wild-coast-central`** and **`wild-coast-pondoland`**, together. The most safety work and the
   thinnest OSM.
7. **`soutpansberg`.**

The ten come to about 170-220 MB on R2.

### Decided by the owner (2026-12-22)

1. **Durban and Nelson Mandela Bay are added.**
2. **Big-game parks are place cards only**, with no region download.
3. **The Northern Cape and the North West get no region for now.** Augrabies was revisited with the
   Dassie and Klipspringer brochures (judgment above).
4. **The two Wild Coast boxes count as one region** for the free-region limit.
5. **The Wolkberg stays inside `magoebaskloof`.**

The owner has since supplied SANParks' Golden Gate Hiking Trail Guide (uploaded January 2024): the
Ribbok is two days and one night at Ribbok Hut, booked ahead, at most 18 people. Still wanted in
`multi day hikes/`: SANParks' current notice on the Augrabies trails.

## Approaches considered

- **A. One box per named area, the Drakensberg as one.** Simplest list. Rejected: a 140-175 MB
  download, a hillshade over its gate, and two-thirds of the box is empty corners.
- **B. Chosen: hiking-shaped boxes, the Drakensberg split in two but sold as one, OSM-first
  content.** Map, routes, places and multi-day hikes at launch; the deeper guides grow afterwards.
  Areas come from park outlines rather than a guide.
- **C. A national grid of equal cells now, with the guides layered on top.** It covers the whole
  country in one pass, which launch goal 1 also wants. Rejected for this step: grid lines cut
  mountain ranges in half, and the grid is its own design. The boxes here are chosen so a later
  map-only grid can sit around them, since regions may overlap.
- **D. Wait for a Mountain Meanders-style guide before adding a region.** Rejected: there is no such
  guide for these areas, and OSM plus the managing bodies already give a useful region.

## Risks

- **Download size on phones.** The Drakensberg halves and the Little Karoo are the largest the app
  has offered. Sizes are shown before download, and mobile data asks first.
- **OSM quality varies.** It is likely good in the Berg's popular sections and on the Garden Route,
  and thinner in the Amathole forests, on private Magaliesberg land and in Lesotho. Step 0 measures
  it. A thin region still ships its map, but makes no claim of trails it does not have.
- **Drakensberg safety.** Afternoon lightning in summer, snow and cold in winter, sudden mist, a
  3,000 m escarpment with few ways down, chain ladders, and a border along the top. Safety text
  comes only in Ezemvelo's (or the relevant government's) own words, with dates. This includes the
  mountain register and anything about crossing into Lesotho. No inferred line on an escarpment pass
  is drawn as if mapped.
- **Closures known only second-hand.** Three Garden Route trails have closure or opening news from
  third parties only. They wait for SANParks' own notice rather than going up on a third party's
  word.
- **Access and permits on private land** (the Magaliesberg kloofs, Mnweni, plantations, the Donkey
  Trail). A place open only by permit says so; a place with no public access is left out, as the
  places design already rules.
- **Fees and closures change.** Each card shows its `checked` date.
- **Sites that refuse fetches** (sanparks.org already does). The owner supplies those pages in
  `multi day hikes/`, or the point waits.

## Non-goals

- Guides as deep as Cape Town's at launch; graded scrambles; the Grand Traverse.
- Lesotho beyond the escarpment strip; Kruger and game reserves; climbing.
- Anysberg, Mt Zebra, Kaapsehoop, Gauteng beyond the Magaliesberg.
- The map-only coverage of the rest of the country (a sibling design).
- Satellite packs for the new regions; iOS.

## Anti-goals

- An approximate line on the escarpment that looks like a mapped path.
- A fee, rule, closure or rescue number without a source, or one that contradicts the managing body.
- An emergency sheet that shows one country's numbers to a hiker standing in the other.
- One download of 150 MB, or a Berg hiker charged twice for one range.
- A route listed in two regions, or pulled into the wrong one by the unlocated-area rule.
- Darklife, AllTrails text, or a stranger's GPX copied as a line.

## Open

None for the owner at this stage. The plan settles step 0's counts and the exact `focus` boxes,
declinations and forecast heights.
