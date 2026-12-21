# New regions: the Drakensberg, the Garden Route, the Magaliesberg, the Mpumalanga escarpment (and Amathole)

Draft, 2026-12-21. **For the owner to approve; nothing here is built.** Launch plan step 3, "country
coverage, as build-pipeline work" (`2026-12-21-launch-design.md`). Shaped after the Hex River design
(`2026-12-06-hex-river-navigation-design.md`), the closest earlier region: it too had no Mountain
Meanders guide.

Owner additions while this was drafted: Hogsback and the Amathole mountains are in scope, and the
Mountain Meanders routes that already sit outside the five regions must each find a home.

## Intent

The app leads on written depth in five Western Cape regions and is behind on coverage. The launch
plan proposes written guides in the most-hiked areas beyond the Cape: the Drakensberg, the Garden
Route with Tsitsikamma, the Magaliesberg and the Mpumalanga escarpment. A hiker in Johannesburg or
Durban should open the app and find their mountains drawn as well as Table Mountain is: the map,
every OpenStreetMap trail, the places and their rules, the landmarks, and the multi-day hikes. Then
the guides deepen over time.

Each new region is mostly data. The build pipeline already turns a bbox into four archives. The
work is in the parts that quietly assume a Mountain Meanders guide, Western Cape rescue numbers, and
a South Africa-only OSM extract.

## Goals

1. Each region downloadable like the five today: trails, contours, hillshade and terrain on R2, with
   the new `parks` layer and place cards from the places design.
2. Every named OSM hiking relation in the region as a route, grouped into areas a hiker recognises
   (Royal Natal, Cathedral Peak, Tsitsikamma), not one flat list of a hundred routes.
3. The multi-day hikes the managing bodies publish, under the existing multi-day model and line
   ladder.
4. Safety that is right for each region: its own rescue numbers, a forecast height that fits its
   mountains, its own declination.
5. Every Mountain Meanders route outside today's regions either joins a region or is listed as
   waiting for one.

## Proposed regions

Sizes are estimates (see "Estimated archive sizes"). Every bbox is a proposal for the owner to move.

### Drakensberg: two regions, north and south

The uKhahlamba-Drakensberg escarpment runs about 200 km from north-west to south-east. One
rectangle around it (28.78-29.85 E, 28.58-29.95 S, about 15,700 km²) is mostly empty corners and
comes to an estimated **140-175 MB**, with a hillshade near 50 MB, well over the 30 MB gate in
`report-size.mjs`. Two boxes that step down the diagonal cover the same hiking at half the size each,
and match how hikers already talk about the Berg ("Northern Berg", "Southern Berg").

| id | label | bbox (W, S, E, N) | km² | Covers |
|---|---|---|---|---|
| `drakensberg-north` | Northern Drakensberg | 28.78, -29.22, 29.62, -28.58 | ~5,800 | Royal Natal and the Amphitheatre, the Sentinel car park side (Witsieshoek), Mnweni, Cathedral Peak and Didima, Monk's Cowl and Champagne Castle, Injisuthi, Mafadi |
| `drakensberg-south` | Southern Drakensberg | 29.00, -29.95, 29.85, -29.22 | ~6,600 | Giant's Castle, Highmoor, Kamberg, Lotheni, Vergelegen, Cobham, Sani Pass, Garden Castle, Bushman's Nek, Sehlabathebe |

They meet at 29.22 S, between Injisuthi and Giant's Castle camp, so no route is in both (the rule
the Overberg and the Winelands follow). Both boxes take in roughly 10-15 km of the Lesotho plateau
behind the escarpment: the summits, the tops of the passes and the ground the Grand Traverse walks are
on that side of the border. Whether Lesotho is in at all is an owner question.

Managing bodies (each to be confirmed by the research, page by page): Ezemvelo KZN Wildlife for
the uKhahlamba-Drakensberg Park and its sections; community and private land at Mnweni and parts of
the foothills; the Free State side at Witsieshoek; Lesotho's parks authority for Sehlabathebe.

### Garden Route and Tsitsikamma

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `garden-route` | Garden Route | 22.35, -34.12, 24.00, -33.75 | ~6,200 (about a fifth of it sea) | George and the Outeniqua peaks, Wilderness, Goukamma, the Knysna forests (Diepwalle, Harkerville), Robberg, Nature's Valley, Tsitsikamma and the whole Otter Trail, the Outeniqua and Tsitsikamma trails |

The coast and the first mountain range, George to Storms River. It ends at 33.75 S, where a later
Little Karoo region would begin.

Managing bodies (to confirm): SANParks Garden Route National Park (Tsitsikamma, Knysna and
Wilderness sections); CapeNature (Robberg, Goukamma, Outeniqua); the forestry company for the
plantations; municipalities for town walks.

### Magaliesberg

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `magaliesberg` | Magaliesberg | 27.15, -25.95, 28.00, -25.60 | ~3,300 | Rustenburg and Kgaswane, Mountain Sanctuary, the Mountain Club's permit kloofs, Hartbeespoort, Hennops, the northern edge of the Cradle of Humankind |

Gauteng's and the North West's home range, an hour from three million hikers. Low relief, so the
smallest of the set. Gauteng walks away from the range (Suikerbosrand, Klipriviersberg, Walter
Sisulu) are not in this box: later, or a question.

Managing bodies (to confirm): North West Parks (Kgaswane Mountain Reserve); the Mountain Club of
South Africa's permit system for the kloofs on private land; private reserves (Mountain Sanctuary,
Hennops); the Magaliesberg Biosphere, which coordinates rather than manages; the Cradle's
management authority.

### Mpumalanga escarpment

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `mpumalanga-escarpment` | Mpumalanga Escarpment | 30.55, -25.25, 31.05, -24.40 | ~4,750 | Sabie, Graskop, God's Window, Pilgrim's Rest, Mac Mac, Bourke's Luck, the Blyde River Canyon to the Three Rondavels and Swadini |

Kaapsehoop, 40 km further south, would stretch the box by about 40%: left out unless the owner wants
it (a question).

Managing bodies (to confirm): Mpumalanga Tourism and Parks Agency (Blyde River Canyon Nature
Reserve); the forestry company for the plantations; Pilgrim's Rest as a heritage town; whoever runs
the Prospector's Hiking Trail now.

### Amathole (Hogsback)

| id | label | bbox | km² | Covers |
|---|---|---|---|---|
| `amathole` | Amathole | 26.75, -32.80, 27.40, -32.45 | ~2,400 | Hogsback and its forest walks, the Amathole Trail from Maden Dam to Zingcuka, the Amathole forests |

Its own region rather than part of an "Eastern Cape" one: the next hiking in the province (Mountain
Zebra, the Baviaans, the Wild Coast) is 150 km or more away, and a box spanning them would be mostly
farmland. Managing bodies (to confirm): the Amathole Trail's operator, the forestry authority, the
Eastern Cape Parks and Tourism Agency, Hogsback's own trail stewards.

## The Mountain Meanders routes outside today's regions

Thirteen routes in `data/routes.json` sit in no region, so no region lists them today. Most have no
coordinates yet.

| MM area | Route | Joins | Note |
|---|---|---|---|
| `garden-route--little-karoo` | Otter Trail | `garden-route` | Multi-day; needs locating |
| | Robberg Trail | `garden-route` | Needs locating |
| | Donkey Trail | Little Karoo (later) | Multi-day, private (Living Waters, per MM); needs locating |
| | Swartberg | Little Karoo (later) | A pointer to CapeNature's page; needs locating |
| `cape-karoo` | Gamkaberg | Little Karoo (later) | Needs locating |
| | Elandsberg Stanley's Light Trail | Little Karoo (later) | Ladismith; needs locating |
| | Anysberg | none yet | 20.7 E, 100 km west of the Swartberg: later, its own small region or not at all |
| `west-coast` | Koeberg, Koeberg Dikkop trail | West Coast (later) | Located, 23 km north of Cape Town's box |
| | Postberg Flower trail | West Coast (later) | Located |
| | Saldanha Nature Reserve | West Coast (later) | Needs locating |
| | Groot Winterhoek | Groot Winterhoek (later) | Located just north of the Hex River box (19.11 E, 33.10 S) |
| `other-areas` | Mt Zebra Park | none yet | Cradock, Eastern Cape: later, its own small region |

**Garden Route and Little Karoo stay apart.** Together they make one box of about 15,000 km² with
the Outeniqua passes and a hundred kilometres of farmland between the coast and the Swartberg. They
are different trips. The two boxes share the 33.75 S edge.

Later regions these routes point to (not built in this step; proposed so the bboxes fit together):

| id | bbox | km² | Est. size |
|---|---|---|---|
| `little-karoo` (Swartberg, Die Hel, Meiringspoort, Calitzdorp, Ladismith, Gamkaberg) | 21.20, -33.75, 22.70, -33.25 | ~7,700 | ~60-67 MB |
| `west-coast` (West Coast NP, Postberg, Saldanha, Koeberg) | 17.85, -33.70, 18.50, -32.95 | ~5,000 | ~17-22 MB |
| `groot-winterhoek` | about 18.95, -33.25, 19.40, -32.85 | ~1,900 | ~15 MB |

Groot Winterhoek gets its own box rather than stretching the Hex River's: the Hex is already the
largest archive (53 MB), and its approximate network lines are drawn on its DEM grid.

**A trap to avoid.** `entriesInRegion` files an *unlocated* route with its MM area whenever any
*located* route of that area is in the region. Once the Otter Trail is located inside
`garden-route`, the unlocated Donkey Trail and Swartberg (same MM area) would be listed in the Garden
Route. Every route in `garden-route--little-karoo` must be located (or explicitly overridden as
outside) before the Garden Route ships. The geocode tool's overrides and provenance gate apply as
usual.

## What each region gets at launch, and what is later

**At launch, every region:**
- The map, built with the places profile: trails, the `parks` layer and its outlines, every named
  path, bike-trail states, landmarks (`pois`), contours, hillshade, terrain. Names for the search
  (`npm run names`).
- Every named OSM `route=hiking|foot|walking` relation as a route (`build-osm-routes.sh`,
  `build_network.py`), with climb, profile and SAC difficulty as the Cape regions have.
- Areas from the parks' own outlines (see the pipeline section), so routes group by place.
- Place cards for the most-walked places, researched as in the places design (managing body first,
  only pages read in full, `checked` date).
- Landmark write-ups only where a cited page says something (huts, caves, passes, history). An
  empty landmark file is acceptable; invented prose is not.
- Rescue numbers, forecast height and declination for the region.
- Purpose overviews for Multi-day and Explore once there is content; none for Scrambles.

**Multi-day hikes at launch**, each only if the managing body's page can be read (or the owner
supplies it in `multi day hikes/`), under `data/multi-day-<region>.json` and the line ladder (repo
network, then targeted OSM ways, then a published GPX from the managing body or a club, then cautious
DEM inference drawn dashed; a stranger's GPX only corroborates):

| Region | Candidates |
|---|---|
| `garden-route` | Otter Trail (also in MM), Tsitsikamma Trail, Outeniqua Trail, Harkerville Coast Trail |
| `drakensberg-south` | Giant's Cup Trail |
| `mpumalanga-escarpment` | Prospector's Hiking Trail, Blyde River Canyon Hiking Trail, Fanie Botha (status to check first) |
| `amathole` | Amathole Trail |
| `magaliesberg` | Rustenburg's overnight trail in Kgaswane, if it still runs |
| `little-karoo` (later) | Donkey Trail (also in MM), Swartberg Hiking Trail |

A closed or suspended trail goes in only with the managing body's notice in its own words, dated, as
the Central Cederberg Circuit does.

**The Drakensberg Grand Traverse: recommended out at launch.** It is unofficial, mostly on the
Lesotho side, has no managing body to quote, and its line would fall to the bottom of the ladder:
dashed DEM inference along an escarpment where the wrong gully in mist is the danger. It can come
later from the owner's own track or a club's published one, once Lesotho is in.

**Later:** trail notes per OSM route (the Cape Town `trail-notes` pattern), graded scrambles (no
grades are invented; MM's grades do not exist here), satellite packs, the later regions above, the
rest of the country as map-only regions (a separate design), Gauteng beyond the Magaliesberg.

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
2. **The OSM extract is South Africa only.** `build-trails.sh`, `build-osm-routes.sh` and
   `build-pois.sh` read `south-africa-latest.osm.pbf`. The Drakensberg boxes need Lesotho.
   *Change:* a per-region `extract` in `regions.json` (`za` by default, `za+ls` for the Berg), using
   the same-day merged extract `build-backdrop.sh` already makes (Planetiler refuses extracts of
   different dates). The DEM already covers Lesotho.
3. **`regions.json` says a bbox is the extent of the MM areas' routes plus 6 km.** True for four of
   the five. *Change:* the comment says a bbox is chosen for its hiking and its size; `areas` stays
   empty for regions with no guide (the Hex precedent), and `garden-route` lists
   `cape-country/garden-route--little-karoo` only after the locating above.
4. **Rescue numbers are the Western Cape's for every region** (`RESCUE` in `emergency.ts`).
   *Change:* rescue numbers per region, each from the provincial or managing body's own page,
   with its checked date. This is safety: the region does not ship without it.
5. **The forecast is for 1,700 m everywhere** (`HEIGHT_M` in `forecast.ts`, and the text in
   `MapToolbar.svelte`). The Drakensberg's summits are near 3,400 m and the Magaliesberg's crest is
   lower than 1,700 m. *Change:* a `forecastHeight` per region (also fixes the open Overberg note).
6. **Declination is per region already**, but each value must be looked up (WMM-2025) rather than
   copied as -25 from the Cape: it changes across the country.
7. **The usual region chores:** `REGIONS` in `region.ts` and its test pin, `REGIONS` in
   `.github/workflows/deploy.yml`, a release number per region in
   `.github/actions/map-files/action.yml`, `tiles:list` and `tiles:publish`, a `focus` box per
   region.
8. **Purposes with nothing to show.** Scrambles has no graded routes in these regions. Its card must
   not offer an empty list (the builder checks what it does today).

Not affected: `tools/pathnames/extract.mjs` serves Cape Town only; the multi-day, landmarks,
overviews, exits and map-names readers already treat a missing file as empty.

## Estimated archive sizes

Method: bytes per km² of each archive in the five live regions (`tile-regions.json`), applied to each
new box by its terrain. Rugged land runs at about 2.5-2.9 KB/km² for contours, 3.0-3.3 for hillshade
and 1.6-1.8 for terrain (Hex, Cederberg, Winelands); low or coastal land at about 1.2, 2.1 and 1.1
(Overberg). Trails run from 0.4 KB/km² (Cederberg) to 3.0 (Cape Town's suburbs). The Drakensberg is
taken above the Hex for contours: twice the relief at the same 20 m interval. Nothing was built to
measure these.

| Region | km² | trails | contours | hillshade | terrain | Total |
|---|---|---|---|---|---|---|
| Northern Drakensberg | 5,800 | 4-8 | 20-29 | 18-19 | 10 | **~55-65 MB** |
| Southern Drakensberg | 6,600 | 4-8 | 23-33 | 21 | 11 | **~60-75 MB** |
| (Drakensberg as one box) | 15,700 | 10-20 | 55-80 | ~50, over the gate | 27 | ~140-175 MB |
| Garden Route | 6,200 | 6-11 | 9-14 | 13-18 | 7-10 | **~35-50 MB** |
| Magaliesberg | 3,300 | 5-10 | 2-4 | 5-7 | 3-4 | **~15-25 MB** |
| Mpumalanga Escarpment | 4,750 | 4-7 | 12-17 | 15 | 8 | **~40-47 MB** |
| Amathole | 2,400 | 2-4 | 6 | 7-8 | 4 | **~20-22 MB** |

For comparison, today: Cape Town 8 MB, Overberg 24, Cederberg 28, Winelands 37, Hex River 53. All
six new archives together are about 225-285 MB on R2, which costs little. The phone only holds the
regions a hiker downloads.

The levers if a Berg archive comes out above about 70 MB: a 40 m contour interval at zooms 10-12
(`build-contours.sh` is fixed at 20 m today, so this is a small change), or a lower top zoom for
hillshade.

## Build order (recommended)

Step 0, before any of it: count what OSM has in each box from the existing extract (paths, hiking
relations, peaks, huts, protected areas), as the Hex design did. It is quick, and it may move a
bbox or the order.

1. **Garden Route.** No Lesotho, familiar managing bodies, and it has MM routes to locate. It proves
   the pipeline changes 1, 3, 4 and 5 on a mixed region, and brings the best-known multi-day (Otter).
2. **Magaliesberg.** The smallest, and the biggest audience. It tests areas from park outlines on
   mostly private land and permits.
3. **Northern Drakensberg**, then **Southern Drakensberg.** Last of the big four because they need the
   Lesotho extract, the size check and the most care with safety text. They come straight after
   the pipeline is proven, as they are probably the most-wanted.
4. **Mpumalanga Escarpment.**
5. **Amathole.**
6. Later, when chosen: Little Karoo, West Coast, Groot Winterhoek.

Each region ships as its own release: archives on its GitHub release and R2, then the code that lists
it. Each upload and push needs the owner's yes.

## Approaches considered

- **A. One box per named area, the Drakensberg as one.** Simplest list. Rejected: a 140-175 MB
  download, a hillshade over its gate, and two-thirds of the box is empty corners.
- **B. Recommended: hiking-shaped boxes, the Drakensberg split in two, OSM-first content.** Map,
  routes, places and multi-day hikes at launch; the deeper guides grow afterwards. Areas come from
  park outlines rather than a guide.
- **C. A national grid of equal cells now, with the guides layered on top.** It covers the whole
  country in one pass, which launch goal 1 also wants. Rejected for this step: grid lines cut
  mountain ranges in half (the Berg would straddle cells), and the grid is its own design. The boxes
  here are chosen so a later map-only grid can sit around them, since regions may overlap.
- **D. Wait for a Mountain Meanders-style guide before adding a region.** Rejected: there is no such
  guide for these areas, and OSM plus the managing bodies already give a useful region.

## Risks

- **Download size on phones.** The two Berg regions are the largest the app has offered. Sizes are
  shown before download, and mobile data asks first. The free-region rule (one offline region free)
  turns a split Berg into a premium case: an owner question.
- **OSM quality varies.** It is likely good in the Berg's popular sections and on the Garden Route,
  and thinner in the Amathole forests and on private Magaliesberg land. Step 0 measures it. A thin
  region still ships its map, but makes no claim of trails it does not have.
- **Drakensberg safety.** Afternoon lightning in summer, snow and cold in winter, sudden mist, a
  3,000 m escarpment with few ways down, chain ladders, and a border along the top. Safety text
  comes only in Ezemvelo's (or the relevant government's) own words, with dates. This includes the
  mountain register and any rule about crossing into Lesotho. Rescue numbers are per region. No
  inferred line on an escarpment pass is drawn as if mapped.
- **Access and permits on private land** (the Magaliesberg kloofs, Mnweni, plantations). A place
  open only by permit says so; a place with no public access is left out, as the places design
  already rules.
- **Fees and closures change.** Each card shows its `checked` date, and closures appear in the
  managing body's own words.
- **Sites that refuse fetches** (sanparks.org already does). The owner supplies those pages in
  `multi day hikes/`, or the point waits.

## Non-goals

- Guides as deep as Cape Town's at launch; graded scrambles; the Grand Traverse as a drawn hike.
- Lesotho beyond the escarpment strip; Kruger and game reserves; climbing.
- The map-only coverage of the rest of the country (a sibling design).
- Satellite packs for the new regions; iOS.

## Anti-goals

- An approximate line on the escarpment that looks like a mapped path.
- A fee, rule, closure or rescue number without a source, or one that contradicts the managing body.
- One download of 150 MB.
- A route listed in two regions, or pulled into the wrong one by the unlocated-area rule.
- Darklife, AllTrails text, or a stranger's GPX copied as a line.

## Questions for the owner

1. The final list: the four plus Amathole now? Little Karoo, West Coast and Groot Winterhoek later?
   Anysberg and Mt Zebra wait?
2. The Drakensberg as two regions (north and south)? Do the two count as one free offline region?
3. Lesotho's side of the escarpment: in (a 10-15 km strip) or out?
4. The Grand Traverse: leave it out at launch?
5. Magaliesberg: is the box right, and does other Gauteng hiking (Suikerbosrand, etc.) come later?
6. Mpumalanga: add Kaapsehoop (a box about 40% bigger)?
7. Any tracks of your own, or club contacts, for these areas?
