# Which route is this?

A game on Spoorsny's real routes. The player sees the elevation profile of one walk and a map with four
lines on it, and picks the line the profile belongs to. Every answer names the route and links to its page
on Spoorsny. Like Contour Golf it is a web page of its own, separate from the app, meant to be fun first
and to lead people to Spoorsny second.

It is made to be published at spoorsny.app/games/whichroute/. See "Putting it on the site" below.

![A profile to place](docs/question.png) ![Trying a line on](docs/trying.png) ![The answer](docs/answer.png) ![The score](docs/result.png)

## Run it

```sh
cd games/whichroute
npm install
npm run dev        # http://localhost:5198, reads the map archives in ../../app/static/tiles
npm test           # the rules, and every round that ships held to them (Vitest)
npm run check      # svelte-check
node tools/smoke.mjs   # with the dev server running: plays a whole round in a headless browser, pictures in work/shots/
                       # GAME_URL=... plays another copy, SMOKE_QUICK=1 plays at phone size only,
                       # SMOKE_NO_MAP=1 blocks the map archives and fonts
```

The dev server needs the app's map archives and fonts on disk (`app/static/tiles`, `app/static/fonts`), or
`VITE_REMOTE_TILES=1` to read the archives from tiles.spoorsny.app. With neither, the game still plays: the
lines, letters, arrows and scale are drawn on plain paper, and a sentence says the map did not load. The
smoke test borrows Playwright from the app's install.

## Making the rounds

The rounds are made ahead of time and shipped as data, so the browser never searches for anything.

```sh
(cd ../../app && npm ci && npm run build:data)   # the app's own list of routes, from data/
npm run rounds     # under a minute: src/content/questions.json and public/lines/<region>.json
```

Everything is seeded: the same data gives the same rounds. Both outputs are generated but are meant to be
committed. A question's id is made from its four routes, so a phone's practice progress survives a remake
wherever a set stayed the same. A remake does change which round belongs to which day.

**Where the routes come from.** The generator reads the list the app's build makes, not only
`data/route-lines.geojson`. That file holds the guide's routes, nearly all of them near Cape Town; the app's
list adds the routes on OpenStreetMap and Spoorsny's own, all with pages. The days of multi-day hikes
(`data/multi-day-*.geojson`) are candidates too, and their link opens the hike.

**The figures are the app's.** The generator imports the app's code for joining a route's pieces
(`app/src/lib/data/plan.ts`) and for distance, climb and profile (`app/src/lib/map/profile.ts`), and stops if
a route's distance or climb is not what the app's build says.

**Left out**: lines under 1.5 km or over 25 km, less than 80 m from lowest to highest, drawn in pieces or with
a gap, approximate, going back over themselves for more than a quarter of the way, or leaving their region's map.

## What makes a set of four fair

`unfair` in `src/engine/rules.ts` says; the generator obeys it and a test holds every shipped round to it.

- **No shared path.** No two lines run within 60 m of each other for more than a quarter of either.
- **No near twins.** The answer's profile must differ from each rival's, by length and by heights, by more
  than a careful reader needs (`apart`).
- **Starts can be told apart**, with room for their letters on a small phone, and no line is a speck.
- **The map is close enough to read**: no more than 44 m of ground to a pixel on a small phone.

**How hard** is how near the two closest rivals come to the answer. A day goes from level 1 (four very
different walks) to level 5 (much the same length and climb).

**There and back.** The app counts some routes there and back. Their line is drawn once, so the game shows
the way out only, and the answer gives the app's figures for the whole walk and says so. A profile there and
back would be a mirror of itself, which gives the answer away. **Loops** start and end in one place, so every
line carries arrows.

## The rules, and why

- **Two picks.** Two points for the first, one for the second. A wrong first pick is a reason to look again,
  and looking again is the game.
- **Try it on.** With a line picked, sliding along the profile walks a marker along that line at the same
  distance, before answering. It gives nothing away that the map does not, and it is the best way to learn to
  read a profile.
- **The answer** lights the line, walks it once along line and profile together, and names the route with its
  distance and climb. The other three are named and linked too.
- **Daily round**: five profiles, the same for everyone, from at least three regions. There are 60 rounds, then
  they start again. An answer rests at least 28 days.
- **Practice**: by region, or anywhere, easy first, for the regions with six or more sets. It never uses a set
  from the daily rounds.
- **The streak is quiet**: it shows from the second day and nothing is lost or shamed when it breaks.

## Design choices

- **Look**: Contour Golf's, which is the app's: its palette and the system's own typeface in sentence case.
- **Four ways to tell a line**: colour, dash, letter and place. The colours were checked against each other for
  the common kinds of colour blindness.
- **Phone first**: everything to press is at the bottom, 48 px or taller. The map's letters can be tapped too.
  Under `prefers-reduced-motion` the marker does not walk by itself and the map does not glide.
- **Titles only.** Route titles are as the app shows them. Routes from Mountain Meanders are credited, with a
  link to their page and the licence (CC BY-SA 2.5 ZA), when they are the answer and on the day's result.
- **No account, no server.** Progress lives in the browser.

## How it is put together

| Path | What |
|---|---|
| `src/engine/rules.ts` | The rules, with no browser in them: scoring, days, streak, practice order, fairness, difficulty. |
| `tools/generate.ts` | Finds the fair sets and makes the days and the practice lists. |
| `src/content/` | The questions, days and practice lists, and their types. |
| `public/lines/` | Each region's lines, fetched when a question needs them: place, distance and height in one list. |
| `src/lib/` | Loading, the map style, progress in localStorage, share text, sounds. |
| `src/ui/` | Home, a question (`Play.svelte`), the profile, the result, how to play. |

## Putting it on the site

Not wired yet. Like Contour Golf (`.github/workflows/deploy.yml`), after the app is built:

```sh
cd games/whichroute
npm ci && npm test && npm run check
VITE_REMOTE_TILES=1 npm run build
node tools/serve-published.mjs &     # http://localhost:5199/games/whichroute/
GAME_URL=http://localhost:5199/games/whichroute/ SMOKE_QUICK=1 node tools/smoke.mjs
cp -r dist ../../app/build/games/whichroute
```

- `npm run check` reads the generator, which imports the app's code, so the app's install must be there.
- The build uses relative addresses. The share text (`src/lib/share.ts`) names the address and must change with it.
- The map archives are read from tiles.spoorsny.app by the names in `app/src/lib/map/tile-regions.json`, and
  fonts from `/fonts` on the site.
- Round 1 is 30 December 2026 (`EPOCH` in `src/engine/rules.ts`): move it to the day the game goes out.
- If routes are redrawn, renamed or retired, make the rounds again.
