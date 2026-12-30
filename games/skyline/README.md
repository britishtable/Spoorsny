# Skyline

A mountain skyline, drawn in pen as it is seen from a real lookout, with one summit marked: which peak is
that? A daily round of five and practice by region. Like Contour Golf it is a web page of its own, separate
from the app, meant to be fun first and to lead people to Spoorsny second.

It is to be published at spoorsny.app/games/skyline. See "Putting it on the site" below.

The views committed are of real ground: 80 of them in seven regions (Hex River, Cape Winelands, Cederberg,
Overberg, Garden Route, Little Karoo, Groot Winterhoek), made on 30 December 2026.

Two things keep the rest out for now:

- **Both Drakensbergs and Golden Gate are left out.** The terrain archives are wrong where the ground passes
  about 3 107 m: the tiling in `tools/tiles/build-terrain.sh` blends the encoded bytes, which near that height
  decode to walls thousands of metres high. `tools/generate.ts` leaves out any region that reaches it. Rebuild
  those archives, take that check out, and make their views.
- **Cape Town and twelve other regions have no views.** A view is kept only where the horizon is certain, and
  near a region's edge it is not: a mountain outside the archive could stand on it. Cape Town's box is small,
  so almost nothing passes. Heights for the ground round each region would fix that.

## Run it

```sh
cd games/skyline
npm install
npm run dev        # http://localhost:5190; needs no map archives and no fonts
npm test           # geometry, picker, rules, and every committed view (Vitest, about a minute)
npm run check      # svelte-check
npm run build
node tools/smoke.mjs   # with the dev server running: plays a round at three sizes, pictures in work/shots/
                       # GAME_URL=... plays another copy, SMOKE_QUICK=1 plays only one phone size
```

Restart `npm run dev` after making views: Vite does not notice files that come and go in `public/`.

## Making the views

```sh
npm run heights    # fetches each region's terrain archive (or uses app/static/tiles), checks its sha256
npm run views      # chooses and draws every region's views, then writes the list
```

Both take region names: `npm run heights -- cape-town && npm run views -- cape-town`. Allow a minute or more
a region. To make several side by side, run `npm run views -- --no-list <region>` for each and then
`npm run views -- --list`. `npm run views:sample` puts the made-up island back.

Then look through them at `#/all` (or `#/all/cape-town`): every drawing with its answers and its map. That
page is not linked from the game.

Everything is seeded: the same archives and names give the same views. `src/content/views.json` and
`public/views/` are generated but committed, so that building needs no heights.

## How it is put together

| Path | What |
|---|---|
| `src/engine/rules.ts` | The rules, with no browser in them: the day's five, points, streak, share text, links. |
| `tools/lib/sight.ts` | What can be seen from where: the earth's curve, refraction, eye height, line of sight. |
| `tools/lib/ground.ts`, `terrain.ts`, `coast.ts` | Heights as a grid; reading them from the archives; what may lie past their edge. |
| `tools/lib/sketch.ts` | Turns what is seen into ridge lines, pen strokes and water. |
| `tools/lib/pick.ts` | Chooses lookouts, peaks and frames, and `audit`s each finished view. |
| `tools/lib/truths.ts` | What people who have stood there know, checked before a region is written. |
| `tools/lib/sampleland.ts` | The made-up island. |
| `src/lib/draw.ts` | The pen: draws a view, lays out the names, draws the small map. |
| `src/ui/` | Home, a round, a question, the result, how to play. |

A view is one small file (`public/views/<id>.json`, about 20 KB): lines as numbers, the peaks on them, the
answers and a 72 by 72 square of heights for the map. The page loads one at a time.

## The geometry, and why an answer can be trusted

- **Curve and refraction**: light runs straight over an earth of radius R / (1 - 0.13), the usual daytime
  figure. The eye is 1.7 m above the ground.
- **A peak is asked about only if** nothing stands in front of its summit; the line of sight clears nearer
  ground by 8 m, so a small error in the heights cannot turn it round; the ground drops out of sight behind it, so it is on a line of the drawing; the line falls away
  on both sides of it; no other named summit in sight is within 1.6° of it; and a second, separately
  written test of the same sight line agrees.
- **Names**: a peak is left out if its name occurs twice in the region, if it is on a slope and not a
  summit, if its listed height is not what the ground says, or if it is a buttress, needle or the like.
- **The edge of the data**: an archive ends at its region's box. A piece of horizon is used only if nothing
  past the edge could stand above it: open sea is level, and any other ground is taken to be as high as the
  highest in that part of the country (`coast.ts`). This loses views across False Bay, and keeps false
  skylines out.
- **The mark** is checked on the finished drawing: it must lie on a drawn ridge at the right distance.
- Trees and buildings are not in it. The heights are 30 m cells, so ground within 300 m is drawn lightly.

## The rules, and why

- **Two points for a right answer, one with help.** The map always shows where you stand, which way you
  look and four triangles. "Name them on the map" puts the names to the triangles: then anyone can work it
  out by matching left and right, near and far. So nobody is stuck, and knowing the mountain still pays.
- **The wrong names lie on other bearings** than the answer (5° or more), so the map always settles it.
- **The third and the fifth question are turned round**: the peak is named and the player picks its summit,
  by a tap on the drawing or a letter button. A tap anywhere takes the nearest letter.
- **Easy first**: views are put in order by how often the guide's own text names the peak, how far off it is
  and how well it stands out, and cut in three.
- **One try each.** A round left half way is taken up where it was.

## Design choices

- **The drawing is the game.** Near ridges in strong ink, far ones thin; strokes run down the slopes away
  from the light, following the real fall of the ground. No fills, no shading, no imagery, no 3D.
- **The view is chosen to fit a phone held upright**: 40° to 62° wide, nothing to pan. Real skylines are flat,
  so heights are drawn up to 2.4 times too tall, and the answer says by how much.
- **The map is drawn from the view's own heights**, so it needs no archives, fonts or MapLibre, and the page
  is about 30 KB of script.
- **Links**: the app has addresses for the guide's areas (`/?area=<id>`) and for routes, but none for a
  single peak. A peak in or within a kilometre of an area opens that area; any other opens the front page.
- **The streak is quiet**: shown from the second day, and nothing is lost or shamed when it breaks.
- **Look**: Spoorsny's palette and the system's own typeface in sentence case. Buttons are 48 px or more, nothing depends on colour
  alone, motion is cut under `prefers-reduced-motion`.
- **No account, no server.** Progress lives in the browser.

## Putting it on the site

- `npm run ready` fails while the views are samples: run it in the deploy, before the build.
- The build uses relative addresses. The share text (`ADDRESS` in `src/engine/rules.ts`) names
  spoorsny.app/games/skyline and must change with it.
- Round 1 is 30 December 2026 (`EPOCH` in `src/engine/rules.ts`): set it to the day the game goes live.
- Contour Golf's `tsconfig.json` and `vite.config.ts` do not reach into this folder today, since they take in only
  `src` and `tools`.
- If a region's maps are rebuilt, make its views again.
