# Depth pass: descriptions for every region but Cape Town

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Task 0 and Tasks 1-9 run in parallel (owner's request: regions in parallel); Tasks 10-13 after the nine; Task 14 last. Implementers "sonnet", reviews "opus".

**Goal:** the thirteen regions outside Cape Town approach Cape Town's level of description: route summaries, landmark write-ups, park and reserve cards, and overviews. Cape Town is the reference and is not touched.

**Why:** the owner: "there still isn't as much detail as there is in cape town ... I'm talking descriptions too ... I'm not only talking about routes."

**Worktree:** `C:\Users\keega\Documents\KaapSpoor\.claude\worktrees\depth-pass`, branch `depth-pass` from launch-base e1dad65. Never merged, pushed, deployed or uploaded from here.

## Global constraints

- Short and scannable, in the existing card structure: the owner dislikes "a wave of text". A landmark text is 2-5 sentences. A place section is 1-4 short lines.
- Source rules (binding): the managing body's pages first, then Wikipedia or Wikivoyage (credited with the article URL) for what a place is and its history only, never its status, then OSM tags. Cite only pages read in full. Never darklife.co.za or AllTrails. A stranger's GPX only corroborates. Our own words, with citations.
- Closures: the managing body's own words with their date, "(may have changed)" if undated or older than about three months.
- Conflicts: leave the claim out, or give both, attributed. List every one in the report.
- sanparks.org (and often northwestparks.org.za) refuse automated fetches: do not retry more than once and do not guess. Record the exact URL and what it would settle. Reuse the owner's saved sources in `C:\Users\keega\Documents\KaapSpoor\multi day hikes\` first (pasted SANParks pages `sanparks-*.md`, `safcol-*.md`, PDFs, `pages\index.csv` rows with status `ok`).
- Owner decisions to keep: Newlands Forest is free and open all year; the Donkey Trail's status stays out; the Outeniqua shows only SANParks' Millwood Hut notice.
- Fynbos palette tokens (`--ks-*`) only, for any UI. `data/route-lines.geojson` stays committed and unchanged unless a task must touch it.
- Plain commits, no Co-Authored-By trailer. Only the controller commits and builds; region tasks never run `build:data`, vitest or git.

## Task 0: code (one implementer)

1. **Place sections.** `PlaceEntry` gains optional `nature`, `history` and `geology` (`string | string[]`). `placeCard` shows them as folded sections "Nature", "History", "Geology" after "More" and before "Getting in". Test in `src/lib/map/places.test.ts`.
2. **Route summaries.** `app/scripts/route-summaries.ts` (`npm run summaries -- [--tiles <dir>] [region...]`) writes `data/route-summaries-<region>.json` for every region except cape-town: `{ region, generated, comment, basis, summaries: { <routeId>: text } }`. One summary for every route of the region with a drawn line (index `coords` in the region bbox, `hasLine`), except multi-day hikes (their days say it). Pure functions, unit-tested; the CLI only reads files. From our own data only:
   - shape: a loop (ends within 150 m) or one way, naming its ends by the nearest trailhead, landmark or map name within 300 m;
   - profile: where the climbing comes (first half, second half, steady), the high point and where along the line it falls;
   - landmarks passed, in walking order (peaks it goes over within 50 m, others within 150 m), at most five;
   - water: named rivers and streams the line crosses (tile `waterways`, marking `intermittent`), and water points within 150 m;
   - junctions: other routes of the region whose lines meet it, at most four by name;
   - surface and exposure: OSM `highway` (path, track, steps), `sac_scale` and `trail_visibility` along the line from the region's trail tiles (`paths` layer), and `surface` from `\\wsl.localhost\Ubuntu\home\keega\kaapspoor-tiles\work\net-<r>\ways.geojson` where present; each said by length, only when tagged on at least a quarter of the line, otherwise not at all.
   - 2-4 sentences, plain English. No distance or total climb (the chips say them). No claim beyond the data: "passes near" for a point, never "you can see".
   Tiles for the nine new regions are in `..\new-regions\app\static\tiles`; the older ones in `app\static\tiles`.
3. **Build and show.** `scripts/transform.ts` reads the files and sets `mapSummary: { text, basis }` on each route's content; an unknown route id is a build problem. The route page and the route preview show it under a small heading "Worked out from the map", with the basis line beneath ("From OpenStreetMap paths and tags and the height model; not checked on the ground."). The preview uses it as its summary only where the route has no written summary. Tests beside the code; run only those.

## Tasks 1-13: one region each

Tasks 1-9: garden-route, little-karoo, magaliesberg, drakensberg-north, drakensberg-south, mpumalanga-escarpment, amathole, west-coast, groot-winterhoek. Tasks 10-13: hex-river, cape-winelands, cederberg, overberg.

Each task writes only `data/landmarks-<r>.json`, `data/places-<r>.json`, `data/overviews-<r>.json` and `data/trail-notes-<r>.json` for its region, then runs `python .superpowers/check-region.py <r>`.

1. **Landmarks.** Named peaks, huts, waterfalls, caves and viewpoints that routes reach (map names within a few hundred metres of a route line): add write-ups, and give thin existing ones what the sources add. Positions from OSM (`data/map-names-<r>.json`). Nothing published, no entry.
2. **Park and reserve cards.** For each park or reserve the region's routes are in: brief `nature`, `history` and `geology` from the managing body's own pages (SANParks "Explore The Park"; Ezemvelo, CapeNature, MTPA, ECPTA, North West Parks, SANBI), Wikipedia only for gaps. New cards need the OSM id of the outline the tiles draw (`.superpowers/list-parks.mts`).
3. **Trail notes** (where a managing body describes a named OSM route): `data/trail-notes-<r>.json` in Cape Town's format.
4. **Overviews**, refreshed last, in the existing format and style; picks may now use the new landmarks.
5. **Report:** counts, conflicts left out, URLs for the owner by park, anything unsure.

## Task 14: integrate and verify (controller)

Run `npm run summaries`, read a sample of summaries per region, `npm run build:data`, commit per region. At the end: the full vitest suite, `npm run check`, and the places, purposes, multi-day and map e2e specs with `--workers=2` on a free port (not 4173).
