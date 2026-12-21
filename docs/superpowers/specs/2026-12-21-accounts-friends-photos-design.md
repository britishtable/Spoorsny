# Accounts, friends and photos

Step 2 of the launch plan (`2026-12-21-launch-design.md`). Agreed with the owner on 2026-12-21,
except where a line is marked *(my call)*: those are the designer's, for the owner to check.

## Why

The launch needs accounts that mean something before strangers arrive: your hikes and the places
you've been, kept safe on the server, and friends who see them, react and comment. These features
are free, and they shape how hikes, places and reviews are stored, so they come before premium.

## Where things stand

- The server stores **hikes** (`hike` table, V4) through a revision-based sync that works offline
  (`PUT /api/v1/hikes/{id}`, `GET /api/v1/hikes?since=`, last write wins on `updatedAt`). Every
  hike must name a known route (`route_id` NOT NULL, FK). A hike's review is a field on it.
- `visibility` and `notes_visibility` (PRIVATE / FRIENDS / PUBLIC) exist but mean little: there are
  no friends yet.
- **Recordings and imported GPX** live only on the phone, in My tracks (IndexedDB
  `spoorsny-tracks`), separate from the journal's hikes. A new phone loses them.
- Places, photos, friends, reactions, comments, blocking and content reports don't exist.
- The written places are the guides' landmarks (`app/static/data/landmarks-<region>.json`,
  131 in Cape Town alone; peaks, caves, huts, waterfalls, history and more). They carry a name, a
  kind and a position, **but no stable id**.
- The server is one 512 MB Fly machine with Neon Postgres (PostGIS on). The maps already use the
  R2 bucket `spoorsny-tiles` in the `studenttrove` Cloudflare account.

## Goals

1. **Your hikes are safe and complete on your account.** A hike can have a track, recorded or
   imported, and needn't follow a known route. A new phone gets everything back.
2. **Friends.** Find people by name (if they allow it) or by an invite link or QR code. Requests
   must be accepted.
3. **Friends see your finished hikes**: the line, the stats, photos pinned along it with their
   descriptions, and your review. They can react and comment.
4. **Photos and a description** on a hike and on a place visit.
5. **"Been here"** on the written places, ticked from your track or by hand without a hike.
6. **A profile** with your hikes, places and stats.
7. **Report and block** work before anyone can interact.

## Non-goals (at launch)

Followers, a public feed of strangers, direct messages, groups or clubs, push notifications
*(my call: in-app only; push comes with premium's watch-list alerts)*, a public photo gallery on
route pages, "been here" on unwritten map names, and premium limits. Photo bytes are counted per
account from the start, so step 4 can set the free allowance without moving anything.

## Anti-goals: this fails, however well it works, if

- a shared hike or photo gives away someone's home or where their car is parked;
- a stranger can pester someone who didn't ask to be found;
- a track or photo is ever lost, including by a sync conflict or a failed upload on a mountain;
- the small server falls over because large files pass through it.

## Decided by the owner

- **Friends see the whole line** of a shared hike (option A). A per-hike "hide the ends" removes
  about 200 m at the start and finish from what others see; the owner always keeps the full line.
- **Search by name plus invite links.** Each person can switch name search off.
  Searchable starts **off**. The first time someone opens Friends, they're asked once, with the
  switch right there.
- **"Been here" covers the written places only**, ticked automatically when a finished hike's line
  passes near, and also by hand with no hike ("I've been here" on the place's card).
- **New hikes are shared with Friends by default**, and **every track in My tracks is backed up**
  to the account, privately (both 2026-12-21, after the builder check).
- **Build approach A:** the phone shrinks photos and strips their location data, then uploads them
  and tracks straight to R2 with short-lived signed URLs. The server keeps the records, a
  simplified line and the stats, and never carries the files.

## Approaches considered

- **A. The phone prepares files and uploads them straight to R2** (chosen). Keeps the 512 MB server
  cheap and responsive, and an upload interrupted on a mountain costs the server nothing. More of
  the code is in the app, and the server trusts the phone to strip location data. That only affects
  the uploader's own photos, so a bad client can only expose itself.
- **B. Every upload goes through the server**, which re-encodes and strips. One place for the rules,
  but every byte crosses the small Fly machine, and slow uploads tie up requests.
- **C. As A, but full tracks in Postgres.** One fewer moving part, but Neon storage costs more than
  R2, and full-detail tracks are large.

## The design

### What a hike is now

- `route_id` becomes **optional**. A hike can follow a route, a drawn route, or nothing.
  *(My call: drawn routes stay on the phone for now; a hike made from one just carries its name.)*
- A hike can carry **one track**. The phone keeps My tracks as its library. Saving a finished
  recording now also creates a hike with that track attached, in one step: name, optional route,
  visibility, then done. An imported GPX can be "Add as a hike". *(my call)*
- New fields: `title` (for hikes with no route), `description` (the hike's story; the existing
  `notes` stays the private journal note), `hide_ends` (boolean), and the track's stats:
  `distance_m`, `ascent_m`, `moving_s`, `bbox`.
- **Notes become always private** *(my call)*. `notes_visibility` and its picker in `HikeLog.svelte`
  are retired; the column is kept but ignored. No feature ever showed notes to anyone else, so
  nothing shared disappears. The description is what others read.
- **Default visibility for a new hike: Friends** (owner, 2026-12-21; today every hike starts
  private, so this is a change). A Settings choice lets a person change their own default. Planned hikes (no `finished_at`) and
  live position stay private whatever the setting: the server never shows an unfinished hike to
  anyone else.
- Reviews stay a field on the hike, and stay public on route pages as built in November, whatever
  the hike's visibility.

### Tracks

- The phone uploads the **full track** to R2 as gzipped JSON (points with time and height, and the
  segments), under a private key `tracks/<userId>/<hikeId>-<n>.json.gz`.
- It sends the server a **simplified line** (Douglas–Peucker at about 5 m, at most 2,000 points)
  with the hike. The server stores it as a PostGIS `geography(MultiLineString)` and uses it to draw
  the hike for friends and to tick places.
- **Hide the ends:** the server trims the simplified line by `hide_ends` before sending it to anyone
  but the owner. The full track file is only ever signed for its owner. Photos pinned inside a
  hidden end lose their pin for others (the photo still shows, unpinned).
  *(My call: `hide_ends` is on by default whenever the start or the end is more than 300 m from
  every route's start or end and every written place; otherwise off. The person can change it.
  The default is worked out on the phone, which has the route lines; the server only stores the flag.)*
- A hike with no track shows friends its route's line if it follows a route, and no line otherwise.
- **Upload order:** track file first, then the hike record that points to it. A hike whose file is
  missing on the server shows "track still uploading" to its owner, and nothing broken to friends.
- **Every track in My tracks is backed up**, not only those on a hike (owner, 2026-12-21). Library
  tracks are always private: only their owner sees them. They sync like hikes (a record per track,
  the file in R2), so a new phone gets the whole library back. On the first sign-in after this
  update, tracks already on the phone upload too. A hike's track and its library track are the
  same file, never two copies.
- The phone keeps its copy until the server confirms the upload. "Free up space" may remove a local
  copy only once it's confirmed.

### Photos

- A photo belongs to a hike or to a place visit. It has: an id (made on the phone), a description
  (up to 500 characters), a taken-at time, and an optional pin. Hike photos are pinned on the line at
  the nearest point at the time they were taken; visit photos are pinned at the place.
- **The phone prepares each photo:** about 1,600 px on the long side plus a 400 px thumbnail, both
  re-encoded (JPEG or WebP at about 80%). Re-encoding removes EXIF, including GPS. The original
  never leaves the phone. *(my call on sizes)*
- **Upload:** the phone asks `POST /api/v1/media/uploads` for signed PUT URLs (valid 15 minutes),
  uploads both sizes to R2 under `photos/<userId>/<photoId>/{full,thumb}`, then records the photo
  through sync. The server checks the objects exist and records their byte sizes before it
  accepts the photo.
- **Queue:** photos and tracks wait in an on-phone queue until there's signal, with a Settings
  option "Upload photos on Wi-Fi only" (off by default). The queue survives restarts and retries
  with backoff.
- **Viewing:** the bucket is private. The server signs GET URLs (valid one hour) only for viewers
  allowed to see the photo's hike or visit. *(my call: a new private bucket `spoorsny-media`, kept
  apart from the public tiles bucket)*
- A profile picture is a photo of the same kind, shown at thumbnail size.

### On the website *(my call)*

The website does everything except record: view, edit, add hikes from a GPX file, tick places,
friends, comments, and add photos. On the website, uploads happen while the page is open: the page
says what is still uploading and warns before it's closed. There's no Wi-Fi-only setting there.
HEIC photos the browser can't read get a plain message asking for a JPEG. R2's cross-origin
settings allow `https://spoorsny.app`, the Capacitor app's origin, and the local dev origin.

### Places and "been here"

- **Stable place ids.** Each landmark gets an `id` (`<region>/<slug of name>`, made unique within a
  region), added once to the landmarks files and never changed after that. The data checks fail if
  an id disappears or changes. The server loads places like it loads routes (a `place` table filled
  at start-up from the published landmarks).
- **From a track:** when a hike with a line is saved, the server ticks every place within **50 m**
  of the line, or **100 m** for peaks and viewpoints *(my call)*, and links each visit to the hike.
  This is recomputed when the hike's line changes; unticking such a visit by hand is remembered and
  not undone by the recompute.
- **By hand:** "I've been here" on any written place makes a visit with no hike: an optional date
  (a full date, a month or just a year), an optional description, and photos.
- **A visit ticked from a hike has its hike's visibility** and follows it when the hike's changes, so a
  private hike never reveals a trip through its places *(my call)*. A visit ticked by hand has its
  own visibility, starting at the person's hike default.
- Unticking removes the visit and its photos. A hike-linked visit's hike is untouched.

### Friends

- **Name search:** `app_user.searchable` (default false). Search needs at least 3 characters,
  matches the start of any word in the display name, and returns at most 20 people: name, picture
  and mutual-friend count *(my call)*. People who blocked you, or whom you blocked, never appear.
- **Invite links and QR codes:** `spoorsny.app/f/<token>`. Opening it while signed in makes you
  friends at once, because handing out the link is the consent. A link lasts 7 days and can be reset
  at any time *(my call)*. Signed out, the link leads through sign-up and then completes.
- **Requests:** at most 20 waiting from one sender at a time *(my call)*. The person sees them
  under Friends and accepts or declines. A decline is silent. Either friend can remove the friendship
  at any time, also silently.
- **Strangers see only your display name and picture**, plus whatever you've set to "everyone":
  your Everyone hikes and visits appear on your profile to anyone who reaches it, from search or
  from your public reviews.

### Seeing friends' hikes, reacting, commenting

- **Friends' hikes:** a "Friends" page lists friends' finished hikes and visits that are shared
  with friends or everyone, newest finished first, paged. Each shows the name, the title or route,
  date, distance, climb, time, the first photos and the counts of reactions and comments. Opening
  one shows the line on the map, all its photos pinned, the description and the review.
  This needs signal; your own hikes work offline as now.
- **Who may see what** is one rule on the server, used everywhere: you are the owner; or it's
  Everyone; or it's Friends and you're friends; and in every case neither has blocked the other,
  and the hike is finished.
- **Reactions:** one kind at launch ("well done"), one per person per hike or visit *(my call;
  stored with a `kind` column for more later)*.
- **Comments:** only from people who can see the item, and only friends, up to 1,000 characters.
  A comment's author can edit or delete it. The item's owner can delete any comment on it.
- **Notices:** in-app only. A dot on Friends for new requests, and on a hike for new reactions or
  comments.

### Profile and stats

Your profile shows your picture and name, your hikes (newest first), your places grouped by area
("Cape Town: 23 of 131"), and stats: hikes, distance, climb, and places this year and in total.
Others see the same page, cut down by the visibility rule.

### Report and block

- **Block** from a profile, a comment or a request: it removes the friendship and any pending
  requests, hides each person from the other everywhere, and stops requests, reactions and comments.
  A blocked person is not told. Blocks are listed in Settings and can be undone.
- **Report** a profile, a hike, a visit, a photo or a comment, with a reason (spam, abuse or
  harassment, inappropriate photo, revealing someone's location, other) and an optional note. Each
  report emails `developer@studenttrove.co.za` through the existing Mailer, and appears in an
  admin-only list, where an admin can hide the item. The reporter doesn't see the item again
  *(my call)*.

### Deleting and exporting

- Deleting a hike, visit or photo removes its R2 objects. The deletion is recorded first, and a
  daily job sweeps R2 objects that no longer have a record, so nothing is left behind if a call fails.
- Account deletion extends to tracks, photos, visits, friendships, requests, blocks, reactions,
  comments and invite tokens. Content reports *about* the person are kept without their name.
- Data export includes the hikes with their full tracks (GPX), visits, and photos. It stays built on
  the phone or page (`app/src/lib/journal/io.ts`), fetching the person's own files through signed URLs.
- The privacy policy is updated for photos, tracks, friends, search and blocking before plan 2 ships.

## Storage and cost

R2 storage is about $0.015 a GB a month, with the first 10 GB free and no charge for downloads.
A photo pair is roughly 400 KB, and a full track is roughly 100–300 KB gzipped. The closed test
(50 hikers) will fit in the free 10 GB. Photo bytes are counted per account for the later premium
allowance.

## Build order

Each one is its own plan, and each can ship alone:

1. **Hikes and tracks on the account:** route optional, new fields, My tracks backup (including
   the tracks already on phones), the media bucket, signed URLs, the upload queue, deletion and the sweep.
2. **Friends:** search and the opt-in, invite links and QR, requests, block, report, and the
   privacy policy update.
3. **Photos** on hikes, with descriptions and pins.
4. **"Been here":** place ids, the place table, ticking from tracks and by hand, and visit photos.
5. **Friends' hikes, reactions, comments, and the profile with stats.**

## Left to the builder

Table and endpoint names, the sync wire format for the new fields, the exact simplification
tolerance, retry timings, how the upload queue is stored on the phone, and the admin list's layout.
The Android share-sheet and camera details, as long as originals never leave the phone.
