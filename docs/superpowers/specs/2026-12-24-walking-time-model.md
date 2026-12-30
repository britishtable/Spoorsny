# How long a walk takes: a model for South African ground

Date: 2026-12-24. Approved by the owner 2026-12-24 ("start the turn back by stopgap and
walking-time model"). On the branch `walking-time`, not pushed.

## Changed 2026-12-30

The route page and card now show the fair time, not the lengthened one, as one figure: "About 6 h (estimate)".

- **Typical** (`typicalS`): 17.5 minutes a km + 9.6 per 100 m of (climb + half the way down) × 1.25 for each grade.
- **To allow** (`walkS`), for the time left on the way and a hiker's own pace: typical × 1.2.
- **To be safe** (`cautiousS`), for turning back before dark: typical × 1.5, an ungraded route as grade 3. Both are
  what they were before, to within 0.2%, and never shorter.

Predicted over stated time for 67 whole days (whole walks, and a guide's way up with its way down), from 118 times:
the 114 below, held-out routes included, and four found since (`app/scripts/walking-time/more-times.json`).

| | Middle | 10th to 90th percentile |
|---|---|---|
| Naismith | 0.50 | 0.38 to 0.71 |
| Naismith with Langmuir | 0.54 | 0.40 to 0.76 |
| Tobler | 0.63 | 0.39 to 1.03 |
| **Typical** | **1.00** | 0.71 to 1.25 |
| To allow (shown until now) | 1.20 | 0.85 to 1.50 |
| To be safe | 1.53 | 1.07 to 1.87 |

`app/scripts/walking-time/calibrate.ts` prints this and the worst misses; `calibrate.test.ts` holds the model to it.
The rest of this page is as written on 2026-12-24.

## In short

The app timed walks by Naismith's rule, which comes out at about half the time South African guides
give. It now uses a rule fitted to published times here. On routes the fitting never saw, the
average miss going up falls from 43% to 33%, and the share of times that come out too short from
100% to 24%.

**The target, an average miss of 15%, is not reached.** Two things keep it away: the published
times are too few and too coarse for it (see "What limits it"), and the estimate is lengthened on
purpose, because too long is safe and too short is not.

## The data

`tools/walking-time/truth.json` holds 114 published times on 72 routes, each with the source's words
and the stretch of the drawn line it covers: 51 up, 41 down and 22 whole walks. Another 37 times are
listed as left out, with the reason. A time is used only when its source says which stretch and
direction it covers, any distance it gives is within 15% of the line's, and any height gain it gives
is not a third more than the line's.

- Only 8 of the 41 ways down are for the same way as the climb. The other 33 are "depending on
  route": often another, easier path. They are scored apart and count for a third in the fitting.
- 98 of the 114 are for Mountain Meanders routes: Table Mountain, the Peninsula and nearby. The other
  16 are for mapped paths, no more than two in any one area away from Cape Town and the Winelands.
- Of the 48 routes in the earlier study, six are not used as times up. The line of each covers a
  different stretch from the time: Pimple Traverse, Dark Gorge, Kalk Bay Kam, Traverse of the Gods,
  Swartboskam and the Panorama Route. The Panorama Route is used as a whole walk.
- Times are the middle of the stated range and include stops, as guide times do.

## The split

A third of the routes, 24, were held out with a fixed seed (20261224) before any fitting, in
proportion by grade and by kind of time (`held-out.json`). Every time of a held-out route is held
out with it. The model, its margins and its form were chosen on the other 48 routes only.

One thing blunts this. The stopgap's check scored all 48 study routes, held-out ones among them,
with Naismith and with the stopgap's own factors. Those factors were set from training routes, and
the model was not scored that way.

## The model

    minutes = 21 a km + 11.5 per 100 m of (climb + half the way down) × 1.25 for each grade

- **Grade** is the guide's 0 to 5, the harder end of a range. Without one, OpenStreetMap's SAC scale:
  T1 and T2 count as 1, T3 as 2, up to T6 as 5. With neither, 2, and the note says it is less sure.
- **Three numbers are fitted**: 17.4 min a km, 9.6 min per 100 m and × 1.25 a grade. That is the
  middle, too short as often as too long. The first two are then lengthened by a fifth.
- **Half the way down** was chosen, not fitted. A third scored the same on climbs and closer on the
  ways down (38% against 44% for the very way), but half errs longer.
- **To be safe**, for "Turn back by", "Finish about" and "Back at the start about", it is a quarter
  longer again, and an ungraded route counts as grade 3.
- **A hiker's own pace** multiplies it. Pace may lengthen a safe time and never shortens one.

Tried on the training routes and no better: speed by slope, as Tobler does (23% up against 19%);
extra time for ground steeper than 60%; a constant; grade slowing the level walking too.

## Results

Average miss as a share of the true time, then how many came out shorter than it.

**Held out, scored once** (`held-out-runs.txt`). Nothing was changed afterwards.

| | Times | Naismith | Tobler | Spoorsny | To be safe |
|---|---|---|---|---|---|
| Up | 17 | 43%, 100% short | 38%, 88% | **33%, 24%** | 59%, 12% |
| Whole walks | 8 | 39%, 100% | 39%, 100% | **29%, 13%** | 59%, 13% |
| Down, this very way | 2 | 67%, 100% | 46%, 50% | **40%, 50%** | 53%, 0% |
| Down, "depending on route" | 11 | 47%, 91% | 27%, 45% | **92%, 18%** | 130%, 18% |

**Training, cross-validated**: each route scored by a fit made without it. Naismith and Tobler are
not fitted, so theirs are plain scores.

| | Times | Naismith | Tobler | Spoorsny | Before lengthening |
|---|---|---|---|---|---|
| Up | 34 | 46%, 97% short | 38%, 82% | **23%, 32%** | 20%, 71% |
| Whole walks | 14 | 41%, 93% | 44%, 93% | **30%, 36%** | 24%, 64% |
| Down, this very way | 6 | 58%, 83% | 37%, 67% | **54%, 50%** | 45%, 50% |
| Down, "depending on route" | 22 | 63%, 100% | 31%, 68% | **42%, 14%** | 28%, 36% |

- Up, held out does worse than cross-validation (33% against 23%). Take the held-out figure.
- **Down, Tobler has the smaller average miss** on every set but the two held-out times for the very
  way. It is also short far more often. The model stays long there on purpose.
- It is not "never early": about one held-out climb in four still takes longer than the estimate,
  and one in eight longer than the safe time. The worst is Redhill, direct from the sea, 40% short
  (25% for the safe time).

## What limits it

- Guide times are rounded to the hour or half hour and often span a factor of two or three
  (Platteklip Gorge is "1-3 hours up"). Every form tried levelled out near 20% on climbs, even
  before lengthening.
- A time also depends on the party, its stops and any ropes, which the sources rarely spell out.

## Where it is weak

- **Ungraded routes.** 383 routes show an estimate, and 303 of them have neither grade nor SAC scale.
  Only 8 training times are for such routes. Flat town greenbelts will read long.
- **The Drakensberg and everywhere outside the Western Cape**: 4 of the 114 times. Treat it as
  untested there.
- **Scrambles.** Grade 5 has two training climbs, both about a fifth short. Roped pitches are not
  allowed for.
- **The way down**: eight times for the very way walked, two of them held out.
- **Easy tourist paths**: the one grade 0 training route comes out at about twice its time.

## What would improve it

Recorded hikes, above all: real times, over a known line, up and down apart. To score a folder:

    npm run walking-time -- --recorded <dir>

The folder holds GPX files with a time on each point. It may hold `routes.json`, giving the grade of
the route walked:

    { "<file>.gpx": { "grade": "3", "difficulty": "Mountain hiking (SAC T2)" } }

Each hike is scored over its own track, against the whole time out and against the time moving. Keep
the folder out of the repo. It has been tried on a made-up track only.

After that: times from managing bodies for the Drakensberg, Magaliesberg and Garden Route, and a
grade for more of the mapped paths.

`npm run walking-time` scores the training routes. `scripts/walking-time/fit.ts` makes the fit again.

## In the app

- The estimate on the route page and card, the time left and arrival on a day's walk, the time to a
  point, and the turn-back and finish times all use it. An estimate still never stands beside a
  time from a source, and turn-back times stay free.
- `lineStats` in the built route data now carries the descent.

## Left for the owner

- **The estimate's note**: "Estimated for the line as drawn, with the usual stops: about 20 minutes a
  km, and more for climbs, ways down and rough ground. No source gives a time for this route." For an
  ungraded route it adds "Nothing says how rough it is, so it could take much longer."
- **Contour Golf** (`games/src/engine/golf.ts`) sets par from Tobler's speeds. Using this model would
  change the setter's line and par on every hole, so holes already played would score differently.
- **The network tool** (`tools/network/build_network.py`, `least_time`) finds unmapped legs by
  Tobler's time. Another rule could move those drawn lines and their distances.
- **The hike summary** still says "Pace 1.1× Naismith". Saved summaries hold that figure, so changing
  it means changing what they mean.
