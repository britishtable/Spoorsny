# Contour Golf

A map-reading game on Spoorsny's real mountains. Each hole is a piece of real ground with a start and a
flag; the player places a few pins, walks the line, and is scored on the time against par. It is a web
page of its own, separate from the app, meant to be fun first and to lead people to Spoorsny second.

It is published with the site, at spoorsny.app/games/contourgolf. See "Putting it on the site" below.

## Run it

```sh
cd games
npm install
npm run dev        # http://localhost:5188, reads the map archives in ../app/static/tiles
npm test           # the rules engine (Vitest)
npm run check      # svelte-check
node tools/smoke.mjs   # with the dev server running: plays holes in a headless browser, pictures in work/shots/
                       # GAME_URL=... plays another copy, SMOKE_QUICK=1 plays only two holes at phone size
```

The dev server needs the app's map archives and fonts on disk (`app/static/tiles`, `app/static/fonts`),
which the app's own `npm run dev` builds or fetches.

## Making the holes

The holes are made ahead of time and shipped as data, so the browser never searches for anything.

```sh
npm run grid       # python: reads the map archives into work/<region>.* (heights and ground), minutes
npm run holes      # every region in turn, then src/content/holes.json and public/holes/*.png
```

`npm run holes` takes a minute or two a region. To make regions side by side, run
`npx tsx tools/generate.ts <region>` once per region at the same time, then
`npx tsx tools/generate.ts --assemble`. `npm run grid` needs Python with `numpy`, `pmtiles` and
`mapbox-vector-tile`.

Everything is seeded: the same map archives give the same holes. `src/content/holes.json` and
`public/holes/` are generated but are meant to be committed, so that building the game does not need
the grids.

## How it is put together

| Path | What |
|---|---|
| `src/engine/golf.ts` | The rules, with no browser in them: walking speed, what stops a walk, following paths, the course setter (`solve`), par and grades. The generator and the page both use it, so a par is always a time the page's own rules can reproduce. |
| `tools/build_grid.py` | Region grids from the terrain and trails archives: a height and a ground byte for every 32 m cell. |
| `tools/generate.ts` | Finds holes at named places, has the setter play them, cuts out each hole's ground. |
| `src/content/` | The holes, courses and daily pool, and their types. |
| `src/lib/` | Loading a hole's ground, the map style, progress in localStorage, share text, the weekly course, challenge addresses, sounds, the contour drawing used for thumbnails. |
| `src/ui/` | Home, scorecard, the hole itself (`Play.svelte`), how to play. |

A hole's ground is one small PNG (`public/holes/<id>.png`): height in red and green (decimetres + 1000),
the ground byte in blue. The page reads it into the same grid the generator solved on.

## The rules, and why

- **Speed** is Tobler's hiking function of slope. Off a path it is cut further on steep ground and by
  land cover (forest slowest, then fynbos, rock, grass). Streams slow you.
- **Stops**: open ground steeper than about 42° (hatched red on the map), rivers, dams, the sea. Paths
  cross all of them. Everything that can stop a walk is drawn before you commit; the line shows a cross
  where it would stop, and Walk it stays off until the line is good. No surprises: the first draft's
  walks died on cliffs nobody could see.
- **Pins are few** (two to five). This is what makes it a puzzle and not tracing: with unlimited points
  the best play is to trace paths and contours, which was the complaint about the first draft.
- **Yellow pins**: a pin near a path snaps to it, and between two pins on paths the walker follows the
  path when that is quicker. So a path costs two pins to use, and the question is where to join and leave.
- **Three kinds of hole**: fastest line; limited energy (distance plus ten times the climb, with a
  budget below what the fastest line spends); two beacons to pass in either order.
- **Par** is the course setter's time plus a tenth. The setter is a search, not a proof: it simplifies
  the best free-drawn line down to the pins allowed and nudges them. Beating it is possible and is an ace.
- **Stars**: three for matching the setter (within 3%), two for par, one for getting there.

## Design choices

- **A daily hole and courses**, not an endless random stream. The daily hole is the same for everyone,
  gives three walks, and shares as a few lines of text with no spoilers. Courses are six holes a region,
  ordered to teach: shortest first, one new rule at a time, the longest last. First steps is three
  short holes with a line of coaching each.
- **A weekly course**: six holes drawn by the week's number (`src/lib/weekly.ts`), the same for everyone,
  going to as many regions as it can, at most three holes of one kind, shortest first. It turns over on
  Monday and keeps scores of its own for the week, so a hole played before starts clean.
- **Challenging a friend**: a walk on any hole but the daily one gives an address that carries its pins
  (`src/lib/challenge.ts`), to a hundredth of a cell. The friend's page walks those pins by the same rules,
  so the time to beat cannot be made up, and shows the line only after the friend has walked. The daily
  hole is left out because an address would hand out more than its three walks.
- **A way out to Spoorsny**: every result links to the flag on Spoorsny's own map
  (`https://spoorsny.app/?place=<name>&kind=<kind>&at=<lat>,<lon>`, which the app reads in
  `app/src/lib/map/place-request.ts`).
- **Every hole is a named place** (from `data/map-names-*.json`), so a hole is "Maclear's Beacon from
  Platteklip", not "hole 4712".
- **The streak is quiet**: it shows from the second day and nothing is lost or shamed when it breaks.
- **Phone first**: the controls sit in a sheet at the bottom, targets are 48 px, pins have a wide grab
  area, and the walk can be skipped. Motion is cut under `prefers-reduced-motion`. Nothing depends on
  colour alone: steep ground is hatched, path pins change fill and outline, stops get a cross and a sentence.
- **Look**: Spoorsny's palette (stone paper, green-black ink, fynbos green, waymark yellow) and its
  type: the system's own face, as in the app. (A condensed display face was tried and the owner
  found it looked generated.) Thumbnails are the hole's
  own contours drawn from its ground.
- **No account, no server.** Progress lives in the browser.

## Putting it on the site

The game is published at https://spoorsny.app/games/contourgolf/ by the site's own deploy
(`.github/workflows/deploy.yml`): after the app is built, the game is tested, built with
`VITE_REMOTE_TILES=1`, played once in a headless browser, and copied into the app's build at
`games/contourgolf/`.

- The build uses relative addresses, so the folder can change; the share text (`src/lib/share.ts`)
  names the address and must change with it.
- With `VITE_REMOTE_TILES=1` the page reads the map archives from tiles.spoorsny.app by the names in
  `app/src/lib/map/tile-regions.json`. Fonts come from `/fonts` on the site it is served from.
- The holes are made from the same archives that list names (checked byte for byte on 2026-12-24). If a
  region's heights are rebuilt, run `npm run grid` and `npx tsx tools/generate.ts --remake`: every hole keeps its
  name, its start and flag, its ground's rectangle and its place in the courses and daily holes, and only the
  heights, the setter's line, par and an energy hole's allowance are made again (done 2026-12-30 for the corrected
  terrain; par fell on every hole, the old ground being rougher than the real one). `npm run holes` instead finds
  the holes afresh: on 2026-12-30 that kept under half of them and changed the daily holes, so it is for new
  regions (`npx tsx tools/generate.ts <region>`), not for ground that has only been corrected.
- Daily hole 1 is 24 December 2026 (`EPOCH` in `src/lib/content.ts`). The first fourteen days are dealt from the five
  regions the game opened with and never change; regions added since join the daily holes after them
  (`SETTLED_DAYS` in `tools/generate.ts`). Adding a region must not change a day already dealt.
- The website's menu ends with a row for the game (`app/e2e/game-link.spec.ts`); the Android app leaves it out.
