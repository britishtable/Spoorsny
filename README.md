# Spoorsny

**A hiking app for South Africa, built to stay open on the trail, not just while planning.**
Niche routes written up by people who've walked them, and hundreds more from OpenStreetMap, on a map built to work with no signal.

> **Status:** in active development. The early web preview is live at
> **[spoorsny.app](https://spoorsny.app/)**: 24 regions across
> South Africa, from Cape Town to the Drakensberg and the Mpumalanga escarpment. The site and the Android app read their maps from tiles.spoorsny.app (Cloudflare R2), and the app keeps the regions its user downloads for use with no signal. Accounts and the iOS build are in progress for Release 1.

<p align="center">
  <img src="docs/images/route.png" width="100%" alt="Little Lion's Head on the contour map, with grade, time, height gain and route notes" />
</p>
<p align="center">
  <img src="docs/images/profile.png" width="72%" alt="Elevation profile for Platteklip Gorge: 2.1 km, 717 m of climb" />
  <img src="docs/images/phone.png" width="24%" alt="Spoorsny on a phone: route clusters over Cape Town and the route list" />
</p>

## Why this exists

South African hikers already have two options, and neither works on the mountain:

- **Mountain Meanders** is the best route knowledge in the region, but it's a wiki. You read it
  the night before, not halfway up a ravine with one bar of signal.
- **AllTrails** misses the niche routes, its descriptions are thin, and there's no local community.

Spoorsny's edge is **regional depth**: routes written up by people who've walked them, on a map
you can trust in the field, with patchy signal, harsh sun, one free hand and a battery to protect.

## What it does today

- **Route library**: about 730 routes across 24 regions. Under 200 have a guide write-up; most of
  the rest are lines from OpenStreetMap, with notes where a published source describes them.
  Grouped by area, searchable, and filterable by whether you've done them and whether
  they've been placed on the map yet.
- **Map built for hiking**: vector map with contours and hillshade, drawn route lines and named
  paths, served as PMTiles from static hosting.
- **Route pages** with grade, time, height gain, a locator map and, where the guide
  has one, the full route write-up.
- **Drawn route lines with elevation profiles**: distance, climb and a scrubbable profile from
  Copernicus elevation data. The first routes are drawn from the descriptions and from walking them.
- **Hikes**: a walk is one record, with its date, notes, photos and the line recorded on the phone or
  imported from a GPX file. Kept on the device, and on your account if you sign in; export, import and merge them.
- **Routes to follow**: lines you mean to walk, imported from GPX files. "I walked this" makes one a hike.

## Product decisions

- **Safety is never paywalled.** Live position, reports and check-ins stay free; premium is for
  app capabilities (planner, stats, GPX), never for route content.
- **Open content stays open.** Route text comes from Mountain Meanders under CC BY-SA 2.5 ZA,
  so it stays free and attributed, and its words stay as written. One page that covers two routes
  is split and lightly edited to suit, and both route pages say so. One private landowner's email
  in the source was redacted, because republishing it in a bulk dataset is a different exposure from one line on a wiki.
- **Privacy by default.** No public live location and no public planned hikes, ever. Location
  history is personal information under POPIA, so export and deletion are launch requirements.
- **One front end, three platforms.** The SvelteKit app will be wrapped with Capacitor for Android
  and iOS instead of rewriting natively. A background-GPS spike was built first to check this holds up.
- **Releases ordered by obligation, not effort.** Features that make heavy promises (like
  check-in alerts to emergency contacts) ship last, once the platform is proven.

## Architecture

```
            ┌─────────────── one SvelteKit front end (app/) ───────────────┐
            │  web build → static host      Capacitor shells → Android/iOS │
            └───────┬───────────────────────────────────────┬──────────────┘
   static content   │  route index, pages, tiles             │  user data (JSON/HTTPS)
   (CC BY-SA, free) ▼                                        ▼
        static hosting + tile downloads            server/ (Spring Boot, Java 21)
                                                     PostgreSQL 18 + PostGIS
```

| Part | Stack | What it does |
|---|---|---|
| `app/` | SvelteKit, TypeScript, MapLibre GL, PMTiles | The app: map, route pages, profiles, journal |
| `server/` | Spring Boot 3.5, Java 21, PostgreSQL + PostGIS, Flyway | Accounts and user data. Google and Apple sign-in with verified-email account linking, JWT sessions |
| `server/openapi.json` | OpenAPI 3 | The API contract. The app's typed client is generated from it, and CI fails if they drift |
| `tools/scraper/` | Python | Crawls the Mountain Meanders wiki into `data/routes.json` |
| `tools/geocode/`, `tools/routelines/`, `tools/pathnames/` | Python, Node | Place routes on the map: geocoding, route geometry, OSM path names |
| `tools/tiles/` | Shell, GDAL | Builds the contour, hillshade and trail tile layers |

## Running it locally

**App** (Node 20+):

```sh
cd app
npm ci
npm run dev        # builds the route data, then starts Vite
```

**Server** (JDK 21 and Docker; tests use Testcontainers with PostGIS):

```sh
cd server
./mvnw verify
```

Production configuration is documented in [`server/README.md`](server/README.md).

## Testing and CI

- **App:** Vitest unit tests, `svelte-check`, and Playwright end-to-end tests. While working, run the
  spec of the feature you changed (`npx playwright test e2e/search.spec.ts`) or `npm run test:core`.
- **Server:** integration tests against a real PostGIS container. `OpenApiSnapshotTest` fails if the
  live API differs from the committed contract.
- **CI:** GitHub Actions regenerates the API client and fails on any diff, runs the test suites,
  and deploys the web build to GitHub Pages.
  Publishing waits for the browser tests tagged `@core`, at least one per feature. The **Full tests**
  workflow runs every browser test: nightly when something changed, on a `v*` tag, and by hand.
- **Before a release:** Full tests must be green on the commit being released.

## Roadmap

| Release | Focus |
|---|---|
| 1 | On-trail app: accounts, live position on route, offline maps, reviews, day-level reports, trail history |
| 2 | Social: friends, private planned hikes, privacy zones |
| 3 | Conditions: wind, fire danger and closures, tides, sunset vs. finish time |
| 4 | Premium: route planner, stats, time estimates, GPX export |
| 5 | Check-in: expected-return alerts with graded escalation |
| 6 | Completion lists and opt-in recorded lines to map unmapped routes |

Coverage started with Cape Town and now spans 24 regions across South Africa.

## Data and licence

[`data/`](data/) holds three kinds of content, each with its own terms (see [`data/LICENSE`](data/LICENSE));
[`data/README.md`](data/README.md) says which file is which:

- **Guide write-ups** from the [Mountain Meanders wiki](https://sites.google.com/site/mountainmeanderswiki/Home),
  **CC BY-SA 2.5 ZA**.
- **Map data** © OpenStreetMap contributors, **ODbL 1.0**, with heights from the Copernicus DEM.
- **Spoorsny's own writing** (place cards, trail notes, landmarks, multi-day hikes, overviews): no
  open licence has been chosen for it, so all rights are reserved.

---

Built by **Keegan Joubert** · [GitHub](https://github.com/britishtable)
