# Spoorsny (folder: KaapSpoor)

Hiking app for South Africa (the web version is slightly behind the app). The product is called Spoorsny (repo `britishtable/Spoorsny`, site
https://spoorsny.app); "KaapSpoor" is the old name and survives in the folder, the Java config prefix
(`KAAPSPOOR_*`) and some file names. `README.md` has the product decisions and roadmap.

## Parts

| Path | Stack | Notes |
|---|---|---|
| `app/` | SvelteKit, TypeScript, MapLibre GL, PMTiles, Capacitor | Web build and the Android shell (`app/android/`) |
| `server/` | Spring Boot 3.5, Java 21, PostgreSQL + PostGIS, Flyway | Accounts and user data; deployed to Fly.io |
| `server/openapi.json` | OpenAPI 3 | The API contract; the app's typed client is generated from it |
| `data/` | JSON, GeoJSON | Route content from Mountain Meanders (CC BY-SA 2.5 ZA) |
| `tools/` | Python, Node, shell + GDAL | Scraper, geocoding, route lines, tile building |
| `games/` | Vite, Svelte 5, TypeScript, MapLibre GL | Web-only games, separate from the app; see Games below |
| `neon.ts` | Neon config | The services switched on for the Neon project (its sign-in, a private `uploads` bucket, realtime); the server uses only the database |

## Commands

App (run from `app/`):

```sh
npm run dev          # builds route data and the tile manifest, then starts Vite
npm test             # Vitest
npm run check        # svelte-check and tsc for the scripts
npm run test:core    # Playwright tests tagged @core (what CI gates the deploy on)
npx playwright test e2e/search.spec.ts   # one feature's spec while working
npm run gen:api      # regenerate src/lib/api/schema.d.ts from ../server/openapi.json
```

Server (run from `server/`, needs JDK 21 and Docker for Testcontainers):

```sh
./mvnw verify
```

Games (run from `games/`):

```sh
npm test             # the rules engine (Vitest)
npm run check        # svelte-check
npm run build        # what the site's deploy runs
```

## Games

`games/` holds Contour Golf, live at https://spoorsny.app/games/contourgolf/. A second game, Which route is this?, is a
package of its own in `games/whichroute/` (its own `npm` scripts and README), live at
https://spoorsny.app/games/whichroute/. A third, Skyline, is a package in `games/skyline/` (naming peaks from a
drawn horizon; its views are generated from the terrain archives and committed), published at
https://spoorsny.app/games/skyline/. `games/README.md` has the rules,
the design choices and how the holes are made: read it before changing the game.

- Games are web only and separate from the app. They share the map archives with `app/` and nothing else:
  game work stays in `games/`.
- They are fun first, and lead people to Spoorsny second. Not a skills test.
- Pins are few and holes are curated, with par from the course setter. Free tracing of paths and contours was
  tried and was repetitive: do not drift back to it.
- Use the app's look: its palette and the system's own typeface in sentence case. No display typeface and no
  all-caps titles.
- Games that need aerial photos or a 3D view are out: the imagery cannot be shipped under its licences.
- `src/content/holes.json` and `public/holes/` are generated but committed. Remaking them (`npm run grid`,
  `npm run holes`) needs the map archives on disk and Python with `numpy`, `pmtiles` and `mapbox-vector-tile`,
  so it is a job for a machine that has them.
- `npm run dev` reads the app's map archives and fonts from `app/static/tiles` and `app/static/fonts`, which
  are git-ignored. On a fresh clone, `VITE_REMOTE_TILES=1` makes the page read the archives from
  tiles.spoorsny.app; the map's label fonts still come from `app/static/fonts`, so labels are missing until
  the app's own `npm run dev` has fetched them. The tests and the build need neither.
- The site's deploy tests, builds and plays the game, then publishes it inside the site. A branch publishes
  nothing.

## Rules that CI enforces

- After any API change, update `server/openapi.json` (`OpenApiSnapshotTest` fails otherwise) and run
  `npm run gen:api` in `app/`. CI fails if the generated client differs from what is committed.
- Every feature needs at least one Playwright test tagged `@core`.
- The full Playwright suite (`npm run test:e2e`) is slow; it runs nightly in the Full tests workflow. Locally,
  run the spec for the feature you changed.

## Deploy

- Pushing to `main` deploys the web build to GitHub Pages (`deploy.yml`) after tests, `check`, `tiles:check` and the
  `@core` browser tests.
- Pushing changes under `server/` to `main` deploys the server to Fly.io (`server-deploy.yml`).
- Map tiles live in Cloudflare R2 behind tiles.spoorsny.app. `npm run tiles:publish` uploads to the live bucket:
  ask before running it.

## Content

- Route text from Mountain Meanders must stay unaltered and attributed. Do not rewrite it.
- Generated folders are git-ignored (`app/static/data/`, `app/static/tiles/`, `app/build*/`, `tools/*/work/`):
  rebuild them, never edit them by hand.
