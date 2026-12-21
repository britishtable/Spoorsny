# Places on the map

Agreed with the owner on 2026-12-21.

## Why

The owner walked Tokai Forest on 2026-12-21 and the app told them almost nothing about it. Planning
Skeleton Gorge for the next day showed the same gap at Kirstenbosch, and it will be true of Newlands
Forest and every similar place. For a hiking app, the places people walk *in* (forests, gardens,
reserves, parks) matter as much as the routes: where they are, what they are called, how to get in,
what the rules are, and what trails are inside. The owner wants this **on the map itself**, with a
panel overview as a useful extra.

Separately: Skeleton Gorge and Nursery Ravine are one route in the app because Mountain Meanders
writes both on one page (`table-mountain--newlands-east--skeleton-gorge`, titled "Nursery Ravine and
Skeleton Gorge"). They are two different ways up and should be two routes.

## What the map lacks today (measured in the OSM extract, 2026-12-21)

- **No place names or outlines at all.** `tools/tiles/profile/trails-profile.yml` takes no `leisure`,
  `boundary` or named `landuse` features. OSM has outlines for Kirstenbosch Botanical Gardens
  (`leisure=garden`), Tokai Forest (`landuse=forest`), Lower Tokai (`leisure=park`) and Table Mountain
  National Park (`boundary=national_park`). It has **no** outline for Newlands Forest or Cecilia Forest.
- **Trail names mostly not drawn.** `paths-named` only labels names the guides reference. OSM names
  33 ways in Kirstenbosch (Yellowwood, Stinkwood, Silvertree, Boekenhout, Braille Trail, Canopy
  Walkway), 15 in Tokai (Elephant's Eye Trail; MTB trails Vasbyt, Lizard, Faerie Garden, Level 4) and
  16 in Newlands Forest (Littlewort, Twisted Roots, Woodcutters, Rim Track).
- **Bike trails look like footpaths.** `paths` carries no `bicycle` or `mtb:scale`.
- **No rules on the map:** paid entry, gate times, dogs, bikes, permit-only (Orange Kloof).

## Approaches

- **A. A richer map for the whole country (chosen by the owner).** The tile build takes in named
  places and more path detail from OSM for every region; we add our own outlines only where OSM has
  none; tapping a place opens a card with researched text. Costs a rebuild and republish of every
  region's trails archive. Benefits every region, including places nobody listed.
- B. Hand-drawn places only, as a GeoJSON layer like the area washes. Quicker, no rebuild, but only
  the places on our list. Rejected: the owner wants the whole country's map richer.

## Design

### 1. A `parks` layer in the trails archives

New Planetiler layer `parks` (polygon, plus a label point per feature), from:

- `boundary=national_park`, `boundary=protected_area`, `leisure=nature_reserve`
- `leisure=garden` where it is a botanical garden or large (suburban gardens are noise)
- `leisure=park` above a size threshold (Lower Tokai yes; "Batts Road Park" no)
- named `landuse=forest`

Attributes: `name`, `kind` (national_park, reserve, garden, park, forest), area in hectares (for the
label zoom), `osm_id` (so our place text can join to it).

Drawn as a thin outline in the fynbos palette with a faint fill at most (it must not fight the
landcover or the area washes), and the name inside, larger and earlier for bigger places. Suburban
parks under the threshold never enter the tiles.

### 2. Our own outlines where OSM has none

`data/places.geojson`: polygons for places OSM lacks (first: Newlands Forest, Cecilia Forest), in the
same `kind` vocabulary, drawn by the same style through a GeoJSON source. Inferred by Claude from OSM
paths, forest landcover, the managing body's own maps and the area washes, then shown to the owner as
a render to correct, as `data/areas.geojson` was. Generated once and never silently overwritten.

### 3. Named trails and bike trails

- `paths-named` gains a second, quieter tier: **every** OSM path name, at a closer zoom than the
  guide-referenced tier, which keeps winning collisions.
- `paths` carries `bicycle` and `mtb:scale`; a path that is bike-designated or has an `mtb:scale` is
  drawn as a bike trail (its own colour or dash), so a walker sees they are on an MTB track.

### 4. Facilities inside places

The `pois` layer already has gate, trailhead (parking), toilets, food, info and picnic kinds, kept
only near parks or away from town. The new `parks` polygons join the "near a park" test, so a
botanical garden's gates, tea room and toilets count. Gate names are labelled (Kirstenbosch Gate 1,
Rycroft Gate) where OSM names them.

### 5. Place cards with researched text

`data/places-<region>.json`: one entry per place, joined to its outline by `osm_id` or by our own
`places.geojson` id. Fields:

- `name`, `kind`, `managedBy`
- `about`: what the place is, in two or three sentences
- `gettingIn`: entrances, parking, fees, opening hours, permits
- `rules`: dogs, bikes, fires, swimming, what is closed
- `facilities`
- `safety`: in the managing body's or police's own words where they exist
- `routes`: route ids that start in or pass through the place (computed where possible)
- `sources` (required, as for landmarks), `checked` date

Tapping a place outline opens its card in the panel (the `InfoCard` pattern). Places with no entry
still show their name and kind. Places are also found by the search and listed in Explore.

Each entry follows the write-up source rules (no Darklife; managing body first): the managing body's page first (SANParks, SANBI,
CapeNature, City of Cape Town, MTO for Tokai's plantation), only pages read in full, conflicts left
out, no Darklife, no AllTrails copy. Fees and hours change, so each card shows its `checked` date.

**Which places get cards first:** Cape Town's, where the owner walks (Kirstenbosch, Newlands Forest,
Tokai Forest and Arboretum, Lower Tokai, Cecilia Forest, Constantia Nek, Silvermine, Orange Kloof,
Deer Park, Rhodes Memorial, Signal Hill and Lion's Head, Cape Point, Boulders and others the
research turns up). Then the most-walked places in each other region (Jonkershoek, Helderberg,
Paarl Mountain, Harold Porter, Fernkloof, Kogelberg and so on). Research runs as parallel agents,
one per place or small group.

### 6. Skeleton Gorge and Nursery Ravine as two routes

Split the MM page into two route entries that both cite it: **Skeleton Gorge (Smuts Track)** and
**Nursery Ravine**, each with its own section text, line and grade. Grade "1 **" applies to both
per the page; the height gain and time are shared on the page and say so. Keep the old id working:
either the Skeleton id stays for Skeleton Gorge (so done-hikes and links survive) and Nursery gets a
new id, with any hike logged under the old id left on Skeleton. The split is a data override in the
importer, not a hand edit of `routes.json`, so a re-crawl keeps it. The area's popular list and the
Skeleton Waterfall landmark are checked to point at the right one.

## Order (owner, 2026-12-21)

**Cape Town first, all of it**, then the other regions:

1. Cape Town: the Skeleton/Nursery split, `data/places.geojson` outlines (Newlands, Cecilia), the
   Cape Town place cards, the `parks` layer, named-trail tier and bike states, the Cape Town trails
   archive rebuilt and republished. Ships as one Cape Town release, each publish and push with the
   owner's yes.
2. The other four regions: rebuild their archives (the profile change is shared) and add their place
   cards as the research lands. The style already copes with an archive that lacks `parks`.

## Constraints

- Every region's trails archive is rebuilt and republished (GitHub release, `tiles:list`,
  `tiles:publish`, per-region release numbers, see `tools/tiles/README.md`). Each publish and push
  needs the owner's yes.
- Phones with an already-downloaded region keep the old archive until they update it: the style must
  draw nothing, and not fail, when `parks` or the new path attributes are absent.
- Size: report each archive's growth (`report-size.mjs`); the parks layer should add little.
- The country backdrop is unchanged.

## Non-goals

- No live fetching of hours or fees.
- No new regions.
- No change to trail routing or the route lines beyond the Skeleton/Nursery split.

## Anti-goals

- Suburban parks cluttering the map.
- Rules or fees on a card without a source, or contradicting the managing body.
- Place outlines that drown the landcover, the area washes or the route lines.

## Calls made after the builder check (Claude's, for the owner to check)

- **Tapping a place:** only its name label or its outline opens the card. A tap inside a place on
  empty ground still closes the card, as today, so Table Mountain National Park does not swallow every
  tap on the Peninsula. Paths, routes and landmarks win over a place's outline. When places nest
  (Kirstenbosch inside the national park), the smallest one wins.
- **Bike trails, three states** using the `foot` tag `paths` already carries: footpath (as now),
  shared (walkers and bikes both allowed: footpath style with a bike mark), and bike-only
  (`foot=no` or bike-designated single track where walkers are asked to keep off: its own colour).
  A walker must never be scared off a path they may use.
- **Places with no public access:** areas tagged `access=private` or `access=no` and private
  reserves without public access are left out of the layer. Places that are open only with a permit
  (Orange Kloof) stay, and their card says so.
- **Nursery Ravine's new id** is seeded on the server too (`RouteIndexLoader`), so the split needs a
  server deploy as well as the app.

## Left to the builder

Size thresholds and label zooms (check at the overview, mid and close-in zooms, per
the map-style notes); exact colours within the palette; how a place tap competes with a route
or landmark tap (routes and landmarks win, as smaller targets); whether places appear in Explore as
their own group or alongside landmarks.
