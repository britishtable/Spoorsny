# W5 Before you go — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before a hike, in plain words and for free: the conditions on this route (wind, mist, heat, official fire warnings) from MET Norway through our server, the trailhead (parking, gate, hours, fee, parking safety), and a never-blocking check that the phone is ready to go offline.

**Architecture:** A new Spring Boot endpoint `GET /api/v1/forecast` fetches MET Norway's Locationforecast 2.0 with our identifying User-Agent (a server config value), honours `Expires`/`If-Modified-Since`, rounds positions to 2 decimals so neighbouring routes share a cache entry, and returns trimmed hours plus daily aggregates. The app's `forecast.ts` moves off Open-Meteo onto it, for the region table and per route (at the route's top height), saving the last answer for offline. Pure `lib/conditions/*` turns numbers into words. Trailheads are new sourced data rendered with W2's card shape. `ReadyCheck` lists the offline lines on W3's Start hike sheet.

**Tech Stack:** Spring Boot 3 (`RestClient`, `@ConfigurationProperties`), JUnit 5 + `MockRestServiceServer`, SvelteKit 2 + Svelte 5, Vitest, Playwright, Android (Java) for the battery reading.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 1 "The forecast", 5.D2, 5.D3, 5.D5, 6 row W5, 7 answers 7–9).

**Branch:** `before-you-go`, wave 2, cut from `main` after W2 (`card-shape`) has merged (it uses `CardBody`, `Chip`, `CardSection`), and after W7 (`EmptyState`). Task 9 needs W3 (`hiking-mode`) merged (it mounts `ReadyCheck` in `StartHikeSheet`): rebase before starting it. Shares `route/[id]/+page.svelte` with W2 (merged first) and `TrackRecorderPlugin.java`/`track-recorder-plugin.ts` with W4 (merges after). Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- **MET Norway terms** (docs.api.met.no Terms of Service and FAQ, read 2026-12-22): an identifying User-Agent with the app's name and a contact. **The contact is the project site, never a personal email**: config value `kaapspoor.met.user-agent` (env `KAAPSPOOR_MET_USER_AGENT`), default `Spoorsny/1.0 https://spoorsny.app`. Never ask again before the last answer's `Expires`; send `If-Modified-Since` with the last `Last-Modified`; no HEAD-then-GET; coordinates truncated to at most 4 decimals (we send 2); under 20 requests a second for the whole app (we cap at 10/s); on HTTP 429 back off at once. Don't present the service as made by MET, Yr or NRK; no Yr logo. Credit **"Weather data: MET Norway"** linked to the CC BY 4.0 licence wherever a forecast is shown, and note that values are converted and summarised.
- One weather source: Open-Meteo is removed from the app entirely (`forecastUrl`, `parseForecast` and the `open-meteo` host).
- Wind arrives in m/s and is shown in km/h. No gusts and no chance of rain (Nordic-only in MET); words use mean wind, starting thresholds: over 35 km/h "strong", over 50 "dangerous on exposed ridges"; low cloud or fog over 70% at the top's height "mist likely"; over 30 °C "hot".
- **Fire danger: official warnings only**, in the issuer's words with the date; no estimate of our own; nothing said where none is in force.
- Conditions and the trailhead are free (safety). The hour-by-hour weather at points along the route stays premium and is not built here.
- Offline: the last saved forecast is shown with its age; only fetching needs a connection; the app does not fetch while not in use.
- Data writing (trailheads, `exposure`): managing body first (SANBI, SANParks, City of Cape Town, CapeNature, MTO), then SAPS or the area's own safety body for car-guard and break-in warnings, each **with its date** and "may have changed" when undated or months old; only pages read in full; no Darklife; no AllTrails; conflicts left out; every entry carries `sources` and `checked`.
- Colours only from the fynbos palette tokens in `app/src/app.css`; warn tone never the accent. Type sizes from `--ks-text-*`.
- Route data fields (`exposure`) go through override files, never hand edits to `data/routes.json`.
- Svelte 5 trims edge whitespace: compare normalised text. Playwright only with `--workers=2`.
- **The owner's yes before `fly deploy`** of the new endpoint, any secret or config change on Fly, and any push.

## Review Focus

- **MET answers 429, then the cache is empty**: the endpoint returns 503 with `Retry-After`, and makes no further MET call until the back-off ends; with a cached answer it serves the stale one marked with its age. Test in Task 1.
- **Two routes 600 m apart open within a minute**: one MET call (shared cache entry at 2 decimals, same rounded altitude band). Test in Task 1.
- **The forecast saved yesterday, opened offline today**: the route page shows today's words from the saved hours with "from 1 day ago", never yesterday's day name. Test in Task 4.
- **Fog fraction absent from the South African answer**: mist falls back to low cloud and humidity at the top height, no error. Test in Task 3.
- **A trailhead whose place already holds the gates** (Kirstenbosch): the trailhead card refers to the place rather than repeating the gate list. Test in Task 7.

---

### Task 1: The MET client and its cache (server)

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/forecast/MetProperties.java`, `MetClient.java`, `ForecastCache.java`
- Modify: `server/src/main/resources/application.yml` (`kaapspoor.met.user-agent: "Spoorsny/1.0 https://spoorsny.app"`, `kaapspoor.met.base-url: https://api.met.no/weatherapi/locationforecast/2.0/complete`)
- Test: `server/src/test/java/za/kaapspoor/server/forecast/MetClientTest.java`

**Interfaces:**
- Produces:
  ```java
  @ConfigurationProperties("kaapspoor.met") public record MetProperties(String userAgent, String baseUrl) {}
  public record MetKey(double lat, double lon, int altM) { static MetKey of(double lat, double lon, Integer altM); } // lat/lon rounded to 2 decimals, alt to the nearest 50 m
  public record MetAnswer(String body, Instant expires, String lastModified, Instant fetchedAt) {}
  public class MetClient { public MetAnswer get(MetKey key) throws MetUnavailableException; }
  ```
  `get` returns the cached answer while `now < expires`; after that sends `If-Modified-Since`; a 304 extends the entry with the new `Expires`; a 429 or 503 sets a back-off (the `Retry-After` value, at least 60 s) during which no call is made and the stale entry is returned (or `MetUnavailableException` when none). A token bucket keeps calls under 10 per second. Every request carries `User-Agent` from `MetProperties` and query `lat`, `lon`, `altitude` with at most 4 decimals.

- [ ] **Step 1: Failing tests** with `MockRestServiceServer`: the request's `User-Agent` header equals `Spoorsny/1.0 https://spoorsny.app`; the URL has `lat=-33.99&lon=18.43&altitude=1050`; a second `get` before `Expires` makes no request; after `Expires` the request has `If-Modified-Since` and a 304 keeps the body; a 429 with `Retry-After: 120` then `get` again within 120 s makes no request and returns the stale body; with no stale body it throws `MetUnavailableException`; `MetKey.of(-33.98563, 18.43013, 1062)` equals `MetKey.of(-33.9849, 18.4342, 1040)`.
- [ ] **Step 2: Run** `cd server && ./mvnw test -Dtest=MetClientTest` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Server: MET Norway client with our User-Agent, Expires caching and back-off"`

### Task 2: `GET /api/v1/forecast` (server)

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/forecast/ForecastController.java`, `ForecastDtos.java`, `ForecastTrim.java`
- Modify: `server/src/main/java/za/kaapspoor/server/web/SecurityConfig.java` (permit `GET /api/v1/forecast`), `server/openapi.json` (regenerated), `app/src/lib/api/schema.d.ts` (`npm run gen:api`)
- Test: `server/src/test/java/za/kaapspoor/server/forecast/ForecastTrimTest.java`, `ForecastControllerTest.java`; fixture `server/src/test/resources/met/cape-town-complete.json` (a real answer, saved once with the project User-Agent)

**Interfaces:**
- Produces:
  ```
  GET /api/v1/forecast?lat=&lon=&alt=     (alt optional, metres)
  200 { fetchedAt: ISO, expires: ISO, lat, lon, altitudeM,
        hours: [{ time: ISO, stepH: 1 | 6, tempC, windKmh, windFromDeg, lowCloudPct?, fogPct?, humidityPct?, rainMm?, symbol? }],
        days:  [{ date: 'YYYY-MM-DD' (Africa/Johannesburg), minC, maxC, rainMm, maxWindKmh }],
        credit: 'Weather data: MET Norway', licence: 'https://creativecommons.org/licenses/by/4.0/' }
  400 for lat/lon out of range; 503 + Retry-After when MET is unavailable and nothing is cached
  ```
  `ForecastTrim.trim(String metJson, ZoneId zone)` converts m/s to km/h (× 3.6, one decimal), takes `next_1_hours` where present and `next_6_hours` after, computes days from the hours.

- [ ] **Step 1: Failing tests** — trimming the fixture gives hourly entries first, then 6-hourly; `windKmh` equals the fixture's `wind_speed × 3.6`; days are grouped in Johannesburg time; whether `fogPct` is present in the fixture is asserted as found and noted in the commit message (the spec asks this to be checked on a real answer). Controller: anonymous GET returns 200 with `credit`; `lat=95` returns 400.
- [ ] **Step 2: Run** `./mvnw test -Dtest='Forecast*Test'` → FAIL.
- [ ] **Step 3: Implement**; regenerate `openapi.json` and `schema.d.ts`.
- [ ] **Step 4: Run** `./mvnw test` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Server: /api/v1/forecast, trimmed hours and days, credited to MET Norway"`. **Do not deploy**: ask the owner for a yes before `fly deploy`.

### Task 3: Numbers into words, `lib/conditions/words.ts`

**Files:**
- Create: `app/src/lib/conditions/words.ts`
- Test: `app/src/lib/conditions/words.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface Hour { time: string; tempC: number; windKmh: number; windFromDeg: number; lowCloudPct?: number; fogPct?: number; humidityPct?: number; rainMm?: number }
  export interface Exposure { se?: boolean; nw?: boolean; note?: string }
  export const STRONG_KMH = 35, DANGEROUS_KMH = 50, MIST_PCT = 70, HOT_C = 30;
  export function windName(fromDeg: number): string | null;  // 'south-easter' for 100–170°, 'north-wester' for 280–340°
  export function conditionLines(hours: Hour[], day: string, opts: { exposure?: Exposure; topM: number; landmarkName?: string }): string[];
  ```
  Lines (at most three, worst first): `Strong south-easter, 45 km/h at the top: exposed on the contour path.` (exposure note used only when the route's `exposure` matches the wind), `Strong south-easter, 45 km/h at the top.` without exposure, `Mist likely above 800 m in the morning.`, `Hot: 33 °C by noon on the way up.`, else `Good walking weather.`

- [ ] **Step 1: Failing tests** — exactly the texts above for fixture hours (wind 45 km/h from 135° at 10:00 with `exposure: { se: true, note: 'exposed on the contour path' }`; without exposure the shorter line); fog absent but low cloud 80% and humidity 95% in the morning gives the mist line; nothing notable gives `['Good walking weather.']`; 36 km/h from 300° gives `Strong north-wester, 36 km/h at the top.`
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/conditions/words.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Conditions: wind, mist and heat in plain words"`

### Task 4: `forecast.ts` on our server; Open-Meteo removed

**Files:**
- Modify: `app/src/lib/map/forecast.ts`, `app/src/lib/components/MapToolbar.svelte` (region table: no gust column, no chance of rain, rain amount only; the credit line; the "No forecast saved yet" state uses W7's `EmptyState`)
- Test: `app/src/lib/map/forecast.test.ts`, `app/src/lib/components/MapToolbar.test.ts`

**Interfaces:**
- Consumes: `apiBaseUrl` (`lib/api/config.ts`), the endpoint from Task 2.
- Produces:
  ```ts
  export interface Forecast { key: string; fetchedAt: number; altitudeM: number; hours: Hour[]; days: ForecastDay[] }
  export interface ForecastDay { date: string; minC: number; maxC: number; rainMm: number; maxWindKmh: number }
  export function forecastKey(lat: number, lon: number, altM: number): string;     // the server's rounding
  export async function fetchForecast(lat: number, lon: number, altM: number): Promise<Forecast | null>;
  export function savedForecast(key: string): Forecast | null;                       // localStorage 'kaapspoor.forecast.<key>'
  export const routeForecast: (lat: number, lon: number, topM: number) => Readable<Forecast | null>;
  // region forecast keeps `forecast`, `loadSavedForecast(regionId)`, `updateForecast(region)`, `shouldAutoRefresh`, `ageText`, `upcoming`
  ```
  Fetch only when the page is visible (`document.visibilityState === 'visible'`).

- [ ] **Step 1: Failing tests** — `fetchForecast` calls `<apiBase>/api/v1/forecast?lat=-33.99&lon=18.43&alt=1050` and saves under the key; a failed fetch returns the saved one; no source file under `src/` contains `open-meteo` (grep in the test); the toolbar table has no `Gusts` header and shows `Weather data: MET Norway` linked to the CC BY 4.0 licence; with nothing saved the toolbar shows the empty state's sentence and an Update button.
- [ ] **Step 2: Run** `npx vitest run src/lib/map/forecast.test.ts src/lib/components/MapToolbar.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Forecast: one source, MET Norway through our server; Open-Meteo is gone"`

### Task 5: Route `exposure`, authored for Cape Town

**Files:**
- Create: `data/route-exposure.json` (`{ comment, exposure: { "<routeId>": { se?, nw?, note, sources, checked } } }`)
- Modify: `app/scripts/transform.ts` (read, validate ids, write `exposure` onto route content), `app/src/lib/data/types.ts` (`RouteEntry.exposure?: Exposure`)
- Test: `app/scripts/transform.test.ts`

- [ ] **Step 1: Failing test** — an unknown id throws; a route listed gets `exposure` with `note`; a route not listed has none.
- [ ] **Step 2: Run** `npx vitest run scripts/transform.test.ts` → FAIL.
- [ ] **Step 3: Implement**, then author Cape Town entries from the routes' write-ups and their lines' height and aspect (a ridge or contour path facing the south-easter). Each `note` short ("exposed on the contour path"); sources are the write-ups' own pages; anything unclear is left unset.
- [ ] **Step 4: Run** → PASS; `npm run build:data` succeeds.
- [ ] **Step 5: Commit** — `git commit -m "Routes: south-easter and north-wester exposure for Cape Town, from the write-ups"`

### Task 6: Official fire warnings

**Files:**
- Create (if a reliable source is found): `server/src/main/java/za/kaapspoor/server/forecast/FireWarnings.java` and `GET /api/v1/fire-warnings?lat=&lon=`; `app/src/lib/conditions/fire.ts`
- Test: matching server and Vitest tests

**Interfaces:**
- Produces: `export interface FireWarning { issuer: string; text: string; issued: string; validTo?: string; url: string }` and `fireWarnings(lat, lon): Promise<FireWarning[]>`.

- [ ] **Step 1: Find the source.** Read the SA Weather Service's public warning pages and any machine-readable feed (CAP/RSS) in full, plus the managing bodies' fire notices (SANParks Table Mountain, City of Cape Town). Record in the commit message which are machine-readable, their update rhythm and terms.
- [ ] **Step 2: Decide.** If a feed is reliable and its terms allow use, write failing tests for parsing a saved sample (issuer, text verbatim, issued date, area match by point) and the endpoint's cache (same `Expires`/back-off discipline as Task 1). **If none is reliable, stop here, build nothing, and report to the owner** (managing-body fire notices then follow the closures path, with dates).
- [ ] **Step 3: Run** `./mvnw test -Dtest=FireWarningsTest` and `npx vitest run src/lib/conditions/fire.test.ts` → FAIL, implement, → PASS.
- [ ] **Step 4: Commit** — `git commit -m "Fire danger: official warnings in the issuer's words, with dates"`

### Task 7: Trailheads, as data and as a card

**Files:**
- Create: `data/trailheads-cape-town.json`, `app/src/lib/data/trailheads.ts`, `app/src/lib/components/Trailhead.svelte`
- Modify: `app/scripts/transform.ts` (validate and copy to `static/data/trailheads-<region>.json`; give each route `trailheads: string[]` from the entries' `routes`), `app/src/lib/map/view/pin-layers.ts` (a `trailheads` symbol layer from zoom 13), `app/src/lib/map/view/tap-gather.ts` (append a `TapSource` for it, kind `trailhead`), `app/src/lib/map/view/cards.ts` (`openHit` for `trailhead` opens the card)
- Test: `app/src/lib/data/trailheads.test.ts`, `app/src/lib/components/Trailhead.test.ts`, `app/scripts/transform.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface TrailheadEntry {
    id: string; name: string; lon: number; lat: number;
    parking?: string; gate?: string; hours?: { months: [number, number]; open: string; close: string }[]; fee?: string;
    safety?: { text: string; date: string; by: string }[];    // SAPS / area safety body, dated
    placeId?: string;                                         // a place card that already holds gates and fees
    howToGetThere?: string; routes: string[]; sources: { title: string; url: string }[]; checked: string;
  }
  export function trailheadCard(t: TrailheadEntry, place: PlaceEntry | null, now: Date): Card;
  ```
  Chips Parking, Gate, Hours (W2's `hoursToday`), Fee; sections How to get there, Parking safety (each warning with its date; "may have changed" past 180 days or undated). With `placeId`, the Gate/Fee/Hours chips come from the place entry and a line "Gates and fees: see Kirstenbosch" links to it. Action: Navigate here (driving, the phone's maps app, as `guide.navigateTo` already opens it).
- Consumes: W2 `Card`, `Chip`, `CardBody`, `hoursToday`, `placeChips`; W1 `TapSource`, `TAP_SOURCES`.

- [ ] **Step 1: Failing tests** — `trailheadCard` for Kirstenbosch Gate 1 (with `placeId`) takes Fee and Hours from the place and doesn't repeat the gate list; a safety warning dated 2026-03-01 read 2026-12-22 ends "may have changed"; Trailhead.svelte renders via CardBody with a primary Navigate here; transform rejects a trailhead naming an unknown route.
- [ ] **Step 2: Run** `npx vitest run src/lib/data/trailheads.test.ts src/lib/components/Trailhead.test.ts scripts/transform.test.ts` → FAIL.
- [ ] **Step 3: Implement**, then write Cape Town's trailheads for the routes with lines (Kirstenbosch gates, Constantia Nek, Platteklip/Tafelberg Road, Newlands Forest, Silvermine gate, Cecilia, Tokai) from SANBI, SANParks and the City first, then SAPS or the area's safety body for parking warnings, each dated.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Trailheads: parking, gate, hours, fee and parking safety, sourced and dated"`

### Task 8: "Before you go" on the route page and one line in the preview

**Files:**
- Create: `app/src/lib/components/Conditions.svelte`
- Modify: `app/src/routes/route/[id]/+page.svelte` (a "Before you go" section after the action row: Conditions, then the trailhead card(s) folded by name), `app/src/lib/components/RoutePreview.svelte` (one conditions line)
- Test: `app/src/lib/components/Conditions.test.ts`, `app/src/routes/route/route-page.test.ts`, `app/src/lib/components/RoutePreview.test.ts`

**Interfaces:**
- Consumes: `routeForecast`, `conditionLines`, `fireWarnings` (if Task 6 built it), `ageText`, route `exposure`, the route's top height (max of its line's elevations).
- `Conditions` props `{ lat: number; lon: number; topM: number; exposure?: Exposure; day?: string; short?: boolean }`. Each line names the day (`Today` or the hike's planned day) and the forecast's age (`from 2 h ago`); the credit at the foot.

- [ ] **Step 1: Failing tests** — with a saved fixture forecast the component shows `Today: Strong south-easter, 45 km/h at the top: exposed on the contour path.` and `from 2 h ago`; offline with nothing saved it shows the empty state; `short` shows only the first line; the route page renders "Before you go" after Start hike and before the map in DOM order.
- [ ] **Step 2: Run** `npx vitest run src/lib/components/Conditions.test.ts src/routes/route src/lib/components/RoutePreview.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Route page: Before you go, with the conditions and the trailhead"`

### Task 9: The offline-ready check on the Start hike sheet

**Rebase on `main` with W3 merged before starting.**

**Files:**
- Create: `app/src/lib/hike/readiness.ts`, `app/src/lib/components/ReadyCheck.svelte`
- Modify: `app/android/app/src/main/java/za/spoorsny/app/track/TrackRecorderPlugin.java` (`battery()` from `BatteryManager`), `app/src/lib/native/track-recorder-plugin.ts` (`battery(): Promise<{ level: number; charging: boolean }>`), `app/src/lib/components/HikeLog.svelte` (pass `ready` to W3's `StartHikeSheet`)
- Test: `app/src/lib/hike/readiness.test.ts`, `app/src/lib/components/ReadyCheck.test.ts`

**Interfaces:**
- Consumes: `regionPacks`, `checkRegionPack`, `downloadRegionPack`, `manifest()` (`region-packs.ts`); `savedForecast`; `livePosition.problem` (`PositionProblem`); `trackHealth`, `needsAttention`; `NATIVE`.
- Produces:
  ```ts
  export type ReadyLine = { id: 'map' | 'route' | 'forecast' | 'location' | 'recorder' | 'battery'; ok: boolean; text: string; fix?: { label: string; run: () => Promise<void> } };
  export function readyLines(input: { native: boolean; pack: RegionPackState | null; packBytes: number | null; routeSaved: boolean;
    forecast: Forecast | null; now: number; position: PositionProblem | null; health: RecordingHealth | null; battery: number | null }): ReadyLine[];
  ```
  Texts: `Map downloaded` / `Map not downloaded (48 MB)` with Download; `Route and write-up saved`; `Forecast saved, from 2 h ago` / `No forecast saved` with Update; `Location on and precise` / `Location is approximate` with Settings; `Recorder ready` / the first `needsAttention` problem with its fix; `Battery 64%` / `Battery 22%: charge before you go` (warn under 30%). On the web only map and location lines. Never blocks Start.

- [ ] **Step 1: Failing tests** — exact texts for each state; web returns only `map` and `location`; battery 22 is not ok; ReadyCheck renders a fix button per failing line and Start stays enabled.
- [ ] **Step 2: Run** `npx vitest run src/lib/hike/readiness.test.ts src/lib/components/ReadyCheck.test.ts` → FAIL.
- [ ] **Step 3: Implement**; `cd app/android && ./gradlew assembleDebug` succeeds.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Start hike: is the phone ready to go offline, never blocking"`

### Task 10: End to end

**Files:**
- Create: `app/e2e/before-you-go.spec.ts`

- [ ] **Step 1: Write the spec** with the forecast endpoint mocked through `page.route('**/api/v1/forecast**', …)` from the saved fixture: Skeleton Gorge's page shows Before you go with a condition line, `Weather data: MET Norway`, the Kirstenbosch Gate 1 trailhead with Fee and Hours chips; going offline (`context.setOffline(true)`) and reloading still shows the saved line with its age; Start hike shows the ready lines (web: map and location).
- [ ] **Step 2: Run** `cd app && npx playwright test e2e/before-you-go.spec.ts --workers=2` → PASS.
- [ ] **Step 3: Commit** — `git commit -m "e2e: Before you go, online and offline"`
