# Hike Map Picture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished hike gets a stored picture of its map, drawn once by its owner's app, shown in friends' posts.

**Architecture:** The server keeps one map picture per hike beside its photos and serves it only while its stamp matches the hike's current cut line. The owner's app draws the picture off-screen from the server's cut line and uploads it. The post shows it as a picture.

**Tech Stack:** Spring Boot 3.5, Java 21, PostgreSQL, Flyway; SvelteKit, Svelte 5, MapLibre GL v6, Capacitor; Vitest, Playwright, Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-28-hike-map-picture-design.md`. It is the authority; read it whole before any task.

## Global Constraints

- The picture is drawn only from the server's cut line (`HikeWithoutEnds`), never the phone's track.
- A map picture is served and listed only while its stamp equals the hike's current stamp.
- It is not a photo: not in `photoCount`, photo limits, photo lists or photo exports.
- New Flyway migration takes the next free number after the highest in `server/src/main/resources/db/migration` (V30 today, so V31). Never enable out-of-order.
- After any API change: update `server/openapi.json` (`OpenApiSnapshotTest`) and run `npm run gen:api` in `app/`.
- An app from before this work must keep working against the new server (new fields optional to old clients; old clients send no `routeFirst`: the stored value is kept).
- Hiker-facing text: short plain sentences. Colours from `--ks-*` tokens only.
- No `toHaveAccessibleName` or `toBeChecked` in tests. Every feature keeps a `@core` Playwright test.
- Commit messages: one plain sentence saying what a hiker now gets; no mention of AI; no co-author trailers.
- 16 GB PC: one suite at a time; Playwright `--workers=2`.

## Review Focus

- The walker hides the ends after a picture exists: no friend is served the old picture, even by its old address.
- A hike whose whole line is hidden, a hand-logged hike, a hike whose line is deleted: no picture, nothing broken.
- The region's map is not on the phone and there is no signal: nothing uploaded, tried again later.
- An older app version saving a hike does not wipe `routeFirst` or the picture.
- A post with the map picture plus more than three photos: dots and "+N" are right.

---

### Task 1: The server keeps and serves a hike's map picture

**Files:** `server/src/main/java/za/kaapspoor/server/hike/` (DTOs, service, controller), `.../photo/` or a new `.../hikemap/` package, a new migration, `server/openapi.json`, `app/src/lib/api/schema.d.ts` (generated), server tests.

**Interfaces (Produces):**
- `GET /hikes/{id}/as-friends` (owner only): `line` exactly as friends get it now, and its `stamp: string | null` (both null when nothing of the line is shown). `/without-ends` is unchanged.
- `PUT /hikes/{id}/map-picture` (owner only): multipart image plus `stamp`; replaces any earlier one; 409 when `stamp` is not the hike's current stamp, and 409 with type `urn:spoorsny:map-pictures-full` when the account's map pictures would pass 300 MB; baseline JPEG only, at most 1 MB and 1,280 px a side, checked without decoding it.
- `GET /hikes/{id}/map-picture/file` : the image, to whoever may see the hike, only while current; 404 otherwise.
- `FriendHike` and `SharedHike` gain `mapPicture: { url: string; width: number; height: number } | null` (non-null only while current) and `routeFirst: boolean`.
- The owner's hike write and read gain `routeFirst` (absent in a write = keep).
- The owner's own hike read gains `mapPictureCurrent: boolean`, so the app knows what to draw.

- [ ] **Step 1:** Failing tests for each line under Interfaces and each Review Focus line that is the server's (stamp changes with hide-ends and with the line; stale picture not served or listed; stranger gets 404; not in `photoCount`; deleted with the hike and its file swept; old-client write keeps `routeFirst`).
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** Build it. The stamp is a hash of the cut line as friends get it.
- [ ] **Step 4:** Update `openapi.json`; `npm run gen:api`.
- [ ] **Step 5:** `./mvnw verify` in `server/`; `npm run check` and `npm test` in `app/`. Commit.

### Task 2: The owner's app draws and uploads the picture

**Files:** new `app/src/lib/hike/map-picture.ts` (when to draw, what to draw from, upload), new `app/src/lib/map/snapshot.ts` (off-screen map to image), where the journal syncs; tests beside each.

**Interfaces:**
- Consumes Task 1's `GET /hikes/{id}/as-friends` (`line` and `stamp`), `mapPictureCurrent`, `PUT /hikes/{id}/map-picture`.
- Produces: `drawMapPicture(line: [number, number][][]): Promise<Blob | null>` (null when the map did not fully load in time, or no one region's map holds the whole line) and `refreshMapPictures(): Promise<void>` (finds the owner's hikes with a line and no current picture, draws and uploads a few).

- [ ] **Step 1:** Failing tests: draws from the cut line only and frames on its bounds; returns null and uploads nothing when tiles did not load; skips while a hike is under way or recording, and on mobile data when "Upload photos on Wi-Fi only" is on; a 409 leaves it for next time; failure never surfaces to the hiker.
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** Build it as the spec's Drawing and When it is drawn say: 960 x 720, the look of `LocatorMap` without pins or controls, names and lines at twice the size, "© OpenStreetMap, Copernicus DEM" drawn in a bottom corner. Prove the read-back on the Android WebView build (`npm run test:native`) as well as the browser.
- [ ] **Step 4:** One e2e test: after a hike with a line is saved, an upload with the server's stamp is made and its image is not blank (more than one colour).
- [ ] **Step 5:** Checks; commit.

### Task 3: The post shows it, and the walker can put it first

**Files:** `app/src/lib/components/PostPhotos.svelte`, `FriendHikeRow.svelte`, the hike form (where visibility is chosen), `app/e2e/friends.spec.ts`, unit tests.

**Interfaces:** Consumes `mapPicture` and `routeFirst` from Task 1.

- [ ] **Step 1:** Failing tests: no photos and a map picture: the post shows it; photos and a map picture: it is last, or first when `routeFirst`; dots and "+N" count it; alt text "Map of the hike"; no map picture: as today; the switch "Show the route first" appears only for a hike with a line and saves.
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** Build it. The map picture loads by the same rule as photos (first picture's full file in view, the rest on the first swipe).
- [ ] **Step 4:** A `@core` test: a friend's post with no photos shows the map picture and a tap opens the hike. Screenshots at 320 and 412 px, light and dark, to `C:\Users\keega\Documents\route-picture-check\post\`.
- [ ] **Step 5:** Checks; commit.
