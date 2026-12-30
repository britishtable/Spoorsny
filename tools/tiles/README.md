# Tile build

Builds the PMTiles archives each region's map needs. `regions.json` is the single
source of truth for which regions exist and what bbox each one covers — each region
is a **standalone map**, not a tile of one continuous surface. Output is git-ignored;
the archives are published as release assets, not committed.

## Prerequisites

These commands only exist in WSL Ubuntu on this project's dev machine, not on Windows
directly. Run everything through `wsl -d Ubuntu -- bash <script>` (or `bash -lc '...'`
with no nested `$variables`, since those get mangled crossing the Windows/WSL boundary).

- Java 21+ (`java -jar planetiler.jar ...`) — `build-trails.sh` downloads `planetiler.jar`
  itself into `$WORK` on first run (<https://github.com/onthegomap/planetiler/releases>)
- GDAL (`gdal_contour`, `gdalwarp`, `gdalbuildvrt`, `ogr2ogr`), `tippecanoe`, `curl`, `jq`,
  `unzip`
- No DEM to supply by hand: `build-contours.sh` downloads the Copernicus GLO-30 tiles it
  needs from AWS's public bucket (<https://registry.opendata.aws/copernicus-dem/>) — no login,
  no API key
- The `pmtiles` CLI is required **only for hillshade** (`build-hillshade.sh`). Get the Go
  implementation from <https://github.com/protomaps/go-pmtiles/releases> — grab
  `go-pmtiles_<version>_Linux_x86_64.tar.gz`, which extracts a `pmtiles` binary; put it on
  PATH. Do not confuse this with `protomaps/PMTiles`, which is the spec/JS library repo and
  will not get you the CLI (its releases page 404s for this purpose).

All three build scripts do their heavy I/O (downloads, planetiler/gdal/tippecanoe intermediates)
under `$WORK` (default `$HOME/kaapspoor-tiles`) on WSL's own filesystem, not under `/mnt/c`
— crossing the Windows/WSL filesystem boundary for repeated random-access reads on files of
this size dominates the build time. Only the finished `.pmtiles` files are copied back into
`app/static/tiles/`.

## Build

Every build command takes a region id from `regions.json` as its first argument:

```bash
./build-trails.sh cape-town      # downloads the region extract and planetiler.jar on first run
./build-contours.sh cape-town    # downloads the DEM tiles itself, clips a dem-<region>.tif
./build-hillshade.sh cape-town   # optional; reuses the DEM build-contours.sh just clipped
./fetch-fonts.sh                 # downloads a prebuilt "Open Sans Regular" glyph set (not region-specific)
node report-size.mjs
```

`build-hillshade.sh` does not clip its own DEM — it reuses `dem-<region>.tif`, the file
`build-contours.sh` already produced for that region. Run contours before hillshade for any
given region, or hillshade will fail with a missing-file error rather than silently refetching.

### Heights (`terrain`)

`./build-terrain.sh <region>` makes the 3D view's archive from the same `dem-<region>.tif`; a recorded
hike's climb and height graph are read from it too. Terrain-RGB spreads a height over three bytes, so
encoded cells must never be averaged or blended. The script resamples real heights onto each zoom's own
cells and encodes last. Until 2026-12-30 the MBTiles driver blended the encoded bytes (`gdal_translate -r`
does not reach that driver; `-co RESAMPLING` does): a fifth of cells were over 5 m off, and thousands by
up to 3 km where the ground crosses 3,107.2 m. The build now ends with `check-terrain.py`, which compares every
cell of every zoom with the DEM and stops the build at one over 1 m off. It also runs on its own:
`python3 -I check-terrain.py <region> [archive.pmtiles]`.

After a region's terrain is made again, add the first eight characters of its new sha256 to a new edition at
the end of `app/src/lib/map/terrain-editions.json` (a unit test fails until it is there): phones use the order
to put right hikes measured on older terrain, and never the other way round. One case is left: a phone with an
older region that has not yet heard of a correction can send a track's first heights over it, and the climb is
then wrong until a device on the newest terrain syncs.

### Landmarks (`pois`)

Planetiler builds every layer but `pois`, `parks` and `parks_label`. `build-trails.sh` then
calls `build-pois.sh`, which extracts the candidates with osmium, sorts them with `classify_pois.py` (tested by
`test_classify_pois.py`: `python -m pytest`), tiles them with tippecanoe and joins them into
the archive. They are sorted outside Planetiler because the rules need areas:

- A shelter is a hut only when its `shelter_type` says so. Bus and taxi shelters are dropped,
  and other shelters are kind `shelter`.
- Toilets, taps, gates and trig beacons count only in or within 200 m of a land park,
  reserve, named forest or botanical garden, or at least 1 km from built-up land. Most of Cape Town's suburbs are not mapped
  as built-up land, so the park test does most of the work there.
- History counts ruins (`historic=ruins`, `ruins=yes`, `building=ruins`), forts, cannons, wrecks,
  castles, archaeological sites, battlefields and bunkers anywhere. Heritage buildings, memorials,
  monuments, tombs and unnamed derelict buildings go through the same park or 1 km rule. Unnamed
  history points within 75 m of another merge; named ones never do.
- A car park is a `trailhead` by a park or reserve. Away from parks it counts only if it is
  1 km from town and its name is about walking. `highway=trailhead` and springs always count.

Every old-rule hut or water point the rules no longer draw as one is listed in
`$WORK/work/pois-<region>-drops.txt`. Read it after a rebuild: a real mountain hut in that
list needs a rule.

### Places (`parks`)

`build-trails.sh` then calls `build-parks.sh`, which extracts the named areas with osmium,
sorts them with `classify_parks.py` (tested by `test_classify_parks.py`) and joins two layers
into the archive: `parks`, the outlines, and `parks_label`, one point per outline with `lz`,
the zoom its name first draws at (9 from 2,000 ha, 11 from 200 ha, 12 from 20 ha, else 13).

| Kind | From | At least |
|---|---|---|
| `national_park` | `boundary=national_park` | |
| `reserve` | `leisure=nature_reserve`, or `boundary=protected_area` with `protect_class` 1-6 | 5 ha |
| `garden` | `leisure=garden` that is botanical by type or name | |
| `park` | `leisure=park` | 10 ha |
| `forest` | `landuse=forest` | 10 ha |

Left out: unnamed areas; `access=private` or `no`, and "Private" protection titles with no
public access; the World Heritage outline; marine protected areas and their restricted zones.

### Names for the search

The search finds peaks, kloofs, streams, crags and landmarks by the names in the tiles. After
rebuilding a region's trails archive, run `npm run names` in `app/` and commit the changed
`data/map-names-<region>.json`: the app searches that list, not the tiles.

### Streets are not trails

In a city most of what OpenStreetMap maps for walkers is street. Two rules keep it off the map, and a
third keeps it off the route list:

1. **Every region, at its next build:** the profile leaves a way tagged `footway=sidewalk`, `crossing` or
   `traffic_island` out of the `paths` layer.
2. **A region with `"paths": "off-street"` in `regions.json`** (Durban) is built from a cut of its box with
   the untagged street paths taken out too: lanes named by a street register, street names, and paths among
   houses (`off-street.sh`, `off_street.py`). `keepPaths` keeps a path by name against that rule, and
   `skipRelations` leaves out a route relation. This cut is made first and rule 1 runs on it. So a
   `keepPaths` way that carries a pavement tag would still not be drawn; Durban's two carry none.
3. **The route list** (`tools/network/osm_named_paths.py`) is made from the same extract, and leaves out what
   a region's `tools/network/<region>-osm-drop.json` names. A dropped path is still drawn.

### Rivers with no bridge

On the Wild Coast, OpenStreetMap draws one footway over a river mouth and on along the beach, and the map
would show the crossing as a plain path. A region with `"crossings": "cut"` (it must also be `off-street`)
has its footpaths ended at the water, by `crossings.py`: inside a mapped estuary, at a mapped river, and at
a stream where the way is tagged `ford`. The route list, the ways out and the map are all made from that
cut, so no walk leads through it. What was cut is listed in `off-street-<region>/crossings/crossings.txt`.
A river mouth that OpenStreetMap maps as a plain stream, with no `ford` tag, is not found by it.

### A region ends at its box

`build-trails.sh` cuts the finished archive at the region's own box (`clip-archive.sh`, which
runs `clip_to_region.py` over every tile). The tile builders choose which tiles exist, not
where their features end, so an edge tile used to carry roads and landcover up to 19 degrees
past the region; the app drew a grey mask over it. On the country backdrop there is no mask.
Contours and the rasters come from heights GDAL already cut to the box and need nothing.
`verify-layers.sh` fails an archive with anything outside its box.

The cut needs a Python environment at `$WORK/venv` (see the header of `clip-archive.sh`).
Tests: `$WORK/venv/bin/pytest test_clip_to_region.py test_fetch_cell.py`.

### The country backdrop

`./build-backdrop.sh` (no region argument) builds the sparse map of all South Africa, with
Lesotho and Eswatini, that sits behind every region's own map:

- `backdrop-za.pmtiles`: vector, zoom 0-9, from `profile/backdrop-profile.yml`. Sea, national
  and provincial borders, main roads, towns, large water, rivers and reserves. Gate: 6 MB.
- `backdrop-relief-za.pmtiles`: soft relief from the 90 m Copernicus heights, WebP, sharp to
  zoom 8. Gate: 10 MB.

It fetches its own three OSM extracts (they must be of the same day: see the script) and
about 0.8 GB of height cells, once. `verify-layers.sh backdrop` checks the layers and the top
zoom; `report-size.mjs` holds each file to its gate. The Android app carries both files, so
the gates are not to be raised to fit a richer backdrop. Its box, 14,-37 to 35.5,-20.5, must
equal `BACKDROP_BOUNDS` in `app/src/lib/map/backdrop.ts`.

Measured 2026-12-17: vector 4.1 MB, relief 8.9 MB.

### Adding a region

Adding a region is a data change, not a code change: add an entry to `regions.json` (id,
label, bbox, the route `areas` prefixes that define it) and run the three build scripts
above with the new id. Nothing in the build scripts themselves needs editing.

## Contract with the app

`app/src/lib/map/style.ts` references these source-layer names. Renaming them here
breaks the map:

| Archive | Source layers |
|---|---|
| `trails-<region>.pmtiles` | `paths`, `roads`, `water`, `peaks`, `landcover`, `places`, `waterways`, `cliffs`, `terrain_names`, `pois` (`kind`, `name`, `ele`, `subtype`), `parks` and `parks_label` (`name`, `kind`, `ha`, `osm_id`; labels also `lz`) |
| `contours-<region>.pmtiles` | `contours` (with an `ele` attribute) |
| `hillshade-<region>.pmtiles` | single-band greyscale raster, no alpha channel |

Contours are 20 m intervals; `style.ts` weights lines where `ele % 100 == 0`.

Verify layer names and attributes actually landed correctly after any change — a
mismatch breaks the map silently:

```bash
tippecanoe-decode app/static/tiles/contours-cape-town.pmtiles <z> <x> <y> | head   # any tile that exists at that zoom
ogrinfo -al -so /vsipmtiles/app/static/tiles/trails-cape-town.pmtiles              # or use `pmtiles show`
```

`verify-layers.sh <region> <trails|contours>` runs the layer-presence half of this check
automatically at the end of the corresponding build script.

## Licensing

OSM data is ODbL — attribution is required and already wired into the style. The DEM's
own attribution belongs in the style's attribution string too.

## Measured (record each rebuild)

| Date | Region | trails | contours | hillshade | Total | Hosting |
|---|---|---|---|---|---|---|
| 2026-07-26 | (province-wide, pre-recut) | 33.7 MB | 90.9 MB | — | 124.6 MB | release asset `tiles-v1` |
| 2026-08-02 | cape-town | 5,774,061 B (~5.5 MB) | 1,114,448 B (~1.1 MB) | 2,121,908 B (~2.0 MB) | 8.6 MB | release asset `tiles-cape-town-v1` |
| 2026-12-14 | cape-town | 5,953,492 B (~5.7 MB) | 1,114,448 B (~1.1 MB) | 2,121,908 B (~2.0 MB) | 8.8 MB (+ terrain 0.9 MB) | release asset `tiles-cape-town-v2` |
| 2026-12-14 | hex-river | 8,271,140 B (~7.9 MB) | 16,284,920 B (~15.5 MB) | 20,537,570 B (~19.6 MB) | 43.0 MB (+ terrain 10.1 MB) | release asset `tiles-hex-river-v2` |
| 2026-12-21 | cape-town (cut to its box; places and bike tags) | 3,687,772 B (~3.5 MB; 3,575,678 B before) | 1,130,596 B (~1.1 MB, not rebuilt) | 2,160,400 B (~2.1 MB, not rebuilt) | 6.7 MB | not published yet |
| 2026-12-24 | golden-gate (`za+ls`, extract of 2026-12-16) | 2,183,064 B (~2.1 MB) | 5,208,823 B (~5.0 MB) | 6,922,093 B (~6.6 MB) | 13.6 MB (+ terrain 3,624,746 B, ~3.5 MB; 17.9 MB in all) | release asset `tiles-golden-gate-v1` |
| 2026-12-24 | durban (`za`, extract of 2026-12-16, street footpaths left out by `off-street.sh`: 714.6 of 980.7 km of path) | 6,568,030 B (~6.3 MB) | 3,094,433 B (~3.0 MB) | 4,523,138 B (~4.3 MB) | 13.5 MB (+ terrain 2,321,080 B, ~2.2 MB; 16.5 MB in all) | not released yet: `tiles-durban-v1` |
| 2026-12-24 | nelson-mandela-bay (`za`, a cut of the extract of 2026-12-16; tagged pavements left out of `paths`) | 3,159,947 B (~3.0 MB) | 1,828,291 B (~1.7 MB) | 5,193,278 B (~5.0 MB) | 9.7 MB (+ terrain 2,184,760 B, ~2.1 MB; 12.4 MB in all) | not published yet |
| 2026-12-24 | magoebaskloof (`za`, a cut of the extract of 2026-12-16) | 2,541,963 B (~2.4 MB) | 8,353,909 B (~8.0 MB) | 8,636,288 B (~8.2 MB) | 18.6 MB (+ terrain 4,911,672 B, ~4.7 MB; 24.4 MB in all) | not published yet |
| 2026-12-24 | kzn-midlands (`za`, a cut of the extract of 2026-12-16) | 5,283,864 B (~5.0 MB) | 4,676,595 B (~4.5 MB) | 8,880,698 B (~8.5 MB) | 18.0 MB (+ terrain 4,561,666 B, ~4.4 MB; 23,402,823 B, 23.4 MB in all) | not published yet |
| 2026-12-25 | kzn-south-coast (`za`, a cut of the extract of 2026-12-16, street footpaths left out by `off-street.sh`: 180.5 of 288.2 km of path) | 7,976,525 B (~7.6 MB) | 16,758,237 B (~16.0 MB) | 19,863,918 B (~18.9 MB) | 42.5 MB (+ terrain 10,882,293 B, ~10.4 MB; 55,480,973 B, 55.5 MB in all) | not published yet |
| 2026-12-25 | wild-coast (`za`, a cut of the extract of 2026-12-16; street footpaths left out by `off-street.sh` and footpaths ended at the rivers by `crossings.py`) | 3,456,376 B (~3.3 MB) | 12,242,387 B (~11.7 MB) | 16,646,389 B (~15.9 MB) | 30.8 MB (+ terrain 9,466,468 B, ~9.0 MB; 41,811,620 B, 41.8 MB in all) | not published yet |
| 2026-12-25 | pondoland (the same) | 2,060,550 B (~2.0 MB) | 9,132,494 B (~8.7 MB) | 10,960,469 B (~10.5 MB) | 21.1 MB (+ terrain 6,366,819 B, ~6.1 MB; 28,520,332 B, 28.5 MB in all) | not published yet |
| 2026-12-25 | baviaanskloof (`za`, a cut of the extract of 2026-12-16) | 1,353,828 B (~1.3 MB) | 17,673,122 B (~16.9 MB) | 14,978,353 B (~14.3 MB) | 32.4 MB (+ terrain 8,430,318 B, ~8.0 MB, built again 2026-12-30 with the corrected script; 42,435,621 B, 42.4 MB in all) | not published yet |
| 2026-12-25 | soutpansberg (`za`, a cut of the extract of 2026-12-16) | 2,565,015 B (~2.4 MB) | 6,574,537 B (~6.3 MB) | 11,910,043 B (~11.4 MB) | 20.1 MB (+ terrain 5,389,179 B, ~5.1 MB, built again 2026-12-30 with the corrected script; 26,438,774 B, 26.4 MB in all) | not published yet |

Publishing a rebuilt map, in this order:

1. Run the build scripts and copy the archives to `app/static/tiles/`.
2. Upload them to their GitHub release (`tiles-<region>-v2`, `tiles-backdrop-v1`; a region built again gets the next number, named in `.github/actions/map-files/action.yml`): the master copies,
   and what the deploy's browser tests read.
3. In `app/`: `npm run tiles:list` rewrites `src/lib/map/tile-regions.json`, then `npm run tiles:publish`
   uploads what is new to `tiles.spoorsny.app` (Cloudflare R2, see `r2/README.md`).
4. Commit the list and push. The deploy stops if a release or `tiles.spoorsny.app` does not match it.

Going back to an earlier map is a revert of the list, with the release's archives put back to match: old
files are never deleted from `tiles.spoorsny.app`. A new region also needs its id in `REGIONS` in
`.github/workflows/deploy.yml`. The fonts come from the `tiles-cape-town-v2` release (`fonts.tar.gz`).

Contours dominate the province-wide total — the 20 m interval over mountainous terrain was
the cost there. At regional scale, trails dominate instead; hillshade is the one raster
archive and the only one that could threaten the size budget, so `report-size.mjs` gates it
at 30 MB.
