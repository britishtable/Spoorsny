# A stored map picture for a finished hike

Approved by the owner on 2026-12-28.

## Intent

A friend's hike with no photos is a post with only words. The hike's own map, the small one at the top
of an opened hike, is the natural picture for it. A finished hike's map never changes, so it is drawn
once, kept, and shown as a picture: no map is drawn while a friend scrolls.

## Goals

- A post whose hike has a line and no photos shows the map picture.
- A post with photos has the map picture as the last one in the swipe, unless the walker turned on
  "Show the route first" for that hike; then it leads.
- The picture never shows more of the walk than friends may already see.

## Not in this work

- The server drawing maps. Pictures of routes that are not hikes. Changing the opened hike's live map.
- Hand-logged hikes: they have no line and stay without a picture.

## Anti-goals

- A picture that gives away a hidden start or end, by its line or by where it is centred.
- A picture left showing after the walker hid the ends, changed the line or stopped sharing the hike.
- A map drawn per post while scrolling.

## Approaches

1. **The walker's app draws it once and uploads it (chosen).** The app already has the map; the
   server keeps a file as it keeps photos.
2. The server draws it: needs its own map renderer and the tile archives; far more work and cost.
3. Each viewer's app draws and caches it: every friend redraws the same map; nothing on a slow or
   offline phone.

## Design

### Drawing

- Drawn by the hike's owner's app (phone or website), from the server's answer for the hike "as
  friends get it" (`HikeWithoutEnds`: the line cut at the hidden ends). Never from the phone's own
  copy of the track. Framed on that cut line's bounds with a margin, so a hidden end is neither drawn
  nor at the centre.
- Same look as the opened hike's small map (`LocatorMap`: basemap, the walked line), without photo
  pins, controls or the credit button. Landscape 4:3, 960 x 720 px, WebP or JPEG.
- A small "© OpenStreetMap" is drawn into a bottom corner of the picture itself, legible on light and
  dark map. The licence needs the credit wherever the map shows; in the picture it travels with it.
- If the map for that place cannot be drawn (the region's map is not on the phone and there is no
  signal), no picture is made then; it is tried again later. A picture with a blank or half-loaded
  map is never uploaded: wait for the map to be idle with its tiles loaded, with a time limit.

### Keeping

- One map picture per hike, kept with the same storage, access checks and relay as photos, but it is
  not a photo: it does not count in `photoCount`, the photo limits, the owner's photo lists or
  exports of photos, and has no pin.
- **Stamp.** The server gives, with the cut line, a stamp of exactly that cut line (a hash of what
  friends get). The upload carries the stamp it was drawn from. The server serves a map picture only
  while its stamp equals the hike's current stamp. So after the walker hides the ends, changes or
  removes the line, the old picture stops showing at once, with no step the app must remember, and
  the app draws a new one when it next can. A hike that is all hidden has no picture.
- Deleting the hike, or its line, deletes the picture and its file.
- Who may see it: whoever may see the hike, as for its photos.

### When it is drawn

- After a hike with a line is saved and synced, when the app is in front and idle.
- When the owner's app sees one of their hikes with a line and no current picture (older hikes; a
  changed stamp): a few at a time, in the background, not on mobile data when "Upload photos on Wi-Fi
  only" is on, never while a hike is under way or recording.
- Failure is silent and retried another time; it never blocks saving or sharing a hike.

### Showing

- The Friends list and a person's hikes carry the map picture (address, width, height) for a hike
  that has a current one, plus whether the route leads.
- In a post (`PostPhotos`): no photos: the map picture alone. With photos: it is one more picture in
  the swipe, last by default, first when the hike says so; dots and "+N" count it. It loads as other
  pictures do (the first picture's full file in view, the rest on the first swipe). Its alt text:
  "Map of the hike".
- "Show the route first" is a switch on the hike's form, where the walker chooses who sees the hike.
  Off by default. Shown only for a hike with a line.
- The opened hike keeps its live map; nothing changes there.

## Changed while building

Where these differ from the sections above, these hold.

- **Line and stamp** come from a new `GET /hikes/{id}/as-friends`, for the owner only: exactly what
  friends see now, the whole line or the cut one as the walker chose, with its stamp. Both are null when
  they are shown none of it. `/without-ends` is unchanged and has no stamp.
- **The file** is a baseline JPEG only, at most 1 MB and 1,280 px a side.
- **The server does not decode uploads.** It reads the file's structure and size and refuses what is not
  such a JPEG.
- **300 MB per account** for all its map pictures. The refusal is a 409 like the one for a changed line,
  told apart by its type, `urn:spoorsny:map-pictures-full`; the app then stops drawing for that account
  for a day and says nothing.
- **No picture unless one region's map holds the whole line** with its margin. A walk across two regions
  has none.
- **Names and lines are drawn at twice the size** (scale 2), to be read in a post on a phone.
- **The credit** reads "© OpenStreetMap, Copernicus DEM": the contours and the shading come from the
  elevation data, and a picture has nothing to tap for the rest.
- **Showing.** "+N" stays on the last photo and counts photos only; the map has its own dot. A map
  picture whose link has run out leaves the post until the list is loaded again.

## Left to the builder

- How the picture is stored (a marked row in the photo table, or its own table), provided the rules
  under Keeping hold.
- How the map is drawn off-screen and read back (MapLibre needs `preserveDrawingBuffer` or a read in
  the render callback), on Android WebView as well as desktop browsers.
- The stamp's exact form.

## Checks

- Server tests: stamp changes when hide-ends or the line changes, and the old picture is then not
  served or listed; a stranger cannot fetch it; it is not counted as a photo; deleted with the hike.
- App tests: the picture is drawn from the cut line only; nothing is uploaded when the map did not
  load; a post shows it in each of the cases above. One Playwright test tagged `@core`.
- On the owner's phone: a real hike gets its picture; hide the ends and see it replaced.
