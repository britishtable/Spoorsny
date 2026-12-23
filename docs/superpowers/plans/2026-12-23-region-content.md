# Region content for the nine new regions

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Tasks 1-9 run in parallel (one region each, owner's request); Task 10 runs after them.

**Goal:** the nine new regions (garden-route, little-karoo, magaliesberg, drakensberg-north, drakensberg-south, mpumalanga-escarpment, amathole, west-coast, groot-winterhoek) get what the five older regions have: landmarks, overviews and multi-day hikes. Map names were built first (commit f38f002) from the regions' trail tiles with `app/scripts/map-names.ts`.

**Why:** the owner found the new regions nearly empty on the phone, and multi-day hikes (Otter, Amatola, Giant's Cup...) not showing as multi-day hikes.

**Worktree:** `C:\Users\keega\Documents\KaapSpoor\.claude\worktrees\region-content`, branch `region-content`.

## Global Constraints

- Source rules (binding): the managing body first. Cite only pages read in full. Never darklife.co.za. Never AllTrails. A stranger's GPX (Wikiloc, Strava...) only corroborates, is never copied, and is never cited for a fact.
- Closures go in the managing body's own words (a short quote), with the notice date and our check date (2026-12-23). Mark them "(may have changed)" when undated or more than about three months old.
- Conflicts: leave the point out, or show both, attributed. Example: SANParks gives the Otter as 42 km (introduction) and 45 km (day list). `published` per day only where a cited page gives that day's figure. A range goes in a day `note`, never in `published`.
- Fetch refusals (sanparks.org, northwestparks.org.za, sometimes kznwildlife.com): do not retry more than once and do not guess. List the exact URL, and what it would settle, under "URLs for the owner" in the report.
- Multi-day line ladder, in this order: (1) features already in `data/network-<region>.geojson` (OSM relations and named paths are there as `osm-<rel>-<n>` / `osm-way-<id>` features); (2) OSM ways added by a targeted `build_network.py --add` from `tools/network/<region>-multi-day-routes.json`, whose `source` names the ways; (3) a GPX published by the managing body or a club; (4) cautious DEM inference (`approx` legs, basis `approximate`, drawn dashed). Never a stranger's GPX.
- Include only hikes you can source: a hike needs a source for its days (where each day starts and ends, where you sleep) and for its status. A hike whose status rests only on a third party, or whose managing body gives no current statement, stays out, and the report says why.
- Landmark write-ups: each `text` is written only from its listed `sources`, read in full. A landmark with nothing published about it gets no entry. An empty landmarks list is allowed. Positions come from OSM: the region's `data/map-names-<region>.json` (from the trail tiles) or a cited OSM element. `kind` must be one of: hut, peak, pass, saddle, cave, river, place, cliff, viewpoint, water, camp, range, waterfall, history, trailhead, shelter, rock, kloof, picnic. No cave positions from Darklife. San rock-art sites: name only those the managing body itself publicly directs visitors to, such as guided Main Caves or Game Pass Shelter.
- Overviews: only for purposes the region really has. `multi-day` only if the region has at least one multi-day hike after this task. `scrambles` only if index entries in the region carry a guide `grade` (check `app/static/data/routes-index.json`); otherwise none. `explore` only if the landmarks file has entries. At most 3 picks, each a route id in the index for this region (or a multi-day hike id the task creates: `<region>--<hike id>` or its `route`) or a landmark `name` in this region's file. Every overview has sources. Write them in the style of `data/overviews-overberg.json` and `data/overviews-cederberg.json`: plain English, short sentences, what is there and how to go about it, nothing invented.
- Each task writes ONLY its own region's files: `data/landmarks-<r>.json`, `data/overviews-<r>.json`, `data/multi-day-<r>.json`, `data/multi-day-<r>.geojson`, `tools/network/<r>-multi-day-routes.json`, `data/network-<r>.geojson` (only via `--add`), and `data/route-same-as.json` only if a pairing is truly needed (say so in the report). Do NOT run `npm run build:data`, vitest or git commit: other regions run at the same time in the same worktree. The controller builds, tests and commits.
- No UI changes. If any UI is ever needed, use only Fynbos palette tokens (`--ks-*`).
- `data/route-lines.geojson` stays as it is. Prefer merging a hike into its existing route entry (`route`) or a standalone hike: neither edits it.
- Never push, upload, publish tiles or deploy.

## Shared inputs (read what applies to your region)

- Owner-pasted SANParks pages, read in full: `C:\Users\keega\Documents\KaapSpoor\multi day hikes\sanparks-garden-route-west-coast-amatola-2026-12-23.md`. Earlier copy: `sanparks-garden-route-2026-12-21.md`. Cite the public URL each section names.
- `C:\Users\keega\Documents\KaapSpoor\multi day hikes\GRNP-Wilderness-Hiking-Trails.pdf`: SANParks, the Wilderness section's hiking trails (Outeniqua, Millwood...).
- `C:\Users\keega\Documents\KaapSpoor\multi day hikes\wcnp-visitor-map.pdf`: SANParks' West Coast NP visitor map.
- Saved pages: `C:\Users\keega\Documents\KaapSpoor\multi day hikes\pages\<group>\<name>.txt`, listed in `pages\index.csv`. Skip any whose status is not `ok` (the SANParks ones there are bot-check pages). The `url` column is the citation.
- Reviewed research, one per region: `C:\Users\keega\Documents\KaapSpoor-reviews\places-research\research\regions-2026-12-22\<region>.reviewed.json` (`multiDay`, `closures`, `conflicts`, `urlsForOwner`, `places` with sources). These are leads: re-check each fact on its cited page before using it.
- Existing data formats: `data/multi-day-cederberg.json` (with `closure`, `published`, `note`, `permits`, `sources`), `data/multi-day-hex-river.json`, `data/landmarks-overberg.json`, `data/overviews-overberg.json`, `data/overviews-cederberg.json`, and the contract `docs/superpowers/plans/2026-12-17-multi-day-data-contract.md`.
- Route index (read only, already built): `app/static/data/routes-index.json`. An entry's region is where its `coords` fall in the region bbox (`tools/tiles/regions.json`).
- DEM and OSM ways for each region (WSL, readable from Windows): `\\wsl.localhost\Ubuntu\home\keega\kaapspoor-tiles\work\net-<r>\dem.npy` and `ways.geojson`; the bbox is in `bbox.txt` (it matches regions.json).
- Tools (run with Windows `python`, which has numpy and networkx): `python tools/multi-day/build.py <r> <dem.npy>` writes `data/multi-day-<r>.geojson`; `python tools/network/build_network.py --add data/network-<r>.geojson tools/network/<r>-multi-day-routes.json <dem.npy> W S E N`. See the docstrings, and `tools/network/cederberg-multi-day-routes.json` for an `--add` spec.

## Tasks 1-9: one region each

Task 1 garden-route · Task 2 little-karoo · Task 3 magaliesberg · Task 4 drakensberg-north · Task 5 drakensberg-south · Task 6 mpumalanga-escarpment · Task 7 amathole · Task 8 west-coast · Task 9 groot-winterhoek.

Candidates to check (include only those you can source under the rules):
- garden-route: Otter (route = `cape-country--garden-route-little-karoo--otter-trail`; SANParks' days 4.8/7.9/7.7/13.8/10.8 km; both totals attributed in `text`), Dolphin, Harkerville Coastal (SANParks' 12 Jan 2026 coastal-section notice, may have changed; 24 vs 26 km conflict), Outeniqua (Millwood Hut closure, 9 July 2025, may have changed), Millwood.
- amathole: Amatola 6-day and the Zingcuka Loop. The day figures are the booking agent's (amatolatrails.co.za, an independent booking agent, not the managing body; DFFE issues permits). Cite it as the booking operator. Season: "open from 1st of September to 31st of May".
- little-karoo: Swartberg Hiking Trail (CapeNature; Ou Tol hut closure in CapeNature's words) and Tierkloof (CapeNature, Gamkaberg). The Donkey Trail stays OUT (owner decision 2026-12-21: unsure; revisit once the operator or CapeNature confirms Gamkaskloof access).
- drakensberg-south: Giant's Cup (Ezemvelo); other Ezemvelo overnight hikes only with an Ezemvelo page.
- drakensberg-north: Ezemvelo-published overnight hikes only.
- mpumalanga-escarpment: Prospector's, Fanie Botha, Blyde River Canyon trail: only if a managing body states the status.
- west-coast: Strandveld (2 days), Postberg (2 days, August and September only), Eve's Trail (2.5 days, portered).
- magaliesberg: Kgaswane overnight routes (Parks North West), others with an operator page.
- groot-winterhoek: De Tronk overnight and Die Hel via De Tronk (CapeNature: "All overnight huts are closed for repairs. Overnight hiking, wilderness camping & day hiking activities are permitted.", undated, may have changed).

Steps for each region:
1. Read the region's reviewed research, the shared inputs that apply, and the format files.
2. Multi-day: for each candidate, decide in or out. For each one in: build its line down the ladder, write `data/multi-day-<r>.json` (`region`, `checked: "2026-12-23"`, `comment`, `hikes`), then run `build.py` and check each day's measured km against any `published` figure (flag any day more than 25% off in the report). Create the file only if at least one hike goes in.
3. Landmarks: from the region's map names and the managing body's and guides' pages, write up the places walkers go to: huts and overnight spots on the multi-day hikes (a `sleep` name must equal a landmark `name` when that place has a write-up), peaks, waterfalls, viewpoints, passes. Aim for roughly 8-25 well-sourced entries, depending on the region. `data/landmarks-<r>.json` uses the overberg format (`region`, `checked`, `comment`, `landmarks`).
4. Overviews: `data/overviews-<r>.json` (`region`, `checked`, `overviews`), only for the purposes the region has.
5. Self-check with `python C:\Users\keega\Documents\KaapSpoor\.claude\worktrees\region-content\.superpowers\check-region.py <r>`. Fix everything it reports.
6. Report: what went in (landmarks count, overviews, hikes with day counts and basis), what stayed out and why, URLs for the owner, and any fact you were unsure of.

## Task 10: integrate and verify (controller)

- Per region, after its review: `cd app && npm run build:data` (no problems), then commit that region's files: "<Region>: landmarks, overviews<, multi-day hikes: names>".
- At the end: the whole vitest suite (`npx vitest run`), `npm run check`, and e2e `purposes`, `multi-day`, `multi-day-regions`, `places`, `map` with `--workers=2` on a free port (not 4173). Update any test that pinned a new region as empty.
- No archive needs rebuilding: landmarks, overviews and multi-day hikes are JSON shipped by `build:data`, and map names are read from the existing tiles.
