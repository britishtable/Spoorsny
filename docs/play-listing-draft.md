# Play listing, drafts

Drafted 2 January 2027 for the closed test. Every claim was checked against the app as it is on `main`
that day; recheck the numbers before publishing.

## Entered in Play Console, 2 January 2027

| Part | State |
|---|---|
| Listing: name, short and full description | Saved as a draft |
| Icon, feature graphic, four phone screenshots (`docs/images/play/`) | In the draft |
| The listing's last step: no AI label (owner's answer), saved | Ready to send for review |
| Privacy policy URL | Saved |
| Ads: none | Saved |
| Category: Maps & Navigation | Saved |
| Contact details, tags | Not entered: the owner's |
| Data safety | Entered as below and saved. Account and data deletion links both point at the privacy policy |
| Sign-in details | The owner's: it takes a reviewer account's sign-in and password |
| Target audience | Waits for sign-in details: the console will not open it before |
| Content rating | The owner's: it takes a contact email and is sent to the rating body on submit |

The screenshots are of the live site at a phone's size, signed out. Better ones, from the Play build on a
phone (hiking mode, a recorded hike, downloaded maps), can replace them at any time.

## Store listing

**App name** (30 characters at most)

> Spoorsny: Hiking South Africa

**Short description** (80 at most)

> Offline hiking maps, trail guides and hike recording for South Africa.

**Full description** (4,000 at most)

> Spoorsny is a hiking app made for South Africa. It shows you where the trails are, what they're like,
> and where you are on them, with or without signal.
>
> FIND A HIKE
> • Nearly 700 routes in 24 regions, from Table Mountain and the Cederberg to the Drakensberg, the Garden
>   Route, the Wild Coast, Magaliesberg and the Soutpansberg.
> • Written guides for the most-hiked areas, with distance, climb and a walking time.
> • Choose by what you're after: day hikes, scrambles, multi-day trails, or just explore the map.
> • A detailed topographic map: paths, contours, peaks, rivers, huts and gates.
>
> ON THE TRAIL
> • Download a region and the map works with no signal at all.
> • See where you are on the route, how far is left, and when to turn back to be down before dark.
> • Record your hike in your pocket, with the screen off.
> • Tap the map to see what's around you.
>
> KEEP YOUR HIKES
> • Each walk is kept with its line, distance, climb, time and photos.
> • Bring in routes as GPX files and follow them.
> • Tick off the places you've been.
>
> WITH FRIENDS, IF YOU WANT
> • Share a hike with friends or keep it to yourself: you choose for each one.
> • Hide where a hike starts and ends.
> • Say well done and comment on friends' hikes.
>
> HONEST ABOUT YOUR DATA
> • No adverts and no tracking.
> • Most of the app works without an account. What you record stays on your phone unless you sign in.
> • Delete your account and what it holds at any time.
>
> FREE, WITH PREMIUM IF YOU WANT MORE
> Spoorsny is free, with one region's map to keep on your phone. Spoorsny Premium adds every offline
> region, more photos on each hike and a supporter badge.
>
> Many route descriptions are by Mountain Meanders, shared under CC BY-SA 2.5 ZA. Map data © OpenStreetMap
> contributors.
>
> Maps and guides are an aid, not a guarantee. Conditions change: check before you go, and tell someone
> your plan.

**Category:** Maps & Navigation. (Health & Fitness is the other candidate; navigation is what the app is
used for on the day.)

**Tags to pick in the console:** Hiking, Maps, Outdoors, GPS.

**Contact details:** the same ones your other Play apps show. Not written here on purpose.

**Privacy policy URL:** https://spoorsny.app/privacy

## Graphics still to make

- Icon, 512 × 512: exists (`app/static/icons/icon-512.png`).
- Feature graphic, 1024 × 500: made (`docs/images/play/feature-graphic.png`): the icon, the name and one line.
- Phone screenshots, at least 2, ideally 6, from the Play build on your phone:
  1. The map of a region with routes
  2. A route's page with its description and profile
  3. Hiking mode with the turn-back time
  4. A hike's page with its line and photos
  5. Downloaded maps
  6. Friends' hikes

## Data safety form

From the privacy policy as published. Confirm each before submitting: these are statements you make.

| Question | Answer |
|---|---|
| Does the app collect or share user data? | Yes, collects |
| Is all data encrypted in transit? | Yes |
| Can users ask for their data to be deleted? | Yes: in the app, and at the privacy policy's address |
| Is data shared with third parties? | No. Processors acting for us (hosting, email, purchases) are not "sharing" in Play's sense |

Data types collected, all only for an account, all optional unless marked:

| Type | Collected | Why | Required? |
|---|---|---|---|
| Email address | Yes | Account management | Required for an account |
| Name (display name) | Yes | App functionality | Required for an account |
| Precise location | Yes: the lines of hikes you sync | App functionality | Optional (the app works signed out) |
| Photos | Yes: those you add to a hike, and a profile picture | App functionality | Optional |
| Other user-generated content | Yes: notes, comments, reviews, reports | App functionality | Optional |
| Purchase history | Yes: the Premium plan and its dates | App functionality | Optional |
| Crash logs and diagnostics | Yes, with positions and names stripped | Analytics (fixing errors) | Optional (a switch in Settings) |
| App interactions | No | | |
| Device or other IDs | No | | |

Not collected: contacts, messages outside the app, financial details (Google holds the card), health
data, browsing history, advertising ID.

## Content rating questionnaire

Category: Utility, Productivity, Communication or Other.

| Question | Answer |
|---|---|
| Violence, sexual content, profanity, drugs, gambling | No to all |
| Can users interact or exchange content? | Yes: comments on friends' hikes, public route reviews and reports |
| Does the app share the user's location with other users? | Yes: a hike's line, only with the people the user chose, after the hike |
| Can users buy digital goods? | Yes: a subscription |
| Is user content moderated, and can users block and report? | Yes: report and block are in the app |

Expect a rating of Everyone or Teen because of user interaction.

## Other App content declarations

| Declaration | Answer |
|---|---|
| Ads | No ads |
| App access | Most of the app needs no sign-in. Give the reviewers a test account's details for the signed-in parts |
| Target audience | 18 and over (13+ at the least; not designed for children) |
| News app, health app, financial features, government app | No |
| Location permission in the background | Yes, declared: recording a hike with the screen off. Needs Play's short video and explanation |
| Foreground service | Location, for the same reason |
| Data deletion | Web link for deleting an account: the privacy policy's section on deletion |

## Closed test

- One tester code for everyone, with a cap and an expiry, sent as `spoorsny.app/t/<code>`.
- The invitation says: what Spoorsny is, that Premium is free for the test, what to try (find a hike,
  download its map, record a walk), and how to tell you what went wrong.
