# Route and place data

What the app shows, apart from the map tiles. It comes from three places, with three sets of terms
(full wording in [`LICENSE`](LICENSE)):

| Kind | Where it is from | Terms |
|---|---|---|
| **MM** | The [Mountain Meanders](https://sites.google.com/site/mountainmeanderswiki/Home) route wiki | CC BY-SA 2.5 ZA: credit Mountain Meanders, share alike |
| **OSM** | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors; heights from the Copernicus DEM GLO-30 | ODbL 1.0: credit OpenStreetMap contributors, share alike |
| **Own** | Written, or walked and recorded, for Spoorsny | No open licence chosen yet: all rights reserved |

The app and scraper code outside this folder is MIT.

## Contents

`<region>` is a region's id, such as `cape-town`.

| File | What it is | Kind |
|---|---|---|
| `routes.json` | The guide: route records plus area hierarchy nodes, as crawled | MM |
| `reference/` | The wiki's grading and change-record pages, as plain text | MM |
| `route-splits.json` | The one guide page divided into two routes, and each change of wording | MM, adapted |
| `coverage-report.md`, `routes-missing-grade.md`, `photo-inventory.json` | Reports on the crawl: field coverage, routes with no grade, photo sizes | MM |
| `route-locations.json`, `geocode-overrides.json`, `geocode-report.md` | Where each guide route is. `source` says how it was found: `crawl` and `area-approx` are from the wiki's own coordinates, `osm-match` and `curated` from OpenStreetMap | MM and OSM |
| `network-<region>.geojson` | Route lines. Each names its `source`; `basis` is `osm` for OpenStreetMap paths, `approximate` for a line worked out over the terrain, `track` for a recorded walk | OSM; the `track` and `approximate` lines and the notes are own |
| `network-cape-town-sources.md`, `network-hex-river-sources.md` | How those two networks were made | Own |
| `route-lines.geojson` | The guide routes' lines, drawn by hand in the app's editor, which follows OpenStreetMap's paths | OSM |
| `multi-day-<region>.geojson` | The multi-day hikes' lines, cut into days from the networks | OSM; `walked` parts are own |
| `multi-day/hex-traverse.gpx` | The Hex traverse as its author walked and recorded it | Own |
| `map-names-<region>.json`, `osm-path-names.json`, `path-names-report.md` | Names read out of the map tiles | OSM |
| `route-summaries-<region>.json` | Short summaries worked out by a script from the lines, map names and heights | OSM |
| `places.geojson` | Outlines of six places OpenStreetMap has no outline for, cut from its boundaries and paths (`places-notes.md` says how) | OSM |
| `areas.geojson` | The colour washes of the guide's areas, worked out from the routes' lines and corrected by hand | OSM |
| `places-<region>.json` | Place cards: parks, forests and gardens | Own text; names and positions OSM |
| `landmarks-<region>.json` | The described landmarks of a region, each with a permanent `id` | Own text; positions OSM unless the file says otherwise |
| `trail-notes-<region>.json` | Notes on OpenStreetMap trails | Own text; names OSM |
| `trailheads-cape-town.json`, `exits-hex-river.json` | Where to park and start; ways out and shelters | Own text; positions OSM |
| `multi-day-<region>.json` | The multi-day hikes' write-ups | Own text; positions mostly OSM |
| `overviews-<region>.json`, `areas.json`, `route-summaries.json` | Introductions to regions and areas, and hand-written route descriptions | Own |
| `route-direction.json`, `route-exposure.json`, `route-same-as.json`, `route-shapes.json`, `route-shares-path.json`, `route-titles.json` | Decisions about single routes: which way one is walked, how it is exposed, which are the same. Short quotes from the guide in them are MM | Own |
| `places-notes.md` | How the six outlines were drawn, and what in them is a guess | Own |
| `landmark-ids.lock.json` | Every landmark id ever issued, and those since retired | Own |

Own text is written from the pages each entry lists under `sources`, which stay their publishers'.

## Notes

- `photos` holds **references only** — deck ids and inline image URLs. Phase 0
  deliberately downloads no image bytes; `photo-inventory.json` has the measured totals.
- **Repo tier decided: WebP 640px q70 (~230 MB projected).** Originals total ~1.14 GB,
  over the 1 GB GitHub Pages limit that must also hold the PMTiles extract. 640px leaves
  the most headroom and photos are secondary for this app. The three WebP projections
  scale the spec's per-photo samples, so confirm against a real compression run before
  the photo pass commits.
- **`photos.inline_urls` go stale.** The `sitesv-images-rt` URLs are signed and expire
  within about an hour, after which they return `403` — the signature cannot be
  reconstructed. A later photo pass must re-crawl each page for fresh URLs rather than
  reading them from `routes.json`. Deck ids do not expire, so decks are safe to defer.
- `grade` is the **raw string** from the page. It is not normalised — the wiki is
  inconsistent and normalising would lose information.
- **One contact detail is redacted.** A private landowner's personal email address
  appeared in the source page for a route crossing their property; it reads
  `[contact removed]` here. Republishing a private individual's address in a bulk
  machine-readable dataset is a different exposure from one line on one wiki page.
  Official and role contacts (SANParks permit addresses, the reserve's municipal
  address, the public Google Group) are **kept** — they are trip-planning information.
  See `REDACTED_CONTACTS` in `tools/scraper/mm_scraper/text.py`.
- **A landmark's `id` is permanent.** It is `<region>/<slug of the name>`, and people's ticks
  ("Been here") are kept against it on their accounts, so it is written once and never changed
  or reused: not when the landmark is renamed, and not when it moves. After adding landmarks,
  run `npx tsx scripts/landmark-ids.ts` from `app/`: it gives the new entries their ids and adds
  them to `landmark-ids.lock.json`. Never write or edit an id by hand. To remove a landmark,
  delete its entry and add its id to `retired` in the lock (it stays under `ids` too), so that
  id is never issued again. The app's tests fail if an entry has no id, or if an id in the lock
  has left the data without being retired.
- Regenerate `routes.json` with `python -m mm_scraper.cli` from `tools/scraper/`.

If you reuse any of this, please keep the credit its kind asks for.
