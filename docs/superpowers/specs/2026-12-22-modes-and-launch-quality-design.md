# Two modes, one way to tap, one shape of card, and the launch-quality list

Date: 2026-12-22. Status: the parts marked **Decided** were agreed by the owner on 2026-12-22,
including the answers in section 7. Calls marked **Claude's call** were made by Claude for the
owner to check; the rest is left to the builder (section 8). Nothing is built from
this document directly: each workstream below gets its own plan.

Builds on `2026-12-21-launch-design.md` (the launch plan and its quality bar) and
`2026-12-21-places-on-the-map-design.md` (places, place cards, Skeleton/Nursery split). Reads with
the UI audit of 2026-12-21 (`KaapSpoor-reviews/2026-12-21-ui-audit.md`).

---

## 1. Why

The owner hiked Skeleton Gorge with the app on 2026-12-22. What happened:

- They **couldn't find or tap Skeleton Gorge** on the map and searched for it instead.
- **Tapping Kirstenbosch to read about it was often taken by tracks and landmarks** under the
  finger.
- **The map didn't help guide them during the hike.** They wanted to know distance done against
  distance left, where the next landmark was, and when they were passing one worth a look.
- **Some panels read like "a wave of text"**, the new place cards especially.

And the owner's rule for everything after it: *"I want all the current features and more but we
need to be clever about the presentation and features keep stacking up."*

The measure is why someone uses Spoorsny over AllTrails, Forge or Hika: **quality, local
knowledge, and safety first**. Each feature here has to make the app calmer to use, not busier.

### What the code does today (the causes)

- **The tap.** `MapView.svelte` decides a tap in a fixed order: a trip waypoint, then a landmark
  (Explore place or base-map landmark, in a 10 px box), then `closeCard()`, then the "owned" lines
  (route lines, trip line, my tracks, pins, trail layers) answer through their own handlers, then
  plain features (paths, waterways, cliffs in an 8 px box) open a `featureInfo` card. `TAP_ORDER`
  in `area-layers.ts` ranks the owners. On branch `places`, a place's name or outline answers only
  after all of these ("paths, routes and landmarks win over a place's outline"). So a tap on
  Kirstenbosch, which is crossed by tracks and dotted with landmarks, almost never reaches
  Kirstenbosch. The order is right for small targets and wrong when the hiker meant the big one,
  and nothing lets them say which.
- **Every zoom shows every kind at once.** Pins, route lines, paths (from z12), place outlines and
  landmarks all draw and all take taps across the same zoom range, so the route the hiker wants is
  one line among many.
- **The card.** `Card` (`info-card.ts`) is a title, a sub, one `text` paragraph and free `lines`.
  On `places` it gained `sections`, and `placeCard` fills them from `gettingIn`, `rules`,
  `facilities` and `safety`, each a paragraph. Kirstenbosch's "Getting in" alone holds the gates,
  parking, payment, six ticket prices and the opening hours as one block. Nothing is a fact you
  can see at a glance.
- **On the trail.** `ActiveHikeBanner` says "Hike in progress" and links to the route page.
  `LivePosition` on the route page says On route / Off route by N m and "X done · Y to go" from
  `routeStatus` (off route past 40 m, `OFF_ROUTE_M`), but measured along the drawn line only, so an
  out-and-back like Skeleton Gorge reads "0 m to go" at the top and nothing on the way down.
  `trip-progress.ts` already has `naismithS`, `paceFactor` (the hiker's own pace against Naismith,
  clamped 0.6–2.5) and `dayProgress` (distance, climb and arrival time left), but only multi-day
  following uses them. Landmarks are not related to the route at all: nothing knows which come
  next. `sun.ts` computes sunset offline; nothing uses it on a hike.
- **The forecast.** `forecast.ts` fetches Open-Meteo **daily** values for the **region's centre at
  1,700 m**: temperatures, rain, wind and gusts. No wind direction, no cloud or mist, nothing per
  route. It is shown in the toolbar menu as a table. **These Open-Meteo calls are to be migrated**
  to MET Norway through our server (section 5.D2).

### Bugs already being fixed elsewhere (not designed here)

- Skeleton Gorge's write-up still contains Nursery Ravine (branch `hike-fixes`).
- Gates are not shown on the map (`places` work, pois near parks).
- The elevation profile shows false dips (being fixed separately).

---

## 2. Goals, non-goals, anti-goals

### Goals

1. **Two modes.** Planning shows everything; hiking shows only what the hike needs, and guides.
2. **A tap always gets what the hiker meant**, or a short list to choose from. Never the wrong
   card, never nothing.
3. **Every card reads in five seconds**: a short summary, the key facts as chips, the rest folded.
4. **Before you go, in plain words**: conditions, the trailhead, and whether the phone is ready
   to go offline.
5. **After the hike, a summary** worth keeping and sharing.
6. **Someone new gets going without help** (the launch bar), and every screen with nothing in it
   says what to do next.
7. **Proven on the owner's phone**: speed and battery measured on a real recorded hike.
8. **Readable for everyone**: a large-text mode.

### Non-goals

- Afrikaans and isiXhosa (owner, 2026-12-22: not before release).
- Turn-by-turn spoken cues on any route (premium, later, per the launch plan).
- The "I'm out hiking" check-in and "What's that peak?" are in scope for release but get **their
  own designs** (sections 5.4 and 5.11). This document lists only their open questions.
- New regions, new data sources beyond those named here, live fees or hours.

### Anti-goals

- **A feature with no home.** Every new thing lives in planning mode, hiking mode, a card, the
  route page or Settings. No new floating band over the map, no new kind of panel.
- **Text walls.** No card or route-page section opens as more than three lines before a fold.
- **Chatty alerts.** Nothing vibrates or notifies unless the hiker turned it on, and then only
  for landmarks and leaving the route.
- **Safety facts behind a paywall** (closures, fire notices, being off route, turnaround time,
  conditions before you go). Decided: all free (section 7, answer 7).
- **Guesses dressed as facts.** A fire danger the app estimates says it is an estimate; a fee
  says when it was checked.
- **The cream-and-terracotta look.** Everything here uses the fynbos palette in `app.css`: green on
  stone, waymark yellow (`--ks-mark`) as the one bright thing, used small.

---

## 3. Constraints

- **Offline first.** Everything used on the trail works with no signal: the map (downloaded region
  pack), the route line, landmarks, the write-ups, position, recording, hiking mode's figures, and
  the last saved forecast (with its age). Only fetching a new forecast, uploading and sharing need
  a connection.
- **Background GPS in a WebView is late.** The GPS spike measured background fixes reaching the
  WebView in batches about **34 s late**, and a WebView Android has frozen does nothing at all.
  The native recorder (`TrackRecorderService.java`) gets every fix on time. So:
  - On-screen hiking mode can be computed in the page (the screen is on, the WebView runs).
  - **Pocket alerts must be decided in native code**: at Start hike the page hands the service the
    route line and the landmarks along it; the service checks each fix and raises the vibration or
    notification itself. A page-side alert would arrive half a minute after the landmark.
  - The page must cope with a burst of late fixes when the screen comes back on: the strip jumps
    to the newest fix, and notices for landmarks passed while the screen was off are shown once as
    "Passed while your screen was off: …", never replayed one by one.
- **MapLibre traps** (memory: hidden-tab rAF): a map in a hidden view never loads its style, and
  queries against it return zero. Hiking mode must not depend on a second map instance behind a
  hidden view.
- **Source rules** (memory: write-up source rules), for every fact a card, trailhead or condition
  shows: the managing body first (SANParks, SANBI, CapeNature, City of Cape Town, MTO); only pages
  read in full; **no Darklife**; **no AllTrails** content; conflicts left out; closures in the
  managing body's own words and **with their dates**; every entry carries `sources` and a
  `checked` date.
- **Privacy** (launch plan): planned hikes and live position are private by default; a shared
  summary hides the ends of the track when the hike's `hideEnds` is set.
- **Battery.** Hiking mode keeps the screen's work small: no animation loops, the position dot
  updates at the recorder's rate, and battery saver (`power.ts`: 40 m / 30 s) still applies.
- **Downloaded regions update late.** A phone keeps its old trails archive until the hiker updates
  it. Anything that needs new tile data (gates, `parks`) must draw nothing, and not fail, when
  absent.

---

## 4. Approaches

### 4.1 The tap problem

Three ways were weighed:

- **A. Pick-list ("What's here?").** One thing under the finger opens directly. Several close
  things open a short list (kind, name, one fact), and the hiker picks. Always one tap more only
  when the tap really was ambiguous.
- B. Cycle through. Each repeated tap on the same spot opens the next thing under it. No list to
  draw, but invisible: nobody guesses that tapping again changes the answer, and a wrong first
  card still costs a read.
- C. Strict zoom-only. Each zoom band lets only one kind take taps. Simple and predictable, but it
  forces the hiker to zoom to reach a thing they can see, and fails where kinds genuinely overlap
  at one zoom (a gate on a trail at a place's edge).

**Decided (owner): A, the pick-list**, combined with zoom-band emphasis (section 5.B) so that the
list is short and rare: the emphasised kind ranks first, and the list appears only when more than
one thing is genuinely in reach.

### 4.2 Hiking mode: a separate screen, or an overlay on the map

- **Separate screen** (a new SvelteKit route, e.g. `/hike`, with its own map). Clean: nothing from
  planning can leak in, and it is easy to reason about. But it means a second MapLibre instance:
  another style load and tile setup at the trailhead (against the launch bar of under 3 s on a
  cheap phone), the hidden-map trap if the planning map stays mounted, and the recording, guidance,
  position and track layers (all set up in `MapView` and `lib/map/view/*`) built twice.
- **Overlay on the one map** (recommended). Hiking mode is a state of the home page: the same
  `MapView`, told `mode="hiking"`, hides every layer the hike doesn't need, and the hiking chrome
  (top strip, bottom bar) replaces the toolbar, sheet and purpose chips. One map, already loaded,
  with its offline sources; the route, position and track layers already exist.

**Recommendation: the overlay**, with a strict contract so it doesn't make `MapView.svelte` (902
lines, the hotspot) worse:

- `MapView` gains one prop, `mode: 'planning' | 'hiking'`, and one call into a new
  `lib/map/view/hiking-layers.ts` that sets layer visibility and the tap rules for the mode. No
  hiking logic goes into `MapView` itself.
- All hiking figures live in new `lib/hike/*` modules (pure functions, unit-tested) and new
  components (`HikeStrip.svelte`, `HikeBar.svelte`, `HikeNotice.svelte`).
- The mode has its own URL state (e.g. `/?hike=<hikeId>`), so the phone's Back, a reload or Android
  killing the WebView all come back to hiking mode while a hike is active.

---

## 5. The design

### A. Two modes — **Decided**

**Planning mode** is the app as it is now: everything on the map, the sheet, search, purposes,
Explore, the toolbar.

**Hiking mode** starts when the hiker taps **Start hike** and takes the whole screen until they
tap **Finish**.

**Which walks get it — Decided**: every walk with a line. A written route; **two routes the hiker
joins** on the Start sheet into one line (up Skeleton Gorge, down Nursery Ravine); a followed
track from My tracks; a multi-day hike's day (its existing "Follow this day" guidance and
`dayProgress` merge into hiking mode rather than living beside it). A hike with no line (a
free walk) still gets hiking mode, but shows **distance done only**, with no "left", no ahead list
and no off-route warning.

**Starting away from the trail — Claude's call**: if the hiker starts away from the line (in the
car park), the strip says "**Head to the start**" with the distance and direction, until they
first come on to the line. Joining partway works: the figures count from where they joined, and
the part before is shown as not walked.

What is on the map:
- **Your route**, bold, with its direction arrows (already drawn), the part done drawn quieter
  than the part to go (`GUIDE_COLOUR` already marks the way to go for guidance).
- **Your position** and heading (`position-layer.ts`, `heading.ts`).
- **The trail network** faintly (paths, so a junction is visible), and landmarks, gates and water
  **on or near your route only** (within the same distance as the "ahead" list, below).
- The base map (contours, hillshade, cliffs, water) as now.

Hidden: other routes' pins and lines, area washes, place fills (place names may stay faint), Explore
pins, saved tracks, the purpose chip, the search, the sheet. A **"Whole map"** button in the bottom
bar shows planning's map for a look round without ending the hike; the top strip stays, and the map
returns to hiking after 30 s without a touch or on a tap of "Back to hike". **Claude's call**:
during the peek, taps work as in planning mode, and opening a card pauses the return until the
card is closed.

**The top strip** (always visible, large type, read at arm's length in sun — `LivePosition`'s
"one large line" rule):

1. **Distance done and distance left, measured along the route** (not as the crow flies):
   - **Loop:** along the line, done and to go.
   - **Out-and-back:** done and "to the turnaround" until the hiker reaches it, then done and
     "to the start". Total = twice the line.
   - **One-way** (ends somewhere else): done and "to the end".
   - **Decided: the shape comes from the plan the hiker chose** on the Start hike sheet: one
     route "back the same way" is an out-and-back; two routes joined (up one, down the other) or a
     route whose line ends within 200 m of its start is a loop; one route "finish somewhere else"
     is one-way. A route's default choice comes from a new route field
     `shape: 'loop' | 'out-and-back' | 'one-way'`, inferred where unset (end within 200 m of the
     start: loop; otherwise out-and-back). Skeleton Gorge is walked both ways, which is why the
     hiker chooses.
   - Joining two routes: the second route must start within about 100 m of where the first one
     ends (or of any point on it, for a junction partway); the Start sheet offers only routes that
     join, nearest first. The joined line is assembled like the route page's plan (`assemble`).
   - Reaching the turnaround: within 50 m of the line's far end, or the hiker's position along the
     line falling steadily for 150 m after their furthest point (they turned back early). Either
     switches to "to the start", and the strip says "Heading back" once.
2. **Next landmarks, in order, with distances along the route**: the next two or three
   ("Breakfast Rock 320 m · Waterfall 1.1 km · Top 2.0 km"). Tapping one opens its card in short
   form over the bar (summary and chips only).
3. **Turn back by** (section 5.D1).

**"Close to" notices**: when a landmark is 50–150 m ahead along the route (builder tunes), a notice
slides in under the strip: **"Breakfast Rock, 50 m ahead, on your left"**. Left or right from the
side of the line the landmark lies on, relative to the direction of travel. When passed, the notice
becomes "Passed Breakfast Rock · Read about it" for 30 s, then goes. One notice at a time; the
nearer wins.

**What can raise a notice — Decided**: our own written landmarks, plus OSM's notable kinds from the
base map: viewpoints, waterfalls, caves, peaks, water (springs, taps, streams crossed) and **named
junctions** (where a named path leaves the route). **At most one notice per 500 m** walked: when
several fall in one 500 m stretch, our written landmarks win, then the order above. The "ahead"
list in the strip is not thinned; only the notices are.

**Off route**: from `routeStatus` (40 m with hysteresis, as now), shown as a strip-wide warning
"Off route by 60 m · the route is to your right" with a line on the map to the nearest point of the
route. It clears itself when back on.

**The bottom bar**: Finish, Mark this spot (exists), Whole map, and the Emergency sheet (exists),
always one tap away.

**Pocket alerts** (vibration and a lock-screen notification) for "close to" landmarks and for going
off route are an **option in Settings, off by default**. The default is on-screen only. When on,
they are raised by the native recorder service (section 3), not by the page, and the recorder's
existing notification permission check (`RecordCheck`, `health()`) covers the permission.

**On the web — Claude's call**: hiking mode works on the web (the strip, notices, off route,
turnaround) without recording and without pocket alerts, and says so on the Start sheet.

**What feeds it** (new, pure, in `lib/hike/`):
- `progress.ts`: along-route position for each shape, building on `routeStatus` and
  `locateOnLine` (which already keeps continuity with `prevAlong`, so an out-and-back's way down
  doesn't snap to the way up).
- `ahead.ts`: the route's landmarks and OSM's notable features (above) projected onto its line (`locateOnLine` per landmark; kept if
  within about 60 m of the line), sorted by distance along; for an out-and-back, the list reverses
  after the turnaround. Side (left/right) from the cross product of the line's direction and the
  landmark's offset.
- `turnaround.ts`: section 5.D1.

**Start hike** moves the hiker from the route page to the map in hiking mode, after the offline
check (5.D5). **Decided: Start hike also starts recording** (the native recorder, as the
record button does now), with a **"Don't record"** option on the Start sheet. Finish stops both. `ActiveHikeBanner` becomes "Back to your hike" wherever the
hiker wanders in planning or the pages.

### B. Tapping — **Decided**

**Zoom bands.** Each band emphasises one kind; the others are drawn fainter and rank lower for taps.
Starting numbers (the builder checks them at the overview, mid and close zooms, per the map-style
notes):

| Band | Zoom | Emphasised (drawn strong, tapped first) | Drawn faint |
|---|---|---|---|
| Out | below 11 | Places and areas (washes, park outlines and names) | Route pins and lines |
| Mid | 11 to 14 | Routes (pins and lines) | Places, paths |
| Close | 14 and over | Trails (paths with names), landmarks, gates, water | Route lines stay readable; places as outline and name only |

**The tap.**
1. Gather every tappable thing within reach of the finger (about 22 px radius on a phone; each
   layer's own hit size for things drawn under the finger), deduplicated by identity (a route's pin
   and its line are one route; a place's outline and its label are one place).
2. Rank: things drawn under the finger before things only near it; within that, the emphasised
   kind for the zoom first; then the present `TAP_ORDER` for the rest.
3. **One thing** in reach, or the top thing clearly ahead (under the finger and emphasised, with
   nothing else under the finger): open it directly.
4. **Several**: open "What's here?" in the panel: up to five rows, each **kind + name + one fact**
   ("Route · Skeleton Gorge · 5.6 km, +700 m", "Garden · Kirstenbosch · Paid entry, gates 08:00–19:00",
   "Landmark · Breakfast Rock · 2 km up Skeleton", "Path · Smuts Track"). Picking a row opens its
   card; Back returns to the list.
5. **Nothing**: close the card, as now. A tap on empty ground inside a place still closes the card
   (the national park must not swallow every tap) unless the place is emphasised (out band), when
   it opens the place.

In hiking mode, taps follow the same rule but only over what hiking mode draws.

This replaces the hand-ordered chain in the map click handler (waypoint → landmark → closeCard →
owned lines → plain features → places) with one gather-rank-decide step in a new
`lib/map/tap-pick.ts` (pure, testable from lists of hits), keeping `oncePerTap` so every layer's
handler gets the same answer.

### C. One shape for every card — **Decided**

Every card (place, landmark, route preview, path, track, trip day, marked spot) has the same shape,
and the route page follows it too:

1. **Summary**: two or three lines at most. What it is and why you'd go.
2. **Facts as chips**: short, scannable, each with an icon or a word and the value. The set for a
   place: **Fee** ("R110 adults" / "Free"), **Gates** ("3 gates"), **Hours** ("08:00–19:00 today"),
   **Dogs** ("Gate 3 only, on a leash" / "No dogs"), **Bikes** ("No bikes"), **Permit** where needed.
   For a route: distance, climb, time, grade (stars as stars, audit F3), shape. A chip that is
   unknown is left out, not shown as "unknown". Chips that warn (closed, permit only) use the warn
   tone, never the accent.
3. **Folded sections** behind headings: Getting in, Rules, Facilities, Safety, Trails, Sources,
   each closed by default except Safety when it holds a current warning, which opens showing its
   first line. Inside, lists where the content is a list (ticket prices as a small table, gates as
   rows), never one paragraph.
4. The `checked` date and sources at the foot.

What it takes:
- `Card` gains `summary`, `chips: { label, value, tone? }[]` and `sections: { heading, body,
  open? }[]` where `body` can be paragraphs, a list or a small table. `text` and `lines` stay only
  until every card is moved over, then go.
- Place entries (`data/places-<region>.json`) gain structured facts beside the prose: `fee`,
  `gates`, `hours`, `dogs`, `bikes`, `permit`, each short, sourced like the rest. The prose fields
  are rewritten so that what became a chip isn't repeated. Claude does this from the entries'
  existing sources; anything not in a source stays out.
- **Decided: Cape Town's data is written first**, the other regions after. Until a card has its
  facts, it shows its plain text as now (summary from the first sentences, the rest folded under
  its existing headings), so the new shape never waits on the data.
- `InfoCard.svelte` draws the shape once for all kinds. "Navigate here" uses the green primary
  (audit S3).
- The route page: figures and chips first, then the action row (Start hike, Log a past hike), then
  "Before you go" (5.D2, D3), then the write-up folded under its headings (audit F5).

### D. Pre-release scope — **Decided: all of these**, except as marked

#### D1. Turnaround time (hiking mode)

"**Turn back by 14:40**" in the top strip, from:
- **Sunset** today at the route's position (`sun.ts`, offline).
- **Your actual pace**: `paceFactor` over today's track (1 until half an hour of walking, clamped).
- **What's left of the return**: for an out-and-back before the turnaround, the way back is the
  way done, so the time back is `naismithS(doneM, climb on the way back) × pace`; for a loop or
  one-way, the distance and climb still to go (`dayProgress`'s method).
- **A margin** before sunset: **Decided: 30 min** ("be down before dark", in SANBI's words for
  Kirstenbosch).

`turnBackBy = sunset − margin − timeBack`. Before the turnaround the strip shows "Turn back by
14:40"; within 30 min of it, the line takes the warn tone; past it, "Turn back now to be down
before dark". After the turnaround it becomes "Back at the start about 16:10 · sunset 19:58".
On a loop it reads "Finish about 16:10 · sunset 19:58" and warns the same way when the finish would
be after sunset minus the margin.

**Decided: free**, as safety. This changes the launch plan, which listed "Sun and shade on the
route, and whether you'll finish before sunset at your own pace" and "Personal time estimates, from
your own pace" as premium: the turn-back time and the finish time on a hike are now free; sun and
shade along the route, and pace analysis in stats, stay premium. `2026-12-21-launch-design.md`
should be updated to match when this is planned.

#### D2. Conditions before you go

On the route page (and the route preview, one line), **per route, in plain words**, from the
mountain forecast:
- "**Strong south-easter, 45 km/h at the top: exposed on the contour path.**"
- "**Mist likely above 800 m in the morning.**"
- "**Hot: 33 °C by noon on the way up, little shade.**"
- "**Fire danger high.**" (see below)
- Or "**Good walking weather.**" when nothing is notable.

Each line names the day (today or the hike's planned day) and the forecast's age.

**The source — Decided: MET Norway, not a paid plan.** The owner wants no paid weather plan.
MET Norway's **Locationforecast 2.0** (`api.met.no`) is free, commercial use included, under
**CC BY 4.0**, which needs credit, a link to the licence, and a note of changes. Its terms
(docs.api.met.no/doc/TermsOfService, /doc/FAQ, read 2026-12-22) also require:

- **An identifying User-Agent** with the app's name and a contact (a company email or website);
  without one, requests may be blocked without warning. The contact is a **project address, never
  the owner's personal email**, kept as a server config value (e.g. `MET_USER_AGENT`) **for the
  owner to set**.
- **Caching**: never ask again before the `Expires` time of the last answer; send
  `If-Modified-Since` with the last `Last-Modified`; no HEAD-then-GET.
- **Coordinates truncated to at most 4 decimals** (5 or more is refused with 403).
- Under 20 requests a second for the whole app, spread out; a mobile app must not fetch while not
  in use. On HTTP 429, back off at once.
- Don't present the service as if MET, Yr or NRK made it, and no Yr logo.

A browser or WebView can't set its own User-Agent, so **the call goes through our Spring Boot
server on Fly** (no extra cost): a small endpoint, e.g. `GET /api/forecast?lat=&lon=&alt=`, that
rounds the position (to 2 decimals, about 1 km, which also makes neighbouring routes share a
cache entry), keeps each answer until its `Expires` time with `Last-Modified` for revalidation,
and returns the trimmed hours the app needs. The app keeps the last answer on the phone for
offline, as `forecast.ts` does now, with its age. The app credits **"Weather data: MET Norway"**,
linked to the licence, wherever a forecast is shown.

**What Locationforecast gives** (data model page, read 2026-12-22), globally: air temperature,
**wind speed and wind direction** (`wind_from_direction`, so a south-easter is a wind from roughly
100–170°), cloud cover in total and **low**, medium and high, relative humidity and dew point,
pressure, **fog fraction** (short range only), UV (short range only), precipitation amount per hour
(short range) and per 6 hours, 6-hour min and max temperature, and a weather symbol. Hourly in the
short range, then 6-hourly, to 10 days. It takes an `altitude` parameter, so temperatures can be
asked for at the route's top height (as the current call's `elevation` does).

**What the current Open-Meteo code uses that MET lacks outside the Nordic area**:
- **Wind gusts** (`wind_speed_of_gust` is Nordic-only). The words speak of mean wind instead, with
  lower thresholds; the region table loses its gust column.
- **Chance of rain** (`probability_of_precipitation` is Nordic-only). The table shows the amount
  only; "rain likely" is judged from the amount and the symbol.
- Ready-made daily max and min, rain total and max wind: computed by the server from the hours.
- Wind arrives in m/s, not km/h: converted.
- The fog fraction's availability over South Africa should be checked on a real answer; if absent,
  mist is judged from low cloud and humidity at the top height.

**Migration**: the existing Open-Meteo calls in `forecast.ts` (`forecastUrl`, `parseForecast`, the
region table in `MapToolbar.svelte`) are **to be migrated** to the server endpoint, so the app has
one weather source.

What it takes:
- The server endpoint above, and `forecast.ts` asking it, per route when its page opens (and
  saving for offline), for **hourly** values at the route's **top height and position**:
  temperature, wind speed and **direction**, low cloud and fog (for mist), rain. The region
  forecast in the menu moves to the same endpoint, at the region's centre.
- **South-easter exposure**: a new optional route field `exposure` (e.g. `{ se: true, nw: false,
  note }`) authored by Claude from the write-ups and the line's height and aspect, reviewed like
  other data; where unset, the words speak of the wind at the top height only, without
  "exposed".
- Thresholds turn numbers into words (`lib/conditions/words.ts`, pure, tested). Starting numbers
  for the builder (mean wind, since gusts are missing): over 35 km/h "strong", over 50 "dangerous
  on exposed ridges"; low cloud or fog over 70% at the top's height "mist likely"; over 30 °C
  "hot".
- **Fire danger — Decided: official warnings only**, no estimate of our own. Shown in the issuer's
  words with the date: SA Weather Service fire danger warnings and the managing body's fire
  notices (as closures are). Where none is in force, nothing is said about fire. The builder finds
  how to read SAWS warnings reliably (and whether that also goes through the server).

**Decided: free**, as safety. This changes the launch plan, which listed "Weather along the route"
as premium: the plain-words conditions per route are free; the hour-by-hour weather at points and
heights along the route stays premium.

#### D3. Trailhead card

Where you start: **parking, the gate, its hours, the fee, and parking safety**, in the card shape
(chips: Parking, Gate, Hours, Fee; folded: How to get there, Parking safety). Sourced, managing
body first (SANBI for Kirstenbosch's gates, SANParks for Table Mountain, the City for its
reserves), then SAPS or the area's own safety body for car-guard and break-in warnings, **with the
date** of each warning.

What it takes: `data/trailheads-<region>.json` (id, name, position, `parking`, `gate`, `hours`,
`fee`, `safety`, `sources`, `checked`), each route pointing to one or more trailhead ids. Where a
place card already holds the facts (Kirstenbosch's gates), the trailhead refers to the place
rather than repeating it. Opened from the route page's "Before you go" and by tapping the route's
start on the map; "Navigate here" (driving, in the phone's maps app) on it.

#### D4. "I'm out hiking" check-in — **its own later design**

Share your route and expected return with a contact, who is alerted if you're not back. Open
questions for that design:
- Who is alerted, and how: SMS, WhatsApp, email, push to a Spoorsny friend? SMS costs money and
  needs a provider; WhatsApp needs Business API approval.
- What the contact receives: route, start time, expected return, last known position? Position
  needs signal, which the hiker may not have.
- What "not back" means: a deadline the hiker sets, or the turnaround time plus a margin?
  Reminders to the hiker before escalation? How to extend from the trail with no signal?
- Escalation beyond the contact (Mountain Rescue, WSAR's 021 937 0300): never automatic? The launch
  plan lists check-in with escalation as a later release.
- It needs the server to act when the phone can't: deadlines must live on the server.
- Privacy and consent: the contact must agree; POPIA on contact details.
- Free (the launch plan lists check-in under always-free safety).

#### D5. Offline-ready check before Start hike

A short checklist on the Start hike sheet, each line green or with a fix button, never blocking
(the hiker can always start):
- **Map downloaded** for this region and up to date (`checkRegionPack`, `region-packs.ts`). Fix:
  download, with the size shown first.
- **Route and write-up saved** on the phone.
- **Forecast saved**, and its age ("from 2 h ago").
- **Location on and precise** (`PositionProblem`: denied, approximate, off).
- **Recorder ready**: notifications allowed, battery unrestricted, battery saver off
  (`RecordCheck`, `health()`).
- **Battery**: the level, and a warning under 30% (needs a battery reading: a native call on the
  recorder plugin rather than a new plugin).

On the web, only the lines that apply (map availability, location).

#### D6. Hike summary afterwards

After Finish, a summary page for the hike (and reachable from the hike in My tracks):
- **Planned vs actual**: distance, climb and time against the route's figures and Naismith at the
  hiker's pace; moving time and stopped time.
- The track on a small map over the route line, and the height profile (`RouteProfile`).
- **Photos** taken on the hike (depends on plan 3, branch `photos`).
- Landmarks passed, with times.
- **A shareable card**: an image (rendered on a canvas, palette colours, the Spoorsny wordmark)
  with the route name, date, distance, climb, time and the track's shape, shared through
  `@capacitor/share` or the web share sheet. If the hike's `hideEnds` is set, the image's track
  hides its ends too.
- **Stored with the hike — Decided**: the summary is part of the hike record and syncs with it
  to the account (plan 1's hikes on the account), so a friend's finished hike (plan 2) shows the
  same summary. Signed out, it stays on the phone only.
- **Hide the ends — Decided**: when the hike's `hideEnds` is set, the summary and the share image
  hide the track's ends **and also the times of landmarks passed near the ends**, so the times
  can't give away where the hike began or ended.

#### D7. First-run walkthrough and empty states

**First run**, three screens, skippable, shown once:
1. What Spoorsny is: local, sourced write-ups and safety first, in one line each.
2. Pick your area, and download its map (size shown).
3. Why location is asked, before the system prompt (the launch plan's "plain explanation before
   each permission prompt").

**Empty states**, each with one sentence and one action, in the page vocabulary (`.ks-btn`,
`.ks-btn-primary`): My tracks (Import GPX, or Record), Friends signed out (audit S12), a purpose
with nothing in this region (audit S5, S6), search with no results, a filter that hides everything
(say it is the filter, audit F8), hiking history empty, no map downloaded, no forecast saved.

#### D8. Crash and error reporting

**Decided: Google Play's Android vitals plus Sentry's free tier, with personal data scrubbed.**
Vitals counts native crashes and ANRs (and the 99.5% bar); Sentry catches JavaScript errors in the
WebView and on the web, and native crashes. Scrubbing, before anything is sent: no positions (in
breadcrumbs, URLs, messages or extras), no email, account id or IP (`sendDefaultPii: false`), no
track or note text; URLs reduced to their route pattern. Disclosed in the privacy policy, with an
off switch in Settings. The builder checks the free tier's event limit and sets sampling to fit.

The options weighed, each to be opt-in or clearly disclosed in the privacy policy, with identifiers and
positions scrubbed before sending:

| Option | What it catches | Trade-offs |
|---|---|---|
| Google Play's Android vitals only | Native crashes and ANRs on Android | Free, nothing to build, already counts towards the 99.5% bar. Blind to JavaScript errors in the WebView, which is most of the app, and to the web. |
| Sentry (hosted, EU data region) | JS errors, native crashes, web and Android | Best tooling (source maps, grouping, releases). Data leaves to a third party; free tier limits; must scrub positions from breadcrumbs. |
| GlitchTip on Fly.io (self-hosted, Sentry-compatible) | Same as Sentry via the Sentry SDKs | Data stays on our own server, no per-event fees beyond hosting. Another service to run and keep patched. |
| Our own endpoint on the Spring Boot server | JS errors the app sends itself | Fully under our control and minimal data. We build grouping and alerting ourselves; native crashes still only in Play vitals. |
| Firebase Crashlytics | Native crashes, Android | Free and good for native. Google SDK in the app; nothing for the web; weak for WebView JS. |



#### D9. Speed and battery, measured on the owner's phone

Not a feature, a measurement, done once hiking mode is built and before the closed test:
- On the owner's phone during a real recorded hike of 2 hours or more, in hiking mode, screen
  mostly off with checks on: battery % at the start and each hour, the recorder's log (gaps,
  batch delays), map cold-open and warm-open times (performance marks written to the recorder log),
  and any jank in the strip.
- The same short walk once in planning mode and once in hiking mode, to compare.
- The results written to the repo (as the GPS spike's were), with fixes for anything over budget.
- The launch bar's "map opens in under 3 s on a cheap phone" checked on a cheap Android phone
  separately.
- **Battery budget — Decided: at most 8% per hour** of hiking mode with recording, screen mostly
  off. Anything over it is fixed before the closed test.

#### D10. (not in this list: the owner's item 10 was Afrikaans / isiXhosa, out of scope)

#### D11. "What's that peak?" — **its own later design**

Point the phone at a peak and be told its name. Open questions for that design: compass accuracy on
cheap phones (and calibration), camera overlay against a simple compass-and-horizon view, offline
terrain occlusion (which peaks are actually visible, from the DEM), which peaks qualify (named,
with heights, from the peaks layers), the Capacitor plugins it needs (orientation, camera), and
whether it is premium (the launch plan's "3D and extra map layers" sit there).

#### D12. Large-text mode

A switch in Settings, "Larger text", on top of the phone's own font size:
- The type scale becomes tokens first (`--ks-text-xs … xl` in `app.css`, audit N1), then the switch
  raises every step (about 1.25×).
- Map labels scale with it (`text-size` in `style.ts` multiplied by a factor).
- Hiking mode's strip and notices get bigger still.
- Layouts are checked at the large size: the chips wrap, buttons keep 44 px or more, nothing
  truncates mid-word (audit N2).
- The builder checks whether Android's system font size already reaches the WebView; if not, the
  switch defaults to on when the system size is large.

---

## 6. Build order: workstreams for parallel branches

**First, merge what's in flight**, because every workstream builds on it: `places` (place cards,
the place tap, Skeleton/Nursery split), `hike-fixes`, `ui-fixes` (route page and controls from the
audit), then `photos` when it lands. Every workstream branches from main after those merges.

| # | Workstream | Main files | Depends on |
|---|---|---|---|
| W1 | **Tapping and zoom bands** (B) | `MapView.svelte` (click handler), `area-layers.ts` (`TAP_ORDER`, `tapTaker`), `style.ts` (opacity by zoom), new `lib/map/tap-pick.ts`, new `WhatsHere.svelte`, `cards.ts` (one call) | places merged |
| W2 | **Card shape** (C) | `info-card.ts`, `InfoCard.svelte`, `lib/map/places.ts`, `landmarks.ts`, `cards.ts`, `data/places-*.json` (structured facts), route page layout | places merged |
| W3 | **Hiking mode** (A, D1) | new `lib/hike/{progress,ahead,turnaround}.ts`, new `HikeStrip/HikeBar/HikeNotice.svelte`, new `lib/map/view/hiking-layers.ts`, `MapView.svelte` (one prop, one call), `routes/+page.svelte` (mode state), `HikeLog.svelte` (`start()` hand-off), `ActiveHikeBanner.svelte`, route data `shape` | W1's `MapView` change merged first |
| W4 | **Pocket alerts** (A, option) | `TrackRecorderService.java`, `TrackRecorderPlugin.java`, `track-recorder-plugin.ts`, `routes/settings/+page.svelte` | W3's `ahead.ts` data shape |
| W5 | **Before you go** (D2, D3, D5) | server: new MET Norway forecast endpoint with its cache and `MET_USER_AGENT` config; `forecast.ts` and `MapToolbar.svelte` moved off Open-Meteo, new `lib/conditions/*`, `data/trailheads-*.json`, new `Trailhead`/`Conditions`/`ReadyCheck.svelte`, route page `+page.svelte` | W2's card shape for the trailhead card |
| W6 | **Hike summary** (D6) | new summary page under `routes/`, share-image renderer, `HikeLog.svelte` (`finish()`), tracks page link | photos merged for its photo part; W3 for landmarks passed |
| W7 | **First run and empty states** (D7) | new `FirstRun.svelte`, `routes/+layout.svelte`, empty states across `routes/tracks`, `routes/friends`, purpose views, `SearchBox.svelte`, `FilterControl.svelte` | none |
| W8 | **Large text** (D12) | `app.css` (type tokens), `style.ts` (label factor), settings page, components' font sizes | type tokens before the switch; after W1's `style.ts` change |
| W9 | **Error reporting** (D8) | Sentry SDK in `hooks.client.ts` or `+layout.svelte` with the scrubber, native init, settings switch, privacy page | none |
| W10 | **Speed and battery** (D9) | recorder log marks; then whatever the measurement finds | W3 built and on the phone |

**Overlap risks** (where two branches edit the same file):

- **`MapView.svelte` is the hotspot.** W1 rewrites its click handler; W3 adds a prop and a call.
  Merge **W1 first**; W3 keeps its `MapView` edit to the prop and the `hiking-layers.ts` call so the
  rebase is a few lines. No other workstream may touch `MapView.svelte`.
- **`cards.ts`**: W1 adds the "What's here?" call; W2 changes what each card returns. Small,
  different functions; either order, rebase the second.
- **`style.ts`**: W1 (zoom-band opacity) and W8 (label size factor). Merge W1 first; W8 adds a
  multiplier around existing `text-size` values.
- **The route page `route/[id]/+page.svelte`**: W2 (layout in the card shape), W5 (Before you go),
  and `ui-fixes` before them. Order: `ui-fixes`, then W2, then W5. W3 and W6 touch `HikeLog.svelte`
  only (`start()` and `finish()` respectively), not the page.
- **`routes/+page.svelte`** (757 lines): W3 (mode state) and W7 (first run is in the layout, not
  here, to keep out). Keep W7 in `+layout.svelte`.
- **`routes/settings/+page.svelte`**: W4 (pocket alerts) and W8 (larger text) each add one row;
  trivial conflict.
- **`app.css`**: W8's tokens and any palette fix; land W8's token step early so others use the
  tokens.
- **Data files**: W2 (`places-*.json`) and W5 (`trailheads-*.json`, route `exposure`) are separate
  files; route fields `shape` (W3) and `exposure` (W5) both add to the route data: add both through
  the importer's override files, not by hand, so a re-crawl keeps them.

**Suggested waves**: wave 1 in parallel: W1, W2, W7, W8 (tokens step), W9. Wave 2:
W3 (after W1), W5 (after W2). Wave 3: W4, W6. Then W10 on the owner's phone.

---

## 7. The owner's answers (2026-12-22)

All decided; each is written into its section above.

1. **Two routes joined**: hiking mode can join two routes the hiker chooses (up Skeleton, down
   Nursery) into one line; the shape comes from the chosen plan (5.A).
2. **Every walk with a line** gets hiking mode: written routes, followed tracks, multi-day days
   (their guidance merges in). A hike with no line shows distance done only (5.A).
3. **"Close to" notices** from our landmarks plus OSM's notable kinds (viewpoints, waterfalls,
   caves, peaks, water, named junctions), at most one notice per 500 m (5.A).
4. **Start hike also starts recording**, with a "Don't record" option (5.A).
5. **Turn back 30 min before sunset** (5.D1).
6. **Battery budget 8% per hour** (5.D9).
7. **Turnaround time and conditions are free**, as safety. This changes the launch plan's premium
   list (5.D1, 5.D2); the hour-by-hour weather along the route and sun-and-shade stay premium.
8. **Fire danger from official warnings only**, no estimate of our own (5.D2).
9. **No paid weather plan: MET Norway's Locationforecast 2.0** through our server, credited
   "Weather data: MET Norway"; Open-Meteo is migrated out (5.D2). **Still for the owner to set**:
   the project contact address in the server's `MET_USER_AGENT` (never a personal email).
10. **Hike summaries** stored with the hike and synced; on the phone only when signed out; hide the
    ends also hides landmark times near the ends (5.D6).
11. **Data**: Cape Town first, other regions after; cards without facts show plain text (5.C).
12. **Crash reporting**: Google Play vitals plus Sentry's free tier, personal data scrubbed (5.D8).

**Claude's calls**, for the owner to check: starting away from the trail shows "Head to the start"
until on the line, and joining partway works; during a "Whole map" peek taps work normally and an
open card pauses the return; the web gets hiking mode without recording or pocket alerts.

## 8. Left to the builder

- Zoom band boundaries, faint opacities, the tap radius, and when the top thing is "clearly
  ahead" (check at overview, mid and close zooms on a phone).
- The "close to" distances, the turnaround detection thresholds, the "near the route" distance for
  landmarks, and the thresholds that turn forecast numbers into words (starting values given).
- Exact chip icons and words, the fold's look, and colours within the fynbos palette.
- Whether the "Whole map" peek returns after 30 s or only on a tap.
- How the page learns the battery level (an addition to the recorder plugin is preferred to a new
  plugin).
- The share card's layout.
- The order of rows in "What's here?" beyond the ranking rule.
- Anything measured in W10 that needs fixing, as its own plan.
