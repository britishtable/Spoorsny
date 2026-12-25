# The friends corner, and a lighter menu

Design agreed with the owner on 2026-12-25. Mockups: `.superpowers/brainstorm/1022-1798232817/content/`
(`corner-button-v3.html`, option B; `map-buttons.html`, option 2). Git-ignored, on the owner's PC only.

## Why

The map is the app. Friends, their hikes and news are of secondary importance, but today they are only rows in
the map menu, so nobody notices them, and news is seen only by someone who opens the menu for another reason.
The menu is also heavy: about twelve rows of three unrelated kinds (safety and conditions, your own things and
friends, housekeeping).

The app holds two kinds of thing. **Places** (map, region, the four choices, routes) depend on where the map is
pointed and have a well-made home. **People and what has been walked** (friends, their hikes, your hikes, tracks,
places you've been) do not depend on the map and have no home, so they landed in the menu.

## What the owner wants

- A quiet indicator of how many things are new, as most apps have. Nothing more invasive than that.
- Behind it, the social side: on opening it, a hiker sees friends' hikes.
- No map space given up. No bottom tab bar (the owner calls it outdated and wrong here).
- The corner button should stand out more than all the controls around it.

## Goals

1. One button at the top right of the map is both the count of what is new and the door to the social side.
2. The menu holds tools and settings only.
3. The top bar still fits the narrowest phone the app supports, with Larger text on.

## Not in this work

- Letting a hiker rearrange or choose the map's buttons. The owner wants this "at some point"; this is the default.
- Making 3D a paid feature. The premium design lists 3D among later premium features; this work only puts the
  switch where gating it later is easy.
- Push notifications or emails. Telling stays in-app.
- Friends shown on the map itself (faces on routes) and Friends as a fifth choice in the bottom sheet. Both were
  considered and rejected, see Approaches.

## What would make it a failure

- The corner button, or anything social, showing in hiking mode.
- The map losing more space than one button's worth.
- A hiker who uses My tracks or Places you've been without an account no longer finding them (they stay in the
  menu for this reason).

## Approaches considered

| Approach | Outcome |
|---|---|
| Profile picture as the door | Rejected: reads as "me" or "account", not friends. |
| Friends as a fifth choice in the bottom sheet | Rejected by the owner: the sheet's choices are about an area and belong to the map; friends are neither. |
| Friends' faces stacked on the map edge, opening a "logbook" | Rejected by the owner: takes space, and repeats both the count and the list of friends' hikes. |
| A bell with a count | The owner wants the count in the top right corner regardless, but a bell alone is not a home for the social side. |
| **The count and the door as one button, in the corner** | **Chosen.** One control in a bar that already exists; news is the top of the friends page, not a separate list. |

For the button's look, four were mocked up: waymark yellow; fynbos green and larger; a bell on yellow; white until
there is news, then a yellow pill saying "2 new". **The owner picked green and larger.**

For 3D and Layers, which hold the corner today, three were mocked up: a column of both under the corner; 3D
inside Layers; all map buttons gathered at the bottom right. **The owner picked 3D inside Layers**: "3D is a
layers concern", and likely a premium feature later.

## The design

### The corner button (owner's decisions)

- Sits at the right end of the map's top bar, where 3D and Layers are today.
- Filled with the main green (`--ks-accent-fill`), white icon of two figures, one size up from its neighbours
  (48 px against the bar's 44 px) with a deeper shadow. It is green whether or not there is news.
- The count of new things is a small badge in waymark yellow (`--ks-mark`) with ink text, at its top right.
  Yellow means "new" and nothing else on this screen. No badge when nothing is new.
- Tapping it opens the Friends page.
- Hidden in hiking mode. The bar itself comes back while a hiker peeks at the whole map mid-hike
  (`+page.svelte`, `{#if !hiking || peeking}`): the corner button stays hidden during a peek too (my call:
  nothing social while a hike is on). Layers shows in a peek as it does today, with nothing above it. This
  needs its own test.

### Calls I made

- **What the count counts:** every item the Friends page would mark as new: news on your hikes, hikes you
  commented on with comments after yours, accepted requests, and friend requests waiting for your answer.
  Shown as a number up to 9, then "9+".
- **Signed out:** the button shows without a badge and opens the Friends page, which already introduces friends
  and offers sign-in.
- **Accessible name:** "Friends", or "Friends, 2 new".
- **Where it opens:** the existing `/friends` page, reached as the menu row reaches it today. Going back returns
  to the map; whether the map keeps its place is whatever it does today for that row, and is not changed here.

### The Friends page (owner's decisions, my details)

The app has a friends side (posts, news, people) and a record-keeping side (your hikes, GPX tracks, places you've
been). The green button is the friends side only. Record keeping stays in the menu.

- The page keeps its two tabs, People and Hikes, and everything in them. Which tab it opens on does not change
  (my call): People when there are no friends yet or a request is waiting, as `friends/+page.svelte` decides today.
- At the top, beside the heading, the hiker's own picture leads to their profile.
- **Signed out (owner agreed):** today the page is one line and a sign-in button. It becomes a short introduction:
  three lines on what friends gives you (see where friends have walked; say well done and comment; you choose who
  sees each hike), then Sign in and Create an account. Wording is the builder's, in the app's plain voice, and
  must stay true to the privacy page.

### 3D and Layers (owner's decision, my details)

- The 3D button leaves the bar. **3D terrain** becomes the first switch in the Layers list, above Map style,
  using the same store (`terrain3d`). A plain switch, as the button is a plain toggle today.
- Layers becomes a round icon-only button directly under the corner button, at the right edge, so its list still
  opens on screen. Accessible name stays "Layers".
- The existing rule that stacks 3D and Layers on a very narrow bar is no longer needed and goes.
- **The strips under the bar (my call):** the "Navigate here" strip (`GuideStrip.svelte`) and, in a peek, the
  hike strip (`HikeStrip.svelte`) sit directly under the bar at full width. They keep their width, since
  their text is safety text. While either is up, Layers moves down to sit below it, using the strip's height
  (the guide strip already publishes `$guideStripHeight`; the hike strip must do the same). `e2e/large-text.spec.ts`
  tests today's stacking, including the 3D button, and is rewritten for this.

### The menu (owner's decisions)

- Leaves the menu: Friends (with its dot).
- Stays, in this order: Emergency, the forecast line, Battery saver, Free walk in hiking mode, then a "Your
  record" group (Your hikes, which is today's "Your profile" row renamed and shown only signed in; My tracks;
  Places you've been), then Settings, Account, Contour Golf. The group and the rename are my calls.
- **The forecast becomes one line** (owner agreed): today's summary for the open region, or "No forecast saved"
  when there is none. Tapping it opens the forecast in a panel of its own with exactly the content and controls
  the menu block has today ("Update forecast", the no-signal messages, the credit). The panel may reuse the
  bottom sheet or a dialog: builder's choice.

## Follow-ons, each with its own design (not this work)

- **A designed weather panel** (owner's idea): the forecast laid out properly, days side by side, wind, rain and
  freezing level drawn out.
- **A Settings switch to hide the friends side** (owner's idea), off by default. With it on, the corner button is
  not shown and Layers takes the corner. What else it hides (comments on routes, being found by name) is for that
  design. Build the corner so removing it is one condition.
- **Reviews:** route reviews exist but are only on the route's full page; places have none.

## Constraints

- The bar must fit at 320 px wide with Larger text: menu, region chip, search, corner button. The region chip
  already shrinks; test with the longest region name ("Mpumalanga Escarpment").
- Colours from tokens only; never cream or terracotta (see the palette note in the pages-look design).
- Every place the old rows were linked from (first-run walkthrough, empty states, tests, any "open the menu"
  wording in the app or the privacy page) must be found and updated.
- At least one Playwright test tagged `@core`: the corner button shows the count and opens Friends; 3D switches
  on from Layers; the menu no longer lists Friends; My tracks is reachable from the menu signed out;
  the forecast line opens the forecast.
- No server change is expected. If the count needs one, stop and say so.

## Left to the builder

- The exact icon drawing, badge size and shadow, within the above.
- Whether the bar's right side keeps its own component or the button joins `MapToolbar`.
