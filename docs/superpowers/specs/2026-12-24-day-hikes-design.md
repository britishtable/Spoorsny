# Day hikes: a purpose for the ordinary day walk

Date: 2026-12-24. Asked for by the owner 2026-12-24. Builds on
`2026-12-16-purposes-and-multi-day-design.md` and `2026-12-20-panel-menu-and-overviews-design.md`.

## Intent

The app is driven by what the reader came for, and the most common reason to open it, a walk for the
day, has no purpose of its own. Multi-day hikes, Scrambles and Explore each tune the map and the
list; an ordinary path is only found under "Everything", among all 678 routes. Day hikes is the
fourth purpose: the routes a person can simply walk, with the written guides ahead of the bare
mapped paths, and a way to say how far.

## Decided by the owner (2026-12-24)

- The name is "Day hikes"; the address value is `day-hikes` (`?for=day-hikes`).
- It is listed first, ahead of Multi-day hikes: it is what most people come for.
- Explore keeps its name and stays as it is.
- Scrambles stay in Scrambles. The edge, left to the builder's advice and taken:
  - a route whose guide grade is 1 on its whole range is an ordinary path and is a day hike
    (Platteklip Gorge, Kasteelspoort, Newlands Forest). It still lists under Scrambles at grade 1;
  - a route whose grade reaches 2 or more, "1/2" and "1-2" included, is only a scramble;
  - a multi-day hike is never a day hike.
- Written guides come before bare OpenStreetMap paths.
- **The Hex River legs stay out.** "Keep the hex river legs out of day hikes. Where there are actual
  paths are fine though, like the Waaihoek path to Hoare Hut, or the bridle path to Thomas Hut." So
  one of the app's own routes is a day hike only when its whole line is on mapped paths.

## The design

### Which routes

One rule, `dayHikeGroup` in `app/src/lib/data/purposes.ts`, on the index entry alone. It says which
of the list's three groups a route is in, or that it is no day hike. Read from the top; the first
line that fits decides.

| The route | Day hike |
|---|---|
| carries `multiDay` | no |
| its drawn line is longer than 25 km | no |
| its grade reads as a 1 to 5 range reaching 2 or more, or is a climbing letter ("B") | no |
| known only from OpenStreetMap, rated SAC T3 ("demanding mountain hiking") or harder | no |
| known only from OpenStreetMap, rated T1 or T2 or not rated | yes: **Mapped paths** |
| the app's own, whole line on mapped paths (`basis` is `osm`) | yes: **Written guides** |
| the app's own, any of the line guessed, or a walked line with no mapped path under it | no |
| a guide the guide itself grades 1 throughout, or 0 | yes: **Written guides** |
| a guide with no grade of the guide's own | yes: **Guides with no grade** |

Notes on the rows:

- **OpenStreetMap's SAC rating** only ever takes a mapped path out. It never makes a scramble, and it
  plays no part for a guide's route, where the guide's own grade decides.
- **"0*"**: "Constantia Nek & Bridle Path" is graded "0*: If kept to the jeep track". It is listed
  with the grade-1 guides.
- **No grade of the guide's own** is: the crawl found none (32 guides, `graded: false`), the label is
  not a level ("No Stars", one guide), or the level was read out of the guide's prose and is not the
  guide's label (two guides at "1": Sunset Rocks to Logie Rocks, Circuit of the Ridges). Nobody knows
  how hard these are: "Postern South Face B" and "Fountain Ledges" sit there beside "Back Table" and
  "Devil's Peak contour paths". The guide's text is not parsed to guess, and is not altered.
- **The app's own routes** are told apart by a fact the Hex River network already records for each
  route, `trail.basis` on the route's page: `osm` when every leg is a mapped path, `approximate` or
  `mixed` when any is a guess, `track` when it is a walked line with no mapped path under it. The
  index now carries it as `basis` for the app's own routes. No list of names is kept anywhere.

On the index built today that is 486 of 678 routes: 38 written guides (32 from Mountain Meanders,
6 of the app's own), 413 mapped paths and 35 guides with no grade.

| Region | Day hikes | Written guides | Mapped paths | Guides with no grade |
|---|---|---|---|---|
| Cape Town | 104 | 13 | 72 | 19 |
| Hex River | 14 | 6 | 8 | 0 |
| Cape Winelands | 48 | 9 | 37 | 2 |
| Cederberg | 34 | 3 | 28 | 3 |
| Overberg | 56 | 3 | 50 | 3 |
| Garden Route | 71 | 0 | 70 | 1 |
| Little Karoo | 10 | 2 | 6 | 2 |
| Magaliesberg | 32 | 0 | 32 | 0 |
| Northern Drakensberg | 40 | 0 | 40 | 0 |
| Southern Drakensberg | 24 | 0 | 24 | 0 |
| Mpumalanga Escarpment | 23 | 0 | 23 | 0 |
| Amathole | 3 | 0 | 3 | 0 |
| West Coast | 8 | 1 | 4 | 3 |
| Groot Winterhoek | 10 | 0 | 9 | 1 |
| Golden Gate | 9 | 0 | 9 | 0 |

(A route on a border counts in both regions, so the rows add up to a little over 486.)

What the tightened rule takes out of "everything with no scramble grade":

- 44 mapped paths rated T3 or harder (27 at T3, 7 at T4, 7 at T5, 3 at T6);
- 2 lines over 25 km: "Drakensberg Sentinel - Cathedral" (54.1 km, also T3) and "Mnweni Marathon"
  (31.9 km, unrated). The next longest, "Kogelberg Trail" at 22.9 km, stays;
- 11 of the app's 17 Hex River routes (below).

The app's 17 Hex River routes:

| Route | Line rests on | Day hike |
|---|---|---|
| Zuurberg parking – Pells Hut (the Waaihoek path) | mapped paths | yes |
| Pells Hut – Waaihoek Peak (past Hoare Hut) | mapped paths | yes |
| Fairy Glen – Thomas Hut (the bridle path) | mapped paths | yes |
| Ski Hut – Matroosberg | mapped paths | yes |
| Matroosberg – Tweespruit | mapped paths | yes |
| Kweperfontein road – The Alder Ring (Adderley Street) | mapped paths | yes |
| Pells Hut – Perry Refuge | part mapped, part walked line | no |
| Eselfontein – Milner Vlakte | part mapped, part guessed | no |
| Perry Refuge – Sentinel Peak | guessed | no |
| Sentinel Peak – Buffelshoekpiek | guessed | no |
| Milner Vlakte – Milner Peak | guessed | no |
| Milner Vlakte – Buffelshoekpiek (via the Shale Peaks) | guessed | no |
| Adderley Street dam – Milner Vlakte | guessed | no |
| Perry Refuge – Adderley Street | guessed | no |
| Perry Refuge – Pulpit Nek (via Mount Brodie) | walked line, no mapped path | no |
| Pulpit Nek – Thomas Hut (via Fonteintjiesberg) | walked line, no mapped path | no |
| Hoare Hut – Mostertshoek Twins | walked line, no mapped path | no |

### The list

Three groups under small headings, in the style of Explore's kinds, so the order explains itself:

1. **Written guides**: the guides graded 1 (or 0), and the app's own routes on mapped paths.
2. **Mapped paths**: routes known only from OpenStreetMap.
3. **Guides with no grade**, last, with one quiet line under the heading: "The guide gives these no
   grade, so how hard they are is not known. Read the guide before choosing one."

A group with nothing in it has no heading. A row is the ordinary route row with one line under the
title: the measured length ("3.4 km") where the route has a line. The grade or SAC rating stays at
the row's end as in every other list.

### Length

The index gains `distanceM`: the drawn line's measured length, the same figure the route's page gives
(the default plan's, `lineStats.distanceM`). It is absent for a route with no line and for a
multi-day hike. `time` and `heightGain` are the guide's prose ("2-3 hrs up , 1-2 down depending on
route") and are not parsed.

The control is four buttons in the style of Scrambles' grades, under the words "Line length"; the
pressed ones are a range. They toggle as the grades do, but for the first press: with every length
shown, pressing a button asks for that length alone.

| Button | Line length | Day hikes today | of them written guides | guides with no grade |
|---|---|---|---|---|
| Under 2 km | less than 2 km | 193 | 1 | 1 |
| 2–5 km | 2 km up to 5 | 152 | 20 | 3 |
| 5–10 km | 5 km up to 10 | 75 | 5 | 3 |
| Over 10 km | 10 km up to the 25 km limit | 29 | 3 | 0 |

In the address it reads in kilometres: `?for=day-hikes&km=2-10`, `km=10-` for over 10, `km=0-2` for
under 2; nothing when every button is pressed. A value that is not a run of these bands is ignored.

37 day hikes, all Mountain Meanders guides, have no line and so no measured length (9 written
guides, 28 guides with no grade). With every button pressed they are listed. With the range narrowed
they are left out, whichever group they are in, and a line under the buttons says so: "21 routes
here have no measured length and are not shown."

### The map

Day hikes changes nothing on the base map: landmarks stay as the reader has them (`landmarks: null`,
as Scrambles). Its routes pin and draw as any purpose's or filter's matches do; routes that are not
day hikes lose their pins and lines, as under Scrambles. Everything it leaves out is still under
Everything and in search.

### Everywhere purposes are listed

The picker, the cards at the top of the panel, the counts, the chip on the map, the offer of another
region and the address all read `PURPOSES` and gain Day hikes by its entry there. The cards gain a
fourth (icon, short name "Day hikes", "n routes"). Where a region has all four, they sit two by two,
each with its icon beside its words; with three or fewer they are as before.

### Words

- Picker: "Day hikes" / "Walks and paths for a day out, by how far you want".
- Nothing in the region or area: "No day hikes in Cape Town yet."
- Nothing at the length chosen: "No day hikes of this length in Cape Town."
- Elsewhere: the shared offer, "See the 41 in Cederberg", only when the open region has none at all.

## Builder's calls, for the owner to check

1. **The length is the line's, not the outing's.** A path up a mountain is drawn one way, so
   Platteklip Gorge reads 2.1 km though the day is that up and down again. The app has no honest way
   to know which routes are walked back along themselves (five routes say their shape), so the
   control says "Line length" and the row gives the same figure as the route's page. Doubling it for
   some routes would be a guess.
2. **Bands from the data, at round numbers.** Half of all measured day hikes are under about 2.4 km
   (the OpenStreetMap paths are short) while the guides' median is about 4 km. 2, 5 and 10 km split
   the set 193 / 152 / 75 / 29.
3. **Routes with no measured length are left out when the range is narrowed**, and counted in one
   line. Listing them in every band would make each band's promise false.
4. **`distanceM` and `basis` join the route index** (about 10 KB together). The index carried
   neither before; `basis` is only on the app's own routes.
5. **Order inside a group.** Guides, graded or not: those drawn on the map first (they have a line
   to follow, a length and a profile), then by name. Mapped paths: by name. No ranking by popularity
   or taste, as the purposes design rules.
6. **A grade read out of the guide's prose counts as no grade** for the two guides where it reads
   "1". Where it reads 2 or more the route stays a scramble, as it is in Scrambles today.
7. **A lettered climbing grade is not a day hike.** One route has one (Tafelberg Gully Route, "B").
   It is not in Scrambles either, so it is found under Everything and by search only.
8. **"Pells Hut – Perry Refuge" is out** though both its legs are real ground: one is a mapped path,
   the other the walked line of the traverse, which has no mapped path under it. The owner's rule is
   the whole line on mapped paths.
9. **The base map's landmarks are left alone.** A day walker wants the parking, water, viewpoints and
   picnic sites; nothing is quieted.
10. **No Day hikes entries in page titles, descriptions or the sitemap.** Findability gives none to
    the other three purposes either: a purpose is in the query string, which a prerendered page cannot
    read, and the sitemap lists pages, not queries. The home page's description already speaks of
    hiking trails.
11. **The first press of a length chooses it alone.** A grade button pressed at the end of the full
    range takes that grade away (1 pressed leaves 2 to 5). For lengths that reads backwards: someone
    pressing "Under 2 km" wants the short ones. After the first press the buttons stretch and shrink
    the range as the grades do.
12. **Four cards go two by two.** A fourth card did not fit a phone's row ("Scrambles" was cut) and
    sat alone under three beside the map. Regions with all four (the Cederberg, the Winelands and
    others) now show a lower, wider card; Cape Town, with no multi-day hike, keeps three across.
13. **No overview yet.** With no overview the purpose opens straight on its list, which the panel
    already allows.

## Non-goals

- Overview text for Day hikes. "Day hikes overviews per region" is later content work, under the
  overview text rules (cited pages read in full, the owner reads each before it goes live).
- Grading the 35 guides with no grade. That is reading each guide's page, not building.
- Filtering by time or climb: the guide's time and height gain are prose, and a time worked out from
  the line is an estimate the route's page gives only when no source publishes one.
- Loop, out-and-back or one-way as a filter: too few routes say.
- Ranking, "popular" or "recommended" walks.
- Any change to Multi-day hikes, Scrambles, Explore or Everything.
