# Extracted trail data

Everything in this directory is derived from the **Mountain Meanders** route wiki:

<https://sites.google.com/site/mountainmeanderswiki/Home>

Mountain Meanders publishes under **CC BY-SA 2.5 ZA**, so this directory carries that
same licence (see `LICENSE`) — separately from the app and scraper code under `tools/`,
which is MIT.

## Contents

| File | What it is |
|---|---|
| `routes.json` | The dataset: route records plus area hierarchy nodes |
| `coverage-report.md` | Field coverage and extraction failures for the last crawl |
| `reference/` | The wiki's grading and change-record pages, as plain text |
| `landmarks-<region>.json` | The described landmarks of a region, each with a permanent `id` |
| `landmark-ids.lock.json` | Every landmark id ever issued, and those since retired |

## Notes

- `photos` holds **references only** — deck ids and inline image URLs. Phase 0
  deliberately downloads no image bytes; `photo-inventory.json` has the measured totals.
- **Repo tier decided: WebP 640px q70 (~230 MB projected).** Originals total ~1.14 GB,
  over the 1 GB GitHub Pages limit that must also hold the PMTiles extract. 640px leaves
  the most headroom and photos are secondary for this app. The three WebP projections
  scale the spec's per-photo samples, so confirm against a real compression run before
  the photo pass commits.
- **`photos.inline_urls` go stale.** The `sitesv-images-rt` URLs are signed and expire
  within about an hour, after which they return `403` — the signature cannot be
  reconstructed. A later photo pass must re-crawl each page for fresh URLs rather than
  reading them from `routes.json`. Deck ids do not expire, so decks are safe to defer.
- `grade` is the **raw string** from the page. It is not normalised — the wiki is
  inconsistent and normalising would lose information.
- **One contact detail is redacted.** A private landowner's personal email address
  appeared in the source page for a route crossing their property; it reads
  `[contact removed]` here. Republishing a private individual's address in a bulk
  machine-readable dataset is a different exposure from one line on one wiki page.
  Official and role contacts (SANParks permit addresses, the reserve's municipal
  address, the public Google Group) are **kept** — they are trip-planning information.
  See `REDACTED_CONTACTS` in `tools/scraper/mm_scraper/text.py`.
- **A landmark's `id` is permanent.** It is `<region>/<slug of the name>`, and people's ticks
  ("Been here") are kept against it on their accounts, so it is written once and never changed
  or reused: not when the landmark is renamed, and not when it moves. After adding landmarks,
  run `npx tsx scripts/landmark-ids.ts` from `app/`: it gives the new entries their ids and adds
  them to `landmark-ids.lock.json`. Never write or edit an id by hand. To remove a landmark,
  delete its entry and add its id to `retired` in the lock (it stays under `ids` too), so that
  id is never issued again. The app's tests fail if an entry has no id, or if an id in the lock
  has left the data without being retired.
- Regenerate with `python -m mm_scraper.cli` from `tools/scraper/`.

Please preserve the attribution if you reuse any of this.
