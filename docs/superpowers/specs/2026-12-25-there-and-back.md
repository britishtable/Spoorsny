# There and back: the figures of a walk whose line is only the way out

Date: 2026-12-25. Agreed by the owner the same day. On the branch `there-and-back`, not pushed.

## In short

Many routes are drawn as one line to a waterfall, a summit or a cave, and are walked back the same
way. The card gave the line's own length and time as if they were the walk's. A route marked as
there and back now gives the whole walk everywhere: "5.4 km there and back".

## In the data

- `data/route-shapes.json` marks the route `"out-and-back"`, the name the app already had.
- Its `because` says, route by route, what shows it. The build refuses a route without a reason.
- The build also refuses one whose line is in pieces, which is a multi-day hike or has no line, which
  has a way out of its own, or whose line comes back to its start (that line is already the whole walk).
- A route with no entry is unchanged. Hiking mode still offers "Back the same way" for it, but its
  figures stay the line's: that a line is open does not show that it is walked both ways.

## What each place shows

`wholeWalk` (`app/src/lib/data/whole-walk.ts`) is the one place the figures are worked out.

| Figure | For the whole walk |
|---|---|
| Distance | twice the line, followed by "there and back" |
| Climb and descent | each is the line's climb plus its descent |
| Time | the walking-time model on those figures, which is the way out plus the way back. No time past 25 km or 10 hours of the whole walk |
| A guide's own time or height gain | as the guide gives it, never doubled |

- **Card and route page**: the Distance chip says "there and back", so there is no Shape chip. The
  route page's plan gives the whole walk in its totals. Its rows and the profile are one way of it,
  and it says so.
- **Day hikes, lists and area pages**: the index's `distanceM` is the whole walk, so the length
  bands and the 25 km limit work on it. A 4 km line that is an 8 km walk is in 5–10 km.
- **Page titles and descriptions**: the whole walk.
- **Search** shows no distance, so nothing changes there.
- **Hiking mode**: the line is walked once out and the far end is the turnaround. Progress, "Turn back
  by", the hike summary and the shared picture already worked so for "Back the same way", which is
  chosen for these routes.
- `lineStats` stays the measure of the line itself.

## A published length

`data/route-lengths.json` holds the length of the whole walk, for lines in pieces only. It is shown
as it is and never doubled. As the build refuses there and back for a line in pieces, no route can
have both.

## Which routes

`app/scripts/there-and-back.ts` lists candidates with their evidence and changes nothing. It needs
each region's OpenStreetMap ways, because an end is only a dead end if every mapped way is known.

A route is marked when either holds:

1. Its source says it is walked there and back, and twice the line is within about a quarter of the
   source's figure, or the source's start and end are the line's own.
2. Its line ends at a named place from which no other way is mapped, its other end joins the mapped
   ways, and no source shows the line is part of a longer walk.

Anything less is left for the owner. A dead end with nothing named at it may only be where the
mapping stops.
