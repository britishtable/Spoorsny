# Seven More Regions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Magaliesberg, Northern and Southern Drakensberg, Mpumalanga Escarpment, Amathole, West Coast and Groot Winterhoek as downloadable regions, each built by the Garden Route recipe.

**Architecture:** The Garden Route plan (`2026-12-21-garden-route-little-karoo.md`) makes the pipeline region-agnostic: rescue numbers, forecast height and declination text per region (its Task 2), outline areas from OSM park outlines (Task 5), refiled guide areas (Task 6), and a closed purpose card when there is nothing to show (Task 7). This plan reuses those and adds only what the seven need: the Lesotho extract, the region group, and the two-country rescue sheet. All nine regions share one worktree (`new-regions`) and one pair of same-day extracts.

**Tech Stack:** as the Garden Route plan.

**Spec:** `docs/superpowers/specs/2026-12-21-four-new-regions-design.md`.

## Global Constraints

All of the Garden Route plan's Global Constraints, plus:
- One South Africa extract and one Lesotho extract of the same day for all nine (`backdrop-za.osm.pbf` and `backdrop-ls.osm.pbf`, Geofabrik, 2026-12-16), with `OSM_ZA=backdrop-za.osm.pbf`. The live five keep `region.osm.pbf` until they are next rebuilt.
- At most three regions build at once, each with `JAVA_XMX=1800m`. Check free space on C: before each build; stop under 10 GB. Delete each build's intermediates once its archives are checked (the network's `dem.npy` and `ways.geojson` stay until `build_network.py` has run).
- Content research lives in `KaapSpoor-reviews\places-research\research\regions-2026-12-22\<region>.json`, with an opus-reviewed `<region>.reviewed.json`. Only the reviewed file is an input to `data/`, and each fact is still checked against its cited page when it goes in.
- Ezemvelo-only facts wait, as SANParks-only facts do: fees, rules and closures for an Ezemvelo section come only from an Ezemvelo page, or a copy the owner saves into `multi day hikes/`.

## The recipe per region (Garden Route plan Tasks 1, 3, 4, 8, 10, 11, 13, 14)

For each region id `R`:
1. **Count** (Garden Route Task 1). Move an edge only to take in a counted relation or a reserve it cuts. Record bbox, `focus`, declination (WMM-2025 for 2027.0 at the focus centre, rounded to a degree) and forecast height under `## Measured`.
2. **Region entry** in `regions.json` (done for all nine, `areas: []`) and `REGIONS` with `focus`, `declination`, `forecastHeightM`, and a `RESCUE` entry (Task 3).
3. **Build** (Task 8 Steps 1-3): `build-trails`, `build-contours`, `build-hillshade`, `build-terrain`, `report-size`, `build-osm-routes`, `build_network.py`. Read `pois-R-drops.txt`.
4. **Outline areas** from the counted parks (Task 8 Step 4).
5. **Place cards** from the reviewed research (Task 10), shown to the owner before commit.
6. **Multi-day hikes** where the managing body publishes them and its own words give their status (Task 11).
7. **Overviews and landmarks** (Task 13), **e2e** (Task 14).

## Region notes

| Region | Forecast height | Rescue | Outline areas expected | Multi-day |
|---|---|---|---|---|
| `magaliesberg` | 1,500 m | Gauteng / North West mountain rescue, national | Kgaswane, Hennops, reserves with outlines | Kgaswane overnight trails, if a current page says they run |
| `drakensberg-north` | 3,000 m | South Africa (KZN) and Lesotho | Royal Natal, Cathedral Peak, Monk's Cowl, Injisuthi (clips of the park multipolygon) | Only Ezemvelo-published ones |
| `drakensberg-south` | 3,000 m | South Africa (KZN) and Lesotho | Giant's Castle, Highmoor, Kamberg, Lotheni, Vergelegen, Cobham, Garden Castle, Bushman's Nek, Sehlabathebe | Giant's Cup Trail |
| `mpumalanga-escarpment` | 1,700 m | Mpumalanga, national | Blyde River Canyon NR, forests with outlines | Fanie Botha, Prospector's, Blyde River Canyon trail: none until a managing body states it open |
| `amathole` | 1,600 m | Eastern Cape, national | Hogsback forests with outlines | Amatola Trail (season in the booking agent's words) |
| `west-coast` | 300 m | Western Cape set, NSRI | West Coast NP (Postberg as a clip), Koeberg | Only with SANParks' own page |
| `groot-winterhoek` | 1,500 m | Western Cape set | Groot Winterhoek Wilderness | De Tronk and Die Hel (CapeNature's hut notice) |

Forecast heights are starting values; recipe step 1 confirms each against the counted peaks and huts.

## Tasks added by the seven

### Task A: the Lesotho extract (spec pipeline change 2), done 2026-12-22

`tools/tiles/osm-extract.sh` prints a region's extract: `za` (default, `$OSM_ZA` or `region.osm.pbf`) or `za+ls`, a merge of the same-day backdrop pair, refused when the dates differ. `build-trails`, `build-pois`, `build-parks` and `build-osm-routes` read it. `JAVA_XMX` caps Planetiler's heap; Planetiler's temp dir and the contour VRT are per region, so regions build side by side.
- [ ] Check on the Northern Drakensberg archive that the Lesotho strip has paths and peaks (decode a z12 tile over Mafadi or the Sentinel), and that the `pois` town rule and the `parks` layer behave on Lesotho's villages and Sehlabathebe.

### Task B: region groups (spec pipeline change 7)

**Files:** `tools/tiles/regions.json` (`group` already on both Berg halves), `app/src/lib/map/region.ts` (`group?: string` on `Region`, `groupOf(region)`), `app/scripts/tile-manifest.mjs` and `tile-regions.json` (carry `group`), the download list component and its test.
- [ ] Failing tests: `groupOf(regionById('drakensberg-north')) === 'drakensberg'`; a region with no group is its own; the download list shows both halves under "Drakensberg, north and south" with both sizes and the total; each half still downloads and deletes alone.
- [ ] Implement; `npx vitest run`; commit "Regions can come in a group: the Drakensberg's two halves are listed and counted as one".
- The premium rule (the free allowance counts groups) is launch step 4's; this only carries the field.

### Task C: rescue across the border (spec "Rescue across the border")

**Files:** `app/src/lib/map/rescue.ts` (a set per country; a region may have two), `app/src/lib/map/border.ts` (is a point in Lesotho, from a simplified border polygon in `data/border-ls.json` cut from the extract's `admin_level=2` boundary), `EmergencySheet.svelte` and tests.
- [ ] Failing tests: in `drakensberg-north`, a position on the plateau (28.88 E, 28.75 S) lists Lesotho's numbers first and South Africa's below; at Mahai (28.94 E, 28.69 S) South Africa first; with no position, South Africa first and both shown; never one country alone. The sheet says to try the number for where you stand, then the other, and that 112 depends on the network, only as far as an official page supports.
- [ ] Implement; commit "The Drakensberg's emergency sheet shows both countries' numbers, the one you stand in first".
- Lesotho's numbers come only from a Lesotho government or police page with its date. Without one the Drakensberg does not ship.

### Task D: per-region recipe runs

One commit per region, in the spec's build order: Magaliesberg; Northern then Southern Drakensberg (after Tasks B and C); Mpumalanga; Amathole; West Coast; Groot Winterhoek.
- Groot Winterhoek overlaps the Hex River box in its south-east corner: check that no Hex route is also listed there (`entriesInRegion`), and that the Groot Winterhoek guide route (19.11 E, 33.10 S) is listed only there.
- West Coast: locate Saldanha Nature Reserve before its guide area joins `regions.json` `areas` (the unlocated-area trap, as for the Garden Route).

### Task E: release (each step needs the owner's yes)

As the Garden Route plan's Task 15: one GitHub release per region (`tiles-<id>-v1`) and the map-files action, then `tiles:publish`, push and the phone check. The Drakensberg pair is released together.

## Owner questions

1. Pages that refuse automated fetches (sanparks.org; kznwildlife.com and gov.ls when they fail): each reviewed research file's `urlsForOwner` lists the exact pages to save into `multi day hikes/`.
2. A region whose official rescue numbers cannot be found waits; the owner may supply a page.
