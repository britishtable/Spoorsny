# Multi-day hikes: the data contract for the interface

What `npm run build:data` (`app/scripts/transform.ts` + `app/scripts/multi-day.ts`) ships to `app/static/data/` for
multi-day hikes, for plan 2b to build on. Design: `docs/superpowers/specs/2026-12-16-purposes-and-multi-day-design.md`.
The TypeScript shapes live in `app/src/lib/data/multi-day.ts` (`MultiDaySummary`, `MultiDayHike`, `MultiDayDay`,
`MultiDayWaypoint`, `DayFeature`, `DayPublished`), imported by both the app and `app/scripts/multi-day.ts` (plan 2b moved
them there). `RouteIndexEntry.multiDay` is the summary and `RouteContent.multiDay` the whole hike.

Today there are two hikes, both in the Hex River region: the Hex traverse (its own entry, `hex-river--hex-traverse`)
and Arangieskop (merged into the existing OSM route entry `osm-14139322`, title "Arangieskop Trail").
The Cape Winelands has one: the Boland Hiking Trail's Sphinx Route (`data/multi-day-cape-winelands.json`), merged into
the network route `cape-winelands--boland-sphinx`. Its two legs (`boland-sphinx-1`, `-2`) were added to
`network-cape-winelands.geojson` with `build_network.py --add` from `tools/network/cape-winelands-multi-day-routes.json`:
OpenStreetMap ways fetched from the Overpass API, the route as CapeNature's Hottentots Holland map draws it. Measured
10.5 and 7.7 km; published 12 and about 8 km (CapeNature), shown as published.
The Cederberg has one: Hiking South Africa's Central Cederberg Circuit (`data/multi-day-cederberg.json`), merged into
the network route `cederberg--central-cederberg-circuit`, five days from Algeria to the Uitkyk Pass road (71.1 km
measured; the article gives a 72 km circuit). Its line is the network's Middelberg, Elselbank, Wide Crack, Bokveldskloof
and Duiwelsgat paths plus four legs (`central-cederberg-circuit-1` to `-4`) added with `build_network.py --add` from
`tools/network/cederberg-multi-day-routes.json`, OpenStreetMap ways fetched from the OpenStreetMap API. It carries a
`closure` (CapeNature's flood notice of 27 May 2026) and a `note` on every day (the article's words, its ranges of
14–17.5 and 14–20 km among them, which are no single published figure).

## 1. `routes-index.json`: `multiDay` on an entry

An entry is a multi-day hike exactly when it has `multiDay`. That is the test for the Multi-day purpose, and it is
what a list row reads ("4 days - 26.1 km - 3 nights": `days`, `distanceM`, `sleeps`, `sleepKind`).

```json
{"id":"hex-river--hex-traverse","title":"Hex traverse: Fairy Glen to Waaihoek","area":["hex-river"],
 "coords":{"lat":-33.496071,"lon":19.384311,"zoom":12},"coordsSource":"line","coordsAccuracyM":null,"coordsOsm":null,
 "mentionedPaths":[],"hasLine":true,"grade":null,"gradeSource":null,"graded":false,"time":null,"heightGain":null,
 "isFullEntry":false,"source":"kaapspoor","difficulty":null,
 "multiDay":{"hike":"hex-traverse","days":4,"distanceM":26064,"ascentM":2462,"sleeps":3,"basis":"walked","walked":"2026-12",
  "publishedDistancesM":null,"sleepKind":null}}
```

| Field | Meaning |
|---|---|
| `hike` | The hike's id in `data/multi-day-<region>.json` (`hike` on its day lines). |
| `days` | How many days. |
| `distanceM`, `ascentM` | Sums of the days' own numbers (metres, whole). |
| `sleeps` | Days that end with a `sleep` (named overnight place). |
| `basis` | `walked` (a line someone walked), `osm` (mapped OpenStreetMap ways) or `approximate`. |
| `walked` | `YYYY-MM` for a walked line, else `null`. Show it as "walked December 2026", never the dates. |
| `publishedDistancesM` | Each day's `published.distanceM`, in order, when every day has one, else `null`. Shown in place of `distanceM` as "9.5 + 11.4 km published": never summed, since a sum of published figures is not itself published. A climb beside them is said as approximate ("↑ ≈1,245 m"). |
| `closure` | `{text, source: {title, url}, date}` or `null`: a closure or restriction in the managing body's own words, with the date (`YYYY-MM-DD`, `YYYY-MM` or `YYYY`) of the notice that says it, or `"undated"` when the notice gives none: that one reads "Notice, undated (may have changed)", never a date. The list row says "Closure notice of 27 May 2026" as a warning, and the hike's panel shows the whole text first, before the summary and the days. |
| `sleepKind` | The `kind` every night's place shares (`hut`), else `null`: the row says "3 huts" or "3 nights". The traverse's is `null`: Perry Refuge is a `shelter`, as its write-up says. A day's `sleep` is taken from the hand-kept file, not from its copy on the built line. |

A standalone hike's `coords` are its line's halfway point; `area` is the smallest area shape holding that point, else
just the region (the Hex has no areas). A merged hike keeps its entry's own `id`, `title`, `coords` and `area`.

## 2. `routes/<id>.json`: the whole hike

`multiDay` is the summary above plus everything the page needs. `lineStats` equals `{distanceM, ascentM}` of the hike
(for the merged Arangieskop too, replacing the OSM line's own longest stretch). Real example, trimmed to one day and
one waypoint:

```json
"multiDay": {
 "hike": "hex-traverse", "name": "Hex traverse: Fairy Glen to Waaihoek", "region": "hex-river",
 "basis": "walked", "walked": "2026-12", "days": 4, "sleeps": 3,
 "distanceM": 26064, "ascentM": 2462, "descentM": 2263,
 "dayList": [
  {"day": 1, "from": "Thomas Hut car park (Fairy Glen)", "to": "Thomas Hut",
   "sleep": {"name": "Thomas Hut", "kind": "hut", "lon": 19.40529, "lat": -33.54942},
   "distanceM": 5067, "ascentM": 952, "descentM": 15, "basis": "mapped",
   "parts": [{"basis": "walked", "distanceM": 5067}]}
 ],
 "waypoints": [
  {"name": "Don't go here by mistake!", "lon": 19.383533, "lat": -33.504013, "note": null, "warning": true,
   "day": 2, "alongM": 12077, "offM": 127}
 ],
 "text": null, "sources": [], "permits": [],
 "variants": {"text": "It has been done in other numbers of days; this split is very reasonable for non-experts.", "source": null}
}
```

- `dayList[]`: in order. `published` is `{distanceM, source: {title, url}}` or `null`: the day's distance as a cited
  page states it, hand-kept on the day in `data/multi-day-<region>.json` (only a figure the page itself gives) and carried
  by the transform (the build tool cuts geometry and ignores it). Where it is set the page shows it, labelled published
  with its source, and not the measured `distanceM`. `note` is `{text, source}` or `null`: what a cited page says about the day, in its
  words, shown under the day with its source (a range of distances such as "14–17.5km" goes here, never in `published`). `sleep` is `{name, kind, lon, lat}` or `null` (always `null` on the last day). A sleep's
  `name` is exactly a `name` in `landmarks-<region>.json` when that place has a write-up (all four today: Thomas Hut,
  Perry Refuge, Hoare Hut, Arangieskop hut); the card's first sentence and link come from there. `basis` is the
  route-lines meaning: `approximate` draws dashed, `mapped` solid. `parts` says what the day is drawn from, in order:
  `walked` (the hike's GPX), `osm` / `track` / `approximate` (a network feature, id in `network`).
  A line that is not known for a stretch has a gap (added 2026-12-24, for the Ribbok): the hand-kept `line` has a part
  `{"gap": "<why>"}`, the day's feature has `gaps` (each the index of a point the next point does not follow on from),
  nothing is drawn or counted across it, and the day and the hike carry `partial: true`, so their distance reads
  "9.8 km mapped". Absent on every hike without one. Such a hike must name a `route` that has its own line.
- `waypoints[]`: in walking order (`alongM`, metres from the hike's start to the nearest point of its line). `name` is
  the walker's own text, as written; `warning: true` marks the two warnings. `note` is `null` for every Hex waypoint
  (the GPX has names only). `offM` is how far the waypoint lies from the line: three of the twenty are far off it
  (Fairy Glen entrance 2.5 km, Sign in book 1.9 km, Sentinel Peak 1.1 km), which the page may want to say or skip.
- `text`: a sourced description, or `null`. Neither hike has one: the traverse by the design's rule, and Arangieskop
  because its sourced trail note already reaches its page as `trail.notes` (from `trail-notes-hex-river.json`).
- `sources[]`: `{title, url}`, pages read in full. `permits[]`: `{who, url, email?, phone?, note?}` (`note` restates what the page at `url` says about booking). `variants`: `{text,
  source}`, `source` `null` when the words are the walker's.

Arangieskop's `multiDay` (summary): 2 days, 17,174 m measured, published days 9,500 and 11,400 m (Robertson
Tourism: "The up route ... is approximately 9.5km long ... and the down route ... is about 11,4 km"), +1,614 m, 1 sleep
(Arangieskop hut), basis `osm`; one permit
`{"who": "Langeberg Municipality trail bookings", "url": "https://www.robertsonr62.com/product-page/arangieskop-hiking-trail",
"email": "trailbookings@langeberg.gov.za", "phone": "+27 23 626 8200"}`; variants "There is an alternative route on Day 2
for people who feel unsure about taking the very strenuous downhill." (Robertson Tourism).

## 3. `multi-day-<region>.geojson`: the day lines

Written for every region, `{"type":"FeatureCollection","features":[]}` when it has none, so a source never 404s.
One LineString per day, hike by hike, day by day. Each coordinate is `[lon, lat, height]`, a point every ~30 m.
Properties are the `dayList` entry's plus `hike` and `routeId` (the route entry it belongs to: match the selection on
it). Consecutive days meet on the identical point. Real example (day 3, coordinates trimmed):

```json
{"type":"Feature","properties":{"hike":"hex-traverse","day":3,"from":"Perry Refuge","to":"Hoare Hut",
 "sleep":{"name":"Hoare Hut","kind":"hut","lon":19.32052,"lat":-33.48213},"distanceM":8747,"ascentM":582,"descentM":419,
 "basis":"mapped","parts":[{"basis":"walked","distanceM":7968},{"basis":"osm","network":"waaihoek-peak","distanceM":780}],
 "routeId":"hex-river--hex-traverse"},
 "geometry":{"type":"LineString","coordinates":[[19.384807,-33.495999,1581.2],[19.384659,-33.496039,1576.2],"...",[19.320554,-33.48213,1744.5]]}}
```

A day's profile is its own coordinates (`src/lib/map/profile.ts` reads them as they are); a numbered night marker
sits on each day's last point (or at its `sleep` position).

## 4. `route-lines.geojson`

A standalone hike also has its whole line as an ordinary `main` segment, so everything that draws a selected route
works for it unchanged: `{"routeId":"hex-river--hex-traverse","segmentId":"hex-river--hex-traverse/main/main",
"role":"main","basis":"mapped"}`, 1,067 points with heights, the four days joined. A merged hike adds nothing here:
Arangieskop's OSM pieces are drawn as before. To draw days in their own colours, use file 3 and hide the route's
ordinary line while the hike is picked.

## 5. `network-hex-river.geojson`

`pells-perry-2`, `perry-pulpit` and `pulpit-thomas` are now basis `track` (solid), on the walked line. Nothing else in
the network changed.

## The numbers, and how they were made

| Hike | Day | From - to | km | ascent m | descent m |
|---|---|---|---|---|---|
| Hex traverse | 1 | Thomas Hut car park (Fairy Glen) - Thomas Hut | 5.1 | 952 | 15 |
| | 2 | Thomas Hut - Perry Refuge | 7.9 | 882 | 679 |
| | 3 | Perry Refuge - Hoare Hut | 8.7 | 582 | 419 |
| | 4 | Hoare Hut - Waaihoek car park | 4.3 | 46 | 1150 |
| | | total | 26.1 | 2462 | 2263 |
| Arangieskop | 1 | Dassieshoek - Arangieskop hut | 8.0 | 1245 | 121 |
| | 2 | Arangieskop hut - Dassieshoek | 9.2 | 369 | 1480 |
| | | total | 17.2 | 1614 | 1601 |

- **Lines.** The traverse: the GPX (`data/multi-day/hex-traverse.gpx`) to its point nearest Pells Hut (4 m off), the
  OSM-mapped `waaihoek-peak` from Pells Hut to Hoare Hut (3 m off) and back, then the GPX on from Pells Hut. The
  recording passes Pells but never Hoare (690 m at best), so night three's spur and day 4's return are the mapped path,
  drawn solid; the total is 1.6 km longer than the file's 24.5 km. Arangieskop: its OSM relation (`osm-14139322`), up
  by the out-and-back way (`-3`, its first half) and `-4` to the hut, down by `-1` over the summit. The direction is
  the sources': the up route about 9.5 km, the down route about 11.4 km and including the summit, walked only in the
  marked direction. The OSM lines measure 8.0 and 9.2 km.
- **Day cuts.** Each day ends at the line's point nearest its `to`, searched from where the day started, so a line
  passing a place twice cuts where the walk did.
- **Heights.** The GPX has none. They come from the Copernicus 30 m DEM the tile and network builds use
  (`dem-hex-river.tif`, exported to an array over the region's bbox), which reproduces the heights already on the
  network lines exactly. Each hike's whole line is given a height every ~30 m, smoothed over five samples
  (`build_network.densify_3d`), then cut into days; ascent and descent are the sums of rises and falls between those
  points, distance the sum of their spacing. Rebuild: `python tools/multi-day/build.py hex-river <dem.npy>`.
