# Hikes and Routes to follow

Design, 30 December 2026. Replaces "Your hikes" and "My tracks".

## Why

The owner lost a walk on 27 December partly because a recorded hike's line sat in My tracks as a separate
item and looked like a duplicate. In their words since: the two names "have the same meaning and the your vs
my looks weird"; a recorded hike making "a new gpx under tracks" is odd; the track list "looks boring", just
names and a switch; "the bookkeeping looks nightmarish" as the list grows; and on the map every line is a
"strong purple", which suits focusing on one line, but that is hiking mode's job, and several lines can be
switched on at once.

Today a walk is two records: a hike (the day, who sees it, photos, words) and a track (the GPS line). A
recorded hike makes one of each, linked by `hike.trackId`, kept in two stores on the phone, synced separately
and held in two tables on the server.

## What it becomes

Two kinds of thing, split by past and future:

- **A hike**: a walk the hiker did. Recorded on a route, recorded as a free walk, or logged by hand. Its line
  is part of it. Nothing walked appears anywhere else.
- **A route to follow**: a line the hiker means to walk. An imported GPX file now; routes drawn in the app
  later (out of scope here, but this is their home).

The word "track" goes from everything a hiker reads. "GPX" stays on Import GPX and Export GPX.

### Goals

- One list of every walk done, pleasant to look at, that stays manageable at several hundred.
- One record per walk, everywhere: on the phone, in sync, on the server. No duplicate to explain.
- Lines switched on are quiet on the map; one can be picked out.
- Nothing the owner has today is lost, on any device, whatever order devices update in.

### Not in this work

- Drawing a route in the app. Sharing a route to follow with friends.
- The see-through "all my hikes" view where overlaps darken (agreed as a later addition).
- Any change to the Profile page, the Friends page or what friends are shown.
- Premium limits on hikes or routes.

### What would make it a failure

- A walk lost or duplicated by the change, or by two devices meeting after it.
- A hike's hidden ends shown to anyone because its line moved.
- A list that is still a bare name and a switch.

## Approaches

1. **New pages over the data as it is.** Keep hike and track as two linked records; only the pages change.
   App-only and low risk, but the code keeps two things where the hiker sees one.
2. **Merge them for real (chosen).** A hike owns its line on the phone and on the server; what is left of
   tracks becomes routes to follow. A server migration and one sync where there were two.
3. **Rename only.** Labels and rows change; the duplicate stays.

The owner chose 2: "Long term this is the right call." The risk named against it (two-device sync) falls on
one account today, the owner's, which is the cheapest time there will be. It is to be done quickly.

## The data

### A hike

Everything a hike has today, plus the line fields a track has, on the hike itself:

- the file of every point (gzipped, in storage, as a track's is now), and whether it is there;
- the simplified line, the box around it, when it started and ended;
- distance, climb, moving time;
- which terrain the heights were read from, and the one mark (`figuresMark`) that says how good the figures
  are. Only a greater mark replaces figures, as now.

A hike has one set of figures. Today a hike's `summary` and its track each carry distance, climb and times,
with a repair rule each (`repairSent` on both). After the merge the figures are the hike's line's; `summary`
keeps only what is the hike's alone (landmarks passed and the like). One repair rule.

**Where a hike starts and ends on its recording can be moved** (the owner's decision, 30 December). A
recording often runs past the walk: it is stopped at home, or started in the car. The hike keeps the whole
recording in its file and two marks on it, start and end. The line drawn, the distance, the climb and the
time are of the part between the marks. The hiker can move either mark later, on the hike's page, and the
figures follow. Finishing a hike and saying that it ended earlier sets the end mark there, in place of today's
"save the hike without a line and file the recording alone". What lies outside the marks is the hiker's
alone: it is never sent to anyone else, in a line, a picture or a figure, and the server cuts before it
hides ends. The owner thinks this may serve better than the hidden-ends setting; that setting stays as it is
in this work, and whether to retire it is a question for after they have used the marks.

A hike logged by hand has no line of its own, as now; where it is on a written route it shows the route's.

Whether a hike is drawn on the map (`visible`) stays this device's own choice, not synced, as a track's is.

### A route to follow

Name, source (`imported`; `drawn` reserved), added when, the file of points, the simplified line, the box,
distance, climb, the terrain mark, way marks from the file, and this device's `visible`. No times that mean
anything, no visibility: it is the hiker's alone.

### On the server

- `hike` gains the line columns now on `track` (line geography, box, distance, climb, moving seconds, file
  bytes, started and ended, terrain, start and end hide zones). The hide-zones trigger and its helper
  (V25) move to `hike`, with the same behaviour: zones made when a line is written, and a line shown to
  nobody but its owner if that fails.
- `track` is renamed `own_route` and keeps only lines no hike owns. `app_user.track_revision` serves it.
- Every query that joins `hike` to `track` (figures others see, without-ends, shared hikes, photos' pins
  along the line, the map picture) reads the hike's own line. Their answers do not change.
- Storage: a hike's file keeps the key it has (by the old track's id), recorded on the hike as its file id,
  so no object is moved or copied.

### The API

- The hiker's own hikes move to `/api/v2/hikes` (list and put), which carry the line fields.
  `POST /api/v2/hikes/{id}/line/upload` and `GET /api/v2/hikes/{id}/line/file` do for a hike what the track
  addresses did.
- `/api/v2/routes` (list, put, upload, file) replaces `/api/v1/tracks`, same shapes less the hike-only fields.
- **An app from before the change syncs nothing.** `GET /api/v1/hikes`, `PUT /api/v1/hikes/{id}` and all of
  `/api/v1/tracks` answer 410. Otherwise an old build would go on syncing hikes, lose its links to their
  tracks from answers that no longer carry `trackId`, and make duplicates when it later moved. It shows its
  usual sync error and loses nothing: everything is on the phone first. The website updates at once, and the
  only installed app is the owner's. The other `/api/v1/hikes/...` addresses (shared, comments, reactions,
  map picture) stay where they are. (My call.)
- **A hike goes up even when its line cannot.** An upload is refused for an unverified email, a file over
  5 MB or a full quota; today the hike still syncs and only its track waits, and that stays so. The record
  says whether it has a line on the account yet; the line follows when it can. (My call.)
- **A write that says nothing of the line keeps the line.** A hike can be edited on a device whose copy of the
  file has not come down yet. Only an explicit removal, or deleting the hike, takes a line away.
- **The server checks the figures mark.** Today only the app does. With one record, a title changed on a phone
  with older figures would otherwise carry its worse figures over better ones: the server keeps the figures
  with the greater mark whatever else the write changes.
- `server/openapi.json` and the generated client change with it, as CI requires.

## Moving what exists

The same rule runs on the server (one migration) and on each phone (once, at first start of the new app),
and gives the same ids in both places so that devices agree without talking:

| Today | Becomes |
|---|---|
| A track a live hike points at (recorded or imported) | That hike's line. The track is gone as a separate thing. |
| A recorded track no hike points at | A new hike, seen only by the hiker, with the track's name as its title and its day as its date. **Its id is the track's id.** |
| An imported track no hike points at | A route to follow, same id. |
| A hike with no line and a recorded track of the same day whose times overlap it, split by "ended earlier" | One hike: the recording becomes its line, with the end mark at the hike's own end. |
| A track two hikes point at | The older hike takes the line; the other keeps its words and has no line. (Not expected; must not crash.) |
| A live recorded track whose hike was deleted | A new hike seen only by the hiker, as for one no hike points at. Deleting the hike said "Its track stays in My tracks", so the line was kept on purpose. The deleted hike stays deleted. (My call.) |
| A deleted track or hike (tombstone) | Stays deleted. A tombstone never brings anything back. |
| A hike whose track is missing or deleted | A hike with no line. |

On the phone:

- Hikes are in the `journal` database and tracks in `spoorsny-tracks` (IndexedDB). The move writes the new
  shape, checks it (same count of walks, every point count equal), then switches. The old stores are left
  untouched for one release as a copy to fall back on, and removed in the next.
- If the check fails the app stays on the old stores, says nothing has changed, and reports it (Sentry).
- `visible` carries over, so lines that were on stay on.
- A phone that moves while offline and syncs later meets the server's own moved copy with the same ids. The
  ordinary rule decides between them (newest `updatedAt`; a greater figures mark for figures).

A hike that has no line keeps the figures it already shows (distance, climb, profile, shape in `summary`):
they are stored on the hike as its figures, with the lowest mark. Nothing a hike's page shows today goes blank.

If the move fails on a phone: Hikes and Routes to follow say that the update could not be finished, offer Try
again and Export everything, and nothing syncs. The old pages are not kept alive. Recording still works; a
recording waits in the recorder, as an unsaved one does now, until the move has succeeded. (My call.)

An export file from before the change (version 3: hikes and tracks apart) is read through the same rule.

On the server: the migration runs in one transaction. It copies each track's existing hide-zone ids onto its
hike before the new trigger exists, so no line is cut at a different circle than before. It gives every hike
it changes a new revision, or a device past its cursor would never be sent the lines. Before it is run live, it is run on a Neon branch of
the live database and the counts compared, and a branch of the live database is kept as the way back.

## Sync

- One sync for hikes: the hike's file goes up first, then its record, as tracks do now; coming down, the
  record first and the file after. A record from the server never drops points a phone holds.
- One sync for routes to follow: the present track sync, renamed, less the hike parts.
- The rules that took five review rounds on 30 December stay exactly as they are, now in one place: figures
  are replaced only by a greater mark; a height read from part of a map is never marked complete; times are
  compared as times (the server keeps microseconds, the app milliseconds).
- Deleting a hike deletes its line and file. There is no line without an owner.

## What the hiker sees

### The menu

```
Your record
  Hikes                12
  Places you've been   34

Planning
  Routes to follow      3
```

Hikes shows with or without an account. The counts are this phone's own.

### Hikes (`/hikes`)

- Title, then one line of totals: "23 hikes · 214 km · 11,480 m climbed".
- A search box (titles, route names, area names, the hiker's words).
- Filters as chips: year, region, with photos, who sees it.
- "Group by": date (months, newest first, each heading with its own count and distance) or area (regions
  as folded groups with counts). Sort within: newest, longest, most climb.
- A row: a small drawing of the line's shape (from the simplified line; a plain mark where there is none),
  the title, then day, distance, climb and time, then area, who sees it and how many photos. An eye button
  puts the line on the map or takes it off.
- "Show these on the map" and "Hide all" act on what the filter shows. No other bulk actions.
- Open rows on the page, no boxes (the lighter look of 28 December). Works with no signal.
- The totals count every hike and add up the figures of those that have them. A hike logged by hand adds to
  the count only, as on the Profile. (My call.)
- Empty: says what a hike is and offers Record (app). Logging a hike by hand stays on a route's page, where
  the form is; the empty page says so.

### One hike (the present `/hike` page, extended)

Title, day, area, who sees it; the map picture; Move start or end (two handles on the line and its height
graph, with the figures changing as they move, and Save); distance, climb, time (start to end leads, moving time is a
breakdown); photos, words, landmarks passed. Edit opens the title and description form, which today exists
only on the track page for a hike off a written route. Then Show on map and Follow again (with reverse), and quieter:
Change who sees it, Export GPX, Delete. Deleting asks once and says the line goes too.

### Routes to follow (`/routes`)

Import GPX on top; the same rows (shape, name, distance, climb, an eye button). A route's page: Show on map,
Follow, Follow in reverse, Export GPX, Delete, and **I walked this**, which makes it a hike (asks the day and
who sees it) and takes it out of this list. `/tracks` forwards here.

### Recording

Saving a recording always saves a hike. The choices that send a recording "to My tracks on its own"
(`EndHikeSheet`, `UnsavedTrack`, `TrackButton`) go: a recording kept without the hike form is a hike only the
hiker sees, titled by its day.

### The map

- Hikes switched on: a thin fynbos-green line (`--ks-accent-fill`, about 2.4 px, 70% opaque) under the map's
  labels.
- Tap one: it thickens with a pale casing and a small card names it (title, day, distance) and opens it.
- Routes to follow switched on: a dotted dark line, so planned never looks like walked.
- The purple (`TRACK_COLOUR`) goes. The recording, the way still to go and following keep their colours.
- A newly saved hike is switched on; older ones stay as they were.

### Words elsewhere

"Your hikes here" on a route's page becomes "Hikes here". Settings, Account, the privacy policy and the
export say hikes and routes to follow, never tracks. Android's open-with for a GPX file lands in Routes to
follow.

## Testing

- The moving rule: one table-driven test set, run against both the phone's and the server's code, covering
  every row of the table above.
- Two devices: a multi-round test against a fake server that models the real accept rule, with one device
  moved and one not yet, each going first, online and offline.
- Server: the migration on a copy of real data; hidden ends still hidden for every hike after it.
- The marks: figures of the part between them; nothing outside them in anything another person is sent,
  with hidden ends on and off.
- Browser tests tagged `@core` for: moving a hike's end, the Hikes list (group, filter, search, eye), a hike's page actions,
  Routes to follow (import, follow, I walked this), a recording saved as one hike, lines on the map.
- Locally the core suite runs at three workers or fewer, one suite at a time, built by Playwright.

## Release order

1. A Neon branch of the live database as the way back.
2. The server, with the migration and the new API.
3. The website and the app build, together, straight after. Between 2 and 3 the old site's hike and track
   sync fails and retries; nothing is lost.
4. The owner's phone: install, open, check Hikes and Routes to follow against what was there.

Each step that publishes needs the owner's yes.

## Left to the builder

- Exact column names, the SQL of the migration and the shape of the phone's new stores.
- Whether the points stay in the existing IndexedDB store under a new name or move to the journal database.
- The look of the row's shape drawing and the empty states, within the app's palette and type.
- How the area of a hike is found (its route's area, else the region its line's box falls in).
- Splitting the work into steps that each leave main shippable.
