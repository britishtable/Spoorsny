# Hidden zones: hiding the ends without giving away their centre

Built 2026-12-24 on `social-wave1`, before friends' hikes shipped. Code: `V25__hide_zones.sql`,
`hike/HiddenEnds.java`. Tests: `HiddenZonesTest`, `SharedLinesTest`, `SharedHikeApiTest`, `VisitAccessTest`.

## The weakness

The server left off everything within 300 m of a track's first and last point. A circle of a known size
centred on the true start is found from where the line stops: one loop from home gives two points 300 m
from the door, and a few hikes give the door.

## The design

Each person has a **zone** for each place their tracks start or end. A zone is a circle whose centre is a
random distance and direction from the place, chosen once and kept. Every track with an end there is cut at
that same circle.

| Number | Value | Why |
|---|---|---|
| Offset of the centre | 50 to 250 m, even over the area | The place may be anywhere in a ring of **about 19 hectares** (188,500 m²), no spot likelier than another. At least 50 m so that somebody who simply marks the centre is never at the door; it costs 4% of the area |
| Reuse | An end within 150 m of the spot the zone was made for | GPS scatter of up to 75 m each way, the door one day and the gate the next |
| Radius | 700 m = 250 + 150 + 300 | The 300 m promise holds for every end that uses the zone, wherever in reach it is |

What it costs: each end loses between 450 and 950 m of line for the place itself, where it lost 300 m.

- **When zones are made.** A database trigger gives a track its start and end zones whenever its line is
  written, by whatever code. The oldest zone that fits is used, so saving a track again changes nothing.
- **The offset is stored, not derived**, so there is no secret whose loss or change would move the zones.
  It comes from the database's secure random source (`gen_random_uuid`), not `random()`, whose next values
  can be worked out from earlier ones, and offsets can be seen at places everyone knows.
- **What is stored:** the person, the centre, the radius, and the *anchor*: the true end the zone was made
  for. The anchor is never sent to anyone and never leaves the database. When the last track using a zone is
  deleted the anchor is forgotten; the centre stays, so a later hike from there is cut at the same circle
  (a zone without an anchor serves any end it hides 300 m around). Deleting the account, or claiming one that
  was never verified, deletes its zones. The owner's export holds the track, which already says all of it.
- **Who is cut:** the line, the box around it, photo pins and the places a hike ticks (still switched off)
  all use `HiddenEnds`. The owner always gets the whole line. With hiding off, everyone gets it.
- **Fails closed.** Every read checks that both zones exist, are the track owner's, and hide 300 m around the
  end. If not: no line, no box, no pins, no figures, no ticks. If making a zone fails, the track is still
  saved, and the next write tries again.
- **Existing tracks** get their zones inside migration V25, which runs before the new server answers a
  request. A track the old server writes during the changeover gets its zones from the trigger.
- **The figures are for the part shown.** See "Distance, climb and time" below.

## Thinking like an attacker

Assume they know this document, the centre and radius of every zone they see (they can fit both exactly), and
the street map, and have as many accounts as they like.

| What they try | What they learn |
|---|---|
| A loop, or an out-and-back | The circle. Its centre is 50 to 250 m from the start, in an unknown direction: 19 ha |
| Many hikes from one home | The same circle again. The hundredth hike adds nothing |
| Home to somewhere else | One circle at each end, with unrelated offsets |
| A known trailhead | That zone's offset, exactly. Each zone draws its own, so nothing about home. (Sharing one offset between a person's zones would have given home away here) |
| Making a hike of their own near a victim's home, to test for the victim's zone | Nothing: zones are never shared between people. That is also why two people in one house have two zones |
| A hike wholly inside the zone, or a very short one | No line, box, pins or figures |
| A friend's view against a stranger's | The same data. Accounts together know no more than one |
| Photo pins and the box | Pins inside the zone are not sent, so none marks the gap between 300 m and the edge. The box is the sent line's |
| Ticked places | Not sent today. When they are, one inside the zone, or not shown to be outside it, is the owner's only |
| Going away and coming back: deleting the tracks | The next hike uses the same circle |

**Distance, climb and time.** These did give it away. The whole distance less the visible length is the
length of road between the edge of the zone and the door; with a street map that leaves a handful of
houses, and a second hike leaving by another road leaves one. Rounding does not help, because many hikes average it
out. So others are given each figure multiplied by the share of the line they see (distance to 10 m, climb to
10 m, time to the minute), and the hike's page says so. What can be worked out from them is the hike's average
pace and steepness, not how much was cut.

**When someone was out.** Friends are told a hike's day and never a clock time. The friends' list used to give
the time of finishing twice over: its "next page" code was base64 of the exact time, and its order was the order of
finishing, so an attacker's second account could add hikes finished at chosen times and see where a friend's fell
among them. The list now goes by the day shown and then by the hike's id, which is random, and the code holds that
day and id. `FriendsHikesApiTest` decodes it.

## What still leaks

1. **Two people who start from one house and both share.** Two circles, and the house is in both rings. By
   simulation the area falls from 19 ha to about 7 ha (1 time in 20, to 2 ha or less). Three people: about 4 ha.
   Five: about 1.5 ha. Sharing zones between people would fix this and would let anyone probe for a
   stranger's home, which is worse.
2. **A second zone for the same home.** If someone's first zone was made for a spot about 150 m from home, some
   hikes may use it and others a zone of home's own. An attacker who guesses both are one place is left with
   about 13 ha (1 time in 20, 3 ha or less; worst of 200 trials, half a hectare). It cannot grow with the number of hikes.
3. **What is on the ground.** 19 ha of suburb is a neighbourhood. On a farm the only house inside the ring is
   the house. No circle of this size can help there.
4. **The way in.** The roads a person leaves the zone by hint at the side they live on.
5. **Passing home in the middle of another hike.** A hike is cut at its own two ends. One that starts and ends
   elsewhere and calls in at home mid-walk shows that visit. Cutting every hike at all of a person's zones
   would fix it, put gaps in hikes that merely pass an old trailhead, and show strangers a gap where a
   friends-only hike began. Not done.
6. **A hike with hiding switched off** shows the place whatever the others hide. The switch now says so.
7. **Climb.** Someone with a good height map could compare it with the average steepness. The noise in recorded
   climb (10% or more) is worth a kilometre on a 10 km hike, so this is weak even over many hikes.
8. **What the person writes**, in a title, a description or a photo.
9. **Pictures already shared**, or shared from an older version of the app: see below.
10. **When a photo was uploaded.** A photo's signed link goes straight to storage, which answers with the file's
   `Last-Modified`. With signal that is soon after the photo was added, so a photo taken on the walk says roughly
   when its owner was out. A signed link cannot leave the header off: it takes serving photos to other people through
   something that drops it (a small worker in front of the bucket, or the server). Not done.
11. **When a hike turns up.** A friend who keeps the list open sees a hike appear when the phone syncs it.

## The phone's summary picture

Decided by the owner on 2026-12-24, with the 700 m radius: the picture a hiker shares uses the server's line and
figures (`GET /hikes/{id}/without-ends`, the owner's only, always cut, whatever the server has for "hide the ends";
`hike/share-picture.ts`). Before that it drew the phone's 300 m cut beside the whole figures, and gave both away.

| The hike | The picture |
|---|---|
| Ends hidden, on the account, reached | The server's line, its distance, climb and time, and "Start and end not shown" |
| Ends hidden, and no signal, no account, or not synced yet | The name and day only |
| Ends hidden, and the whole walk inside the hidden area | The name and day only |
| Ends not hidden | The whole line and figures, from the phone |
| No recording | No line; the route's planned figures and the time taken, which is what friends are told. On no route, the time only |

Whole figures are left out even when there is no line. Whoever can open the hike has the part shown and its
figures, and the whole distance, or the whole climb or time over the part's, gives the hidden length. The page says
under Share which of these it will be.

The phone still makes its own 300 m cut (`trimEnds`) for the small map and profile on the hiker's own summary
page. Nothing it makes is shown to anyone else. Pictures shared from app versions before this one still have the old cut.

## Measured on a local stack

The server started on a database at V24 with one of A's hikes in it, then again with V25, as a deploy does it.
A then walked two more hikes from the same start (about 20 m of scatter on each axis), one of them ending 4.8 km
away, and one round the block. Friend B and stranger C got identical lines, boxes, pins and figures; blocked D got 404s.

- B's three lines stop five times near A's home, all on one circle: fitted radius 701.2 m, worst miss 0.33 m.
- **The fitted centre is 252 m from A's true start.** The same fit on the same walks under the old rule lands 5 m
  from it.
- The nearest visible point to any true end was 538 m away. Pins at about 385 m from home were withheld.
- Whole and shown distances: 6.90 and 5.62 km, 7.75 and 6.34 km, 5.80 and 4.25 km.

That is one draw of the offset. `HiddenZonesTest` repeats it for forty people: every fitted centre is 47 to
253 m out, with no favoured direction.
