# Day hikes: a purpose for the ordinary day walk

Date: 2026-12-24. Asked for by the owner 2026-12-24. Builds on
`2026-12-16-purposes-and-multi-day-design.md` and `2026-12-20-panel-menu-and-overviews-design.md`.

## Intent

The app is driven by what the reader came for, and the most common reason to open it, a walk for the
day, has no purpose of its own. Multi-day hikes, Scrambles and Explore each tune the map and the
list; an ordinary path is only found under "Everything", among all 668 routes. Day hikes is the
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
  - a route with no scramble grade is a day hike;
  - a multi-day hike is never a day hike.
- Written guides come before bare OpenStreetMap paths.

## The design

### Which routes

One rule, `isDayHike` in `app/src/lib/data/purposes.ts`, on the index entry alone:

| The route | Day hike |
|---|---|
| carries `multiDay` | no |
| guide grade reads as a 1 to 5 range, top of the range 1 | yes |
| guide grade reads as a 1 to 5 range, top of the range 2 or more | no |
| guide grade is a climbing letter ("B") | no |
| no grade, or a grade that is not a level ("0*", "No Stars") | yes |

OpenStreetMap's SAC rating plays no part, as it plays none in Scrambles.

On the index built today that is 533 of 668 routes: 67 Mountain Meanders guides (33 of them grade 1),
17 of the app's own routes and 449 OpenStreetMap paths. By region, with the written guides in
brackets: Cape Town 124 (32), Hex River 25 (17), Cape Winelands 54 (11), Cederberg 34 (6), Overberg
59 (6), Garden Route 72 (1), Little Karoo 11 (4), Magaliesberg 33 (0), Northern Drakensberg 48 (0),
Southern Drakensberg 27 (0), Mpumalanga Escarpment 24 (0), Amathole 3 (0), West Coast 8 (4), Groot
Winterhoek 11 (1). (A route on a border counts in both regions.)

### The list

Two groups under small headings, in the style of Explore's kinds, so the order explains itself:

1. **Written guides**: every route whose source is not OpenStreetMap.
2. **Mapped paths**: routes known only from OpenStreetMap.

A group with nothing in it has no heading. A row is the ordinary route row with one line under the
title: the measured length ("3.4 km") where the route has a line. The grade or SAC rating stays at
the row's end as in every other list.

### Length

The index gains one number, `distanceM`: the drawn line's measured length, the same figure the route's
page gives (the default plan's, `lineStats.distanceM`). It is absent for a route with no line and for
a multi-day hike. `time` and `heightGain` are the guide's prose ("2-3 hrs up , 1-2 down depending on
route") and are not parsed.

The control is four buttons in the style of Scrambles' grades, under the words "Line length"; the
pressed ones are a range. They toggle as the grades do, but for the first press: with every length
shown, pressing a button asks for that length alone.

| Button | Line length | Day hikes today |
|---|---|---|
| Under 2 km | less than 2 km | 216 |
| 2–5 km | 2 km up to 5 | 167 |
| 5–10 km | 5 km up to 10 | 82 |
| Over 10 km | 10 km and more | 31 |

In the address it reads in kilometres: `?for=day-hikes&km=2-10`, `km=10-` for over 10, `km=0-2` for
under 2; nothing when every button is pressed. A value that is not a run of these bands is ignored.

37 day hikes, all Mountain Meanders guides, have no line and so no measured length. With every
button pressed they are listed. With the range narrowed they are left out, and a line under the
buttons says so: "21 routes here have no measured length and are not shown."

### The map

Day hikes changes nothing on the base map: landmarks stay as the reader has them (`landmarks: null`,
as Scrambles). Its routes pin and draw as any purpose's or filter's matches do; routes that are not
day hikes lose their pins and lines, as under Scrambles.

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
   Platteklip Gorge reads 2–3 km though the day is that up and down again. The app has no honest way
   to know which routes are walked back along themselves (five routes say their shape), so the
   control says "Line length" and the row gives the same figure as the route's page. Doubling it for
   some routes would be a guess.
2. **Bands from the data, at round numbers.** Half of all measured day hikes are under 2.4 km (the
   OpenStreetMap paths are short: median 2.1 km) while the guides' median is about 4 km. 2, 5 and 10
   km split the set 216 / 167 / 82 / 31, and each band has guides in it (3 / 27 / 14 / 3).
3. **Routes with no measured length are left out when the range is narrowed**, and counted in one
   line. Listing them in every band would make each band's promise false.
4. **`distanceM` joins the route index** (about 10 KB). The index did not carry a length before.
5. **Order inside a group.** Written guides: those drawn on the map first (they have a line to
   follow, a length and a profile), then by name. Mapped paths: by name. No ranking by popularity or
   taste, as the purposes design rules.
6. **The app's own routes count as written guides** (the 17 are all in the Hex River: hut-to-hut legs
   such as "Pells Hut – Waaihoek Peak"). Several are long, remote and partly approximate. They are
   listed because the rule lists them; whether each is a day hike is for the owner to say.
7. **A lettered climbing grade is not a day hike.** One route has one (Tafelberg Gully Route, "B").
   It is not in Scrambles either, so it is found under Everything and by search only.
8. **Very long OpenStreetMap routes are listed.** "Drakensberg Sentinel - Cathedral" (54 km) and
   "Mnweni Marathon" (32 km) are no day's walk, but nothing in the data says so. They sit under "Over
   10 km". Making them multi-day hikes is data work under that design's rule.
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
- Filtering by time or climb: the guide's time and height gain are prose, and a time worked out from
  the line is an estimate the route's page gives only when no source publishes one.
- Loop, out-and-back or one-way as a filter: too few routes say.
- Ranking, "popular" or "recommended" walks.
- Any change to Multi-day hikes, Scrambles, Explore or Everything.
