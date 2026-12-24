# W9 Crash and error reporting — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** JavaScript errors (app WebView and website) and native Android crashes reach Sentry's free tier with personal data scrubbed before sending, alongside Google Play's Android vitals; disclosed in the privacy policy, with an off switch in Settings.

**Architecture:** A pure scrubber (`lib/errors/scrub.ts`) removes positions, emails, ids, IPs, track and note text, and reduces URLs to their route pattern; it runs in Sentry's `beforeSend` and `beforeBreadcrumb`. `@sentry/capacitor` with `@sentry/svelte` initialises once from `+layout.svelte` (the app is static, so no server hooks); on the phone it also reports native crashes. No performance tracing, no session replay. Play vitals needs nothing built.

**Tech Stack:** `@sentry/capacitor` and `@sentry/svelte` (versions pinned to the pair `@sentry/capacitor` documents), SvelteKit 2 static adapter, Capacitor 8 (Android), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 5.D8, 6 row W9, 7 answer 12).

**Branch:** `error-reporting`, wave 1, cut from `main` after `places`, `hike-fixes` and `ui-fixes` merge. Shares `routes/settings/+page.svelte` (one row) and `routes/privacy/+page.svelte` with nothing else in this design. Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- **Scrubbed before anything is sent**: no positions (in breadcrumbs, URLs, messages or extras), no email, account id or IP (`sendDefaultPii: false`, user never set), no track or note text; URLs reduced to their route pattern (`/route/[id]`, `/hike/[id]`, `/f/[code]`). A event the scrubber can't make safe is dropped, not sent.
- Sentry project in the **EU data region**; DSN from build config (`PUBLIC_SENTRY_DSN`); unset, Sentry is never initialised (development, tests, forks).
- No tracing (`tracesSampleRate: 0`), no replay. Error `sampleRate` set to fit the free tier's monthly event limit (check the current limit on Sentry's pricing page before choosing).
- On by default, disclosed in the privacy policy, with an off switch in Settings that takes effect at once.
- Colours and page vocabulary from `app/src/app.css`; Svelte 5 trims edge whitespace. Playwright only with `--workers=2`.
- **The owner's yes before creating the Sentry project or account, adding the DSN to any build or CI secret, and any push.**

## Review Focus

- **An error thrown while hiking with a fix in scope**: the message or extra containing `-33.98563, 18.43013` is scrubbed (and `lat=`/`lon=` query strings). Test in Task 1.
- **A fetch breadcrumb to `/api/v1/forecast?lat=…&lon=…`**: kept as `/api/v1/forecast` with no query. Test in Task 1.
- **Reporting switched off, then an error**: nothing is sent, and native crash reporting is off too from the next start. Test in Task 2.
- **A GPX import failing on a file with the hiker's name in it**: the file's text never appears in the event. Test in Task 1 (keys `gpx`, `notes`, `description`, `text` dropped from extras and contexts).
- **No DSN at build** (local builds, e2e): no Sentry code runs and no network call is made. Test in Task 2.

---

### Task 1: The scrubber

**Files:**
- Create: `app/src/lib/errors/scrub.ts`
- Test: `app/src/lib/errors/scrub.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function scrubText(s: string): string;            // coordinate pairs and lat/lon numbers → '[position]', emails → '[email]', UUIDs → '[id]', IPv4/6 → '[ip]'
  export function routePattern(url: string): string;       // path only, ids replaced: '/route/[id]', query and hash dropped
  export function scrubEvent<E extends { message?: string; request?: { url?: string }; extra?: Record<string, unknown>; contexts?: Record<string, unknown>; exception?: { values?: { value?: string }[] }; user?: unknown }>(e: E): E | null;
  export function scrubBreadcrumb<B extends { message?: string; data?: Record<string, unknown> }>(b: B): B | null;
  export const DROPPED_KEYS: string[];                      // 'gpx', 'notes', 'description', 'text', 'track', 'points', 'lat', 'lon', 'coords', 'email', 'userId'
  ```
- [ ] **Step 1: Failing tests** — `scrubText('at -33.98563, 18.43013 now')` is `at [position] now`; `scrubText('lat=-33.98&lon=18.43')` has no digits after `lat=`/`lon=`; `routePattern('https://spoorsny.app/route/skeleton-gorge?rev=1#x')` is `/route/[id]`; `scrubEvent` removes `user`, drops `DROPPED_KEYS` anywhere in `extra`/`contexts`, and scrubs every exception value; a breadcrumb `fetch` to `/api/v1/forecast?lat=-33.99&lon=18.43` keeps `url: '/api/v1/forecast'`; an event whose message is still unsafe after scrubbing (a 10-digit run that looks like a phone number) has it replaced.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/errors/scrub.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Errors: a scrubber for positions, emails, ids, text and URLs"`

### Task 2: Sentry, initialised once, with the switch

**Files:**
- Create: `app/src/lib/errors/report.ts`
- Modify: `app/package.json` (`@sentry/capacitor`, `@sentry/svelte`, pinned), `app/src/routes/+layout.svelte` (call `initErrorReports()` once), `app/src/routes/settings/+page.svelte` (row "Send crash reports", with the line "Sends what went wrong, with no position, track or account details."), `app/android/app/build.gradle` / `capacitor.settings.gradle` as `npx cap sync` writes them
- Test: `app/src/lib/errors/report.test.ts`, `app/src/routes/settings/settings.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const errorReports: Writable<boolean>;          // localStorage 'ks-error-reports', default true
  export function sentryOptions(dsn: string, release: string): Record<string, unknown>; // sendDefaultPii false, tracesSampleRate 0, sampleRate, beforeSend → scrubEvent, beforeBreadcrumb → scrubBreadcrumb, environment
  export async function initErrorReports(): Promise<void>;  // no-op without PUBLIC_SENTRY_DSN or with the switch off; dynamic import of Sentry so it isn't in the bundle path otherwise
  ```
  Turning the switch off calls `Sentry.close()` and stops sending at once; on the phone native crash reporting follows from the next start.

- [ ] **Step 1: Failing tests** (Sentry module mocked): with no DSN, `initErrorReports` never imports Sentry; with a DSN and the switch on, `init` gets `sendDefaultPii: false`, `tracesSampleRate: 0`, and `beforeSend` returns the scrubbed event; switch off before init → no `init`; switch off after → `close` called. Settings shows the row, on by default.
- [ ] **Step 2: Run** `npx vitest run src/lib/errors/report.test.ts src/routes/settings/settings.test.ts` → FAIL.
- [ ] **Step 3: Implement**; `npx cap sync android` and `cd android && ./gradlew assembleDebug` succeed.
- [ ] **Step 4: Run** → PASS; `npm run build` with no DSN contains no request to `sentry.io` (grep the build output for `ingest`).
- [ ] **Step 5: Commit** — `git commit -m "Crash reports: Sentry on the web and the phone, scrubbed, with an off switch"`

### Task 3: The privacy page says so

**Files:**
- Modify: `app/src/routes/privacy/+page.svelte` (a section "Crash reports": what is sent (the error, the screen's route pattern, the app version, the phone model and Android version), what is never sent (positions, tracks, notes, email, account), where it goes (Sentry, EU region; Google Play's Android vitals), how long it's kept (Sentry's retention for the plan), and the switch in Settings)
- Test: `app/src/routes/privacy/privacy.test.ts`

- [ ] **Step 1: Failing test** — the page has a "Crash reports" heading and mentions `Sentry`, `Google Play`, `Settings` and that positions are never sent.
- [ ] **Step 2: Run** `npx vitest run src/routes/privacy` → FAIL.
- [ ] **Step 3: Write it** in the page's existing voice.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Privacy: what crash reports carry and how to turn them off"`

### Task 4: Prove it end to end (needs the owner's DSN)

**Files:** none unless a fault is found.

- [ ] **Step 1:** With the owner's yes and a DSN in a local `.env` (never committed), build the app, throw a test error from the console on a route page with live position on, and force a native test crash on the emulator.
- [ ] **Step 2:** In Sentry, check both arrived, the event's URL is `/route/[id]`, no breadcrumb or extra carries a coordinate, email or note, and the user has no IP. Turn the switch off and repeat: nothing arrives.
- [ ] **Step 3:** Record the results and the chosen `sampleRate` against the free tier's limit in the plan's checkboxes; commit any fix with its test.
