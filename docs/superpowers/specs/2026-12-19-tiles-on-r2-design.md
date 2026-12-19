# Map tiles on Cloudflare R2

Approved by the owner 2026-12-19.

## Why

Every push copies all 18 map archives (about 145 MB) into the website, which GitHub Pages limits to
1 GB, with a soft limit of 100 GB of traffic a month. More regions are coming. The maps move to
Cloudflare R2 behind `tiles.spoorsny.app`, so adding a region stops growing the site.

## Goals

- The website and the Android app read region maps from `https://tiles.spoorsny.app`.
- Replacing a map can never serve a mix of old and new bytes, or break a download.
- The copies on spoorsny.app stay until the owner says the new ones are proven on site and phone.

Not goals: moving fonts, the Hex satellite pack or photos; changing how maps are built.
Failure would be: a blank map on the site, or a downloaded region that no longer opens offline.

## Approaches

1. **Content-coded names, uploaded from the owner's computer (chosen).** A changed map is a new
   address, so it can be cached for good and rolled back with a git revert. Costs a committed list.
2. **Today's fixed names.** Simpler, but the edge cache can hold old pieces beside new ones, and the
   list (deployed with the site) and the files (uploaded separately) disagree for a while.
3. **Upload from GitHub Actions.** More automatic, but needs a Cloudflare key stored in GitHub.

## Design

- **Bucket** `spoorsny-tiles` in the Student Trove account (cf profile `studenttrove`), Standard storage,
  public only through the custom domain `tiles.spoorsny.app`; the r2.dev address stays off.
- **Names** `<archive>-<region>.<first 8 of sha256>.pmtiles`, flat, for the 16 region archives and the
  two country ones (`backdrop-za`, `backdrop-relief-za`).
- **Headers:** `Cache-Control: public, max-age=31536000, immutable`; readable from any origin, with
  `ETag`, `Content-Range` and `Content-Length` exposed. `.pmtiles` is not cached by default, so a cache
  rule makes the host cacheable. A response cached from a request with no `Origin` must still carry the
  access header for a later browser; this is tested, and set by a response header rule if needed.
- **Map list:** `tile-regions.json` is committed, gains the two country archives, and is the one source
  of addresses for site and app. The fields today's installed app reads are unchanged.
- **Publishing:** a script on the owner's computer uploads whatever the list names and the bucket lacks,
  then reads each back. It never overwrites or deletes. GitHub releases stay the master copies.
- **Deploy:** stops if any listed file is absent from `tiles.spoorsny.app` or is the wrong size.
- **Android app:** the country map stays inside it. A downloaded region is registered under the address
  the style uses (from the built-in list); downloads use the address in the site's list.
- **Browser tests** keep using local archives, so they need no network.

Accepted trade-off: an app without a downloaded region shows the map version it was built with until
the app is updated. Downloaded regions are still offered newer maps.

## Order

1. Bucket, domain, upload; prove partial reads, cross-origin access and speed.
2. Site switched (owner asked before the push), then the owner's phone. Old copies stay on spoorsny.app.
3. Only after the owner confirms both, and is asked again: stop copying archives into the published
   site. Apps older than the switch lose online maps then.

## Cost

Free tier: 10 GB stored, 10 million reads and 1 million writes a month; data transfer is free. Beyond
it, storage is $0.015 per GB-month, $0.0185 from 2027-03-15.

## Left to the builder

Script names, how tests select local archives, and the exact cache and header rule settings.
