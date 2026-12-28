# A lighter look: pages without boxes

Date: 2026-12-28. Status: awaiting the owner's approval.

## Intent

The owner finds the app's pages "heavy and compact": most content sits in its own raised, rounded box
inside the page, so every screen is boxes within a screen. They want content to be part of the page
itself, the way a post is in a feed, with colour and spacing doing the separating. "Fresher" is the word.

This is the first of five pieces of work agreed on 2026-12-28. It sets the look that the next three are
built in (one place for your own hikes and tracks; the forecast panel; route drawing).

## What the owner chose

From the mockups in `.superpowers/brainstorm/look-2026-12-28/look.html` (git-ignored; open it to see them):

- **Friends posts: C, "open, with more air".** No box and no line around a post. The photo runs edge to
  edge. Distance, climb and time are set out as three numbers. The tabs are pills. The page is lighter.
- **Lists: B, "open".** Rows sit straight on the page with a thin line between them, under small
  headings. No surrounding box.
- **The menu: B, "open".** Plain rows under small headings; each row shows a little of what is behind it.

## Goals

- No page content sits in a box merely to group it.
- A friend's hike reads as a post: who, the picture, what it was, three figures, the reactions.
- The menu and every list look like one family with the posts.
- Light and dark schemes, the text-size setting and 44 px touch targets all keep working.

## Not in this work

- Joining "Your hikes" and "My tracks", and their new names. That is the next piece; here those pages only
  change their look.
- What the forecast panel shows. It only loses its boxes here; its overhaul is its own piece.
- Anything drawn over the map: the bottom sheet's own surface, route and place cards, map buttons, the
  hiking strip. Things that float over a map need a surface to be read against it, and stay as they are.
- Hiking mode.
- Route drawing and Premium.

## This fails, however well it works, if

- Text or a row becomes harder to tell apart from its neighbours than it is today, at 320 px wide or at
  130% text.
- A cream or terracotta tint appears. The palette stays green on stone with waymark yellow
  (`palette-fynbos` decision); the lighter page is a neutral near-white.
- A tap target shrinks below 44 px, or a focus outline disappears.
- Dark mode is left behind.

## Approaches

1. **Change the shared style once, then the three special screens (chosen).** Nineteen files build
   their lists with one class, `.ks-group` in `app/src/app.css`: a tinted rounded box with ruled rows.
   Redefining that class as an open list changes them all in one step. The friends post and the menu
   then get their own work. One change of look, shipped in three parts.
2. **A second set of classes beside the old, moved over screen by screen.** Safer per step, but the app
   would wear two looks for weeks, and every later piece of work would have to choose one.
3. **Redesign each screen from nothing.** The most freedom and by far the most work; it would also
   collide with the next three pieces, which redesign those screens' content anyway.

The owner handed over how it is built; 1 is my call, because the boxes come from one place.

## The design

### Colour and spacing (in `app/src/app.css`)

- The page colour, light scheme: `--ks-page` goes from `#f6f6f2` to `#fcfcfa`. Dark scheme unchanged.
- `.ks-group` becomes an open list: no background, no rounded corners, rows the full width of the
  column, a thin line between rows (not above the first, not below the last), row padding
  `0.85rem 0`. The line is today's `--ks-page-line`.
- `.ks-group-title` becomes a small heading: `--ks-text-xs`, upper case, letter-spacing `0.05em`,
  weight 600, the muted colour, `1.75rem` above and `0.25rem` below.
- `.ks-page` side padding goes from `1rem` to `1.25rem`.
- What keeps a tint or an outline, because it is a thing and not a grouping: buttons, text fields,
  switches, notices that warn or report a fault, dialogs, and anything over the map.
- `--ks-page-raised` stays for those. A component that used it only to group loses it.

### A friend's hike as a post (`FriendHikeRow.svelte`, the Friends page, a profile's hikes)

Top to bottom:

1. Avatar (34 px), the person's name in the ink colour at weight 600, and under it in small muted text
   when it was walked. On a person's own profile the avatar and
   name are left out, as now. The server gives only the day a hike was walked, not the hour, and the
   hour would tell friends when someone was out: so "Today", "Yesterday", then the date.
2. The picture, edge to edge (it breaks out of the page's side padding), 4:3. With more than one photo
   the pictures swipe sideways and small dots show which one is showing; only the photos the list
   already has (up to three) are in it, and a "+2" on the last says there are more inside. With no photo
   there is no picture and no placeholder: the post is shorter. The list's thumbnails are 400 px on
   their long side and would be soft at full width, so each picture is the photo's full file (640 px),
   asked for only as the post comes into view. The strip is not inside the link that opens the hike: a
   tap on a picture opens the hike, a sideways drag only moves the strip, and it can be moved by keyboard.
3. The hike's name, `--ks-text-lg`, weight 650.
4. Up to three figures side by side: the number in the ink colour, its label under it in small upper
   case: Distance, Climb, Time. A figure the hike does not have is left out, not shown as a dash.
5. What the walker said, if anything, and on the reader's own hikes who it is shared with: one muted line.
6. The reactions and comments in today's wording ("3 well done", "2 comments"); nothing new is counted.
7. "Logged by hand" and "Date not recorded", where they apply, join the muted line in 5.

Between posts: `1.75rem` of space and no line. The whole post opens the hike; the name and avatar open
the profile, as now.

The Hikes and People tabs become two pills: the chosen one filled with `--ks-accent-fill` and white
text, the other plain. They remain tabs to a screen reader.

### Lists everywhere else

Your hikes, My tracks, Been here, Settings, Downloaded maps, Account, Premium, Profile, the admin page
and the small pages (verify email, reset password) take the open list from the shared style. Each is
then looked at on a phone-sized screen and put right where the old box was doing a job the open list
does not: for example a row whose only edge was the box.

### The menu

The mockup drew the menu as a full page with rows it does not have. In the app it is a small panel that
floats over the map (`MapToolbar.svelte`), with one heading, "Your record"; Downloaded maps sits inside
Settings, and the Forecast row already shows the day's figures. So in this work the menu keeps its place,
its rows, their names and their order, and, floating over a map, its surface. What changes is inside it:
rows without rules or tinted groups between them, the small heading style from the shared change, more
room between rows, and a short muted hint on the rows that have a count the phone already holds ("Your
hikes", "Places you've been"): this phone's count, never a network call. Whether the menu becomes a full
page with more in it is decided with the next piece, which regroups and renames what is in it.

## How it ships

Three parts, each on main by itself once it passes:

1. The shared style and the page colour, with every list page checked.
2. The friends post and the pills.
3. The menu.

## Checks

- Each changed screen keeps its Playwright spec passing; the friends post has a test tagged `@core`.
- Screenshots of every changed screen at 320 and 412 px wide, light and dark, and at the larger text setting (1.25), read by
  a person before each part ships.
- Text contrast on the new page colour is measured, not assumed: muted text stays at 4.5:1 or better.

## Settled after a builder read this (my calls)

- A `.ks-group` that frames a question ("Delete the track?" on the tracks, profile and friend's-hike
  pages and in the photo viewer) keeps an outline: it becomes a new class, `.ks-ask-box`, with a
  1 px `--ks-page-outline` border and the card radius. A box that marks a question is a thing, not a grouping.
- Other boxes that are not `.ks-group` (`.profile`, `.own`, `VisitForm`, `FriendsIntro`, `.done`) are
  judged one by one by the same rule: a notice or a question keeps its edge, a grouping loses it.
- On "Places you've been" and a profile's places, each region is one `<details>`: they get a line
  between regions, and their inner lists lose the extra indent.
- `.ks-group-title` inside map cards (`CardBody.svelte`) keeps today's style; the new small heading
  applies on pages and in the menu only.
- `.ks-group` loses `overflow: hidden`, so pictures and focus rings are not clipped.
- "Edge to edge" means the 30rem column, not a wide window.
- The pills in the dark scheme use a fill that stands out from the dark page by at least 3:1.
- The larger text setting is 1.25, and that is what is checked; the three figures wrap at 320 px.
- `static/manifest.webmanifest` takes the new page colour; text fields and the chosen `.ks-choice`
  follow `--ks-page` and are checked.
- Tests that state the old look (`FriendHikeRow.test.ts`, `e2e/friends.spec.ts`, `MapToolbar.test.ts`)
  are rewritten to state the new one, not loosened.

## Left to the builder

- Exact spacing where a screen needs putting right after the shared change.
- How the photo strip is built (CSS scroll snapping is enough; no library).
- The icon squares in the menu: plain tinted squares are acceptable if no icon set exists for a row.

## My calls, for the owner to check

- Things over the map keep their surfaces.
- A post with no photo shows no picture at all, not a drawing of the route.
- Photos swipe sideways with dots.
- The menu stays a small panel over the map, with its rows as they are; only its inside is lightened.
- A post says the day, not the hour.
- Pictures in posts are the full 640 px files, loaded as a post comes into view.
- The page colour `#fcfcfa`.
