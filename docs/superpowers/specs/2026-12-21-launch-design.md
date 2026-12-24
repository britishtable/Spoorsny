# Spoorsny's first launch: what it needs, and premium

Agreed with the owner on 2026-12-21. Replaces the rule in
`2026-11-18-platform-and-release1-design.md` that there is no public launch until all six releases
are done. That document's principles and privacy rules still stand.

## Why

The app is strong in its five Western Cape regions. Against AllTrails and the local apps (Forge,
CapeNature's maps partner, with trails across the country; Trailblaze; Hilltrek; Hika) it leads on
written depth: sourced write-ups, closures in the managing body's words, graded scrambles,
multi-day hikes day by day, and Explore. It is behind on coverage (five regions against the whole
country), iPhone, social features, a proven recorder, onboarding, and recognition.

The owner intends the app to make money, published by their registered business, Student Trove.

## Goals at launch

Launch on the web and Android (owner, 2026-12-21). The iPhone follows.

1. **The whole of South Africa.**
   - Map and OpenStreetMap trails everywhere, one downloadable region at a time, through the
     existing build pipeline and the country backdrop.
   - Written guides in the most-hiked areas only. Proposed: the Drakensberg, the Garden Route and
     Tsitsikamma, the Magaliesberg and the Mpumalanga escarpment, on top of the five regions now.
     The owner chooses the final list.
2. **Recording that just works.**
   - First, the owner's screen-off walk of 20 minutes or more proves the recorder.
   - Photos and a description on a hike, and on any place you stop.
   - "Been here" for places as well as routes.
3. **Accounts that mean something.**
   - A profile with your hikes, places and stats.
   - Friends you accept, not followers. See friends' finished hikes, and react or comment.
   - Reviews shown on routes (built in November).
   - Report and block, before strangers can interact.
   - Planned hikes and live position stay private by default.
   - A privacy policy that covers photos and friends, plus data export and account deletion
     (both exist).
4. **Polish and onboarding.**
   - First run: pick your area, download its map, and a plain explanation before each
     permission prompt.
   - A pass for speed on cheaper phones and for download sizes.
   - A round of bug fixing, design and accessibility.
5. **A closed test** through Play Store testing, with 20 to 50 real hikers, ideally from a club.
   It finds bugs, tests the price, and gives the social features some content before strangers
   arrive.

## Premium

All decided by the owner on 2026-12-21 unless marked.

**Offline maps:** one offline region free; every other offline region is premium, with updates
included. The map online stays free.

**Premium features:**
- Every offline region. (Offline search is not premium: it already works on every phone from the
  app's own data, and search finds safety information. Owner, 2026-12-22.)
- Personal time estimates, from your own pace, in planning and stats. (Changed 2026-12-22: the
  turn-back time and the finish time on a hike are free, as safety; see
  `2026-12-22-modes-and-launch-quality-design.md` 5.D1.)
- Saved routes: a watch list with push alerts when something changes, and the forecast for the
  day you've planned. Closure and fire notices themselves are safety, so they stay free and
  visible to everyone on every route.
- Trip planner for multi-day hikes: days and nights, packing list, permit and booking deadlines
  with reminders, shared with the people coming. Joining a friend's plan is free; making plans
  is premium.
- Water and heat planner: how much to carry, from time, climb and the day's forecast.
- Sun and shade along the route. (Changed 2026-12-22: whether you'll finish before sunset at your
  own pace is free on every hike, as safety.)
- Weather along the route: hour by hour at points and heights, including wind on exposed
  ridges. The free forecast stays as it is, and (changed 2026-12-22) the plain-words conditions
  per route before you go are free, as safety (5.D2 of the 2026-12-22 design).
- Turn-by-turn cues on any route, spoken or by vibration.
- A printable A4 PDF map of a route with a grid.
- Full photo storage (a generous free allowance otherwise).
- Stats: year in review, pace analysis (and heart rate from an imported watch GPX), personal
  goals and challenges.
- 3D and extra map layers.
- A supporter badge: a quiet thank-you, with no advantage.
- Later: satellite imagery (licensed, check prices first), a smartwatch app.

**Always free:** the route planner (drawing and sharing your own route is social), the written
guides and openly licensed content, safety (live position, reports, check-in, closure and fire
notices), search (online and offline), recording, friends, reviews, "been here", basic history, and exporting your own data
(a POPIA right).

**Purchase types** (prices are suggestions, to test in the closed test):

| Purchase | Price |
|---|---|
| 7-day trial | Free, with a reminder before the first charge |
| Monthly | R49 |
| Yearly | R399 |
| Closed testers | A lower yearly price kept for as long as they subscribe, about R299 |
| Lifetime | **Undecided.** If offered: about R1,399, for a limited time after launch. Decide after the closed test |

Kept simple on purpose: no family plans, trip passes, club plans or gifts at launch.

**How purchases work:** premium belongs to the account, so it works on Android and the website
alike; the server keeps the record. In the Android app, Google Play billing is required (a cut of
typically 15% on subscriptions). On the website, PayFast or Paystack. Check Google's current
policy on pointing app users to web prices before designing that. If photo storage proves
expensive, the same fair limit applies to every plan, lifetime included.

**Other income, later:** booking commission (guides, huts, farm permits, guesthouses), club
accounts, clearly labelled listings for reserves and operators. No adverts.

## The quality bar

Launch is decided by this bar, not by a date. Anyone paying expects an app that never lets them
down on a mountain. Agreed with the owner, 2026-12-21:

**It works where it matters**
- Recording has been proven on real walks: several hours with the screen off, on your phone and at least one cheap Android phone, with no gaps in the track.
- Everything needed on the trail works with no signal at all: the map, your position, recording, photos and the write-ups.
- During the closed test, at least 99.5% of sessions end without a crash. Google Play reports this figure itself.

**It's fast on ordinary phones**
- The map opens in under 3 seconds on a cheap Android phone, and panels respond without lag.
- Download sizes are shown before downloading, and nothing large downloads without asking.

**It's easy for someone new**
- In the closed test, someone who has never seen the app can find a hike, download its map and start recording, without help.
- Every screen has been reviewed for design, for dark mode and for screen readers.

**It's trustworthy**
- Every bug found in the closed test is fixed or deliberately deferred, and nothing that loses data or a track is left open.
- Payments are tested end to end, including cancellation and restoring a purchase on a new phone.
- Privacy settings work as promised, and reporting and blocking work.

**The closed test ends when** all of the above holds, and testers say they would pay.

## Non-goals at launch

Conditions beyond today's forecast and closures, check-in with escalation, completion lists,
track contributions. These stay as later releases.

## Later updates

Reserves, animal and plant information, birding, climbing and bouldering, using public
information only. Sightings keep the location blurring their sources already apply.

## Open, for the owner

- Which areas get written guides.
- Final prices, and whether to offer lifetime (after the closed test).
- A tax adviser's read on running subscriptions through Student Trove.

## Order

Each step gets its own design (for the owner to approve), then a plan, then the build, as
before. Nothing is built from this document directly.

1. The owner's recorder walk.
2. Accounts, friends and photos, which shape how hikes, places and reviews are stored.
3. Country coverage, in parallel, as build-pipeline work.
4. Premium: subscriptions and the offline-region limit.
5. Onboarding and polish.
6. The closed test, then launch.

## Where things stand (2026-12-21)

- Nothing in this plan is built yet. Step 1 waits on the owner's walk; step 2's design is the first
  thing to write in a new session.
- Already live: accounts (sign-in, password reset, deletion, privacy policy), reviews and reports
  from November, the native recorder, My tracks, five regions on R2, the purpose overviews.
- Still to check, carried over: the recorder's long screen-off walk, Google sign-in, email
  verification, terms of use, Apple enrolment (for later), the forecast height of 1,700 m in every
  region, and the two Overberg notes that say "may" (Perdeberg, Haarkapper).
