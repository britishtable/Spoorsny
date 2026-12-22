# W4 Pocket alerts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An option in Settings, off by default, that vibrates and shows a lock-screen notification when a hike in hiking mode comes close to a landmark or leaves the route, decided on time by the native recorder, not by the page.

**Architecture:** At Start hike (and on restore), the page hands the recorder service the hike's line and its ahead items (W3's `AheadItem` shape). A pure Java `AlertPlanner`, unit-tested like `TrackFilter`, checks each fix the service already receives and returns the alerts to raise; the service raises them on a separate notification channel. The page sends the payload only when the option is on, and never raises alerts itself.

**Tech Stack:** Android (Java 17, Capacitor 8 plugin), JUnit 4 (`app/android/app/src/test`), SvelteKit 2 + Svelte 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 2 anti-goal "Chatty alerts", 3 background GPS, 5.A "Pocket alerts", 6 row W4).

**Branch:** `pocket-alerts`, wave 3, cut from `main` after W3 (`hiking-mode`) and W5 (`before-you-go`, which adds `battery()` to the same plugin) have merged. Shares `routes/settings/+page.svelte` with W8 (one row each). Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- **Off by default.** Nothing vibrates or notifies unless the hiker turned the option on, and then only for "close to" landmarks and for leaving the route.
- Alerts are decided in native code (the WebView gets background fixes about 34 s late, or not at all when frozen). The page never vibrates or notifies.
- The same numbers as W3's `lib/hike/ahead.ts` and `progress.ts`: notice window 50–150 m ahead (the alert fires at the near edge of the window the first time it is entered), one alert per 500 m walked, off route past 40 m with 10 m hysteresis back to 30 m. Both sides read them from one payload, so they cannot drift.
- The existing notification permission check (`RecordCheck`, `health()`) covers the permission; no new prompt.
- Colours only from the fynbos palette tokens in `app/src/app.css`; Settings row in the page vocabulary.
- Svelte 5 trims edge whitespace: compare normalised text. Playwright only with `--workers=2`.
- The owner's yes before any push, server deploy, tile upload, or bucket/secret change.

## Review Focus

- **Pocket alerts on, then the hiker turns the screen on as the alert fires**: the page shows its own on-screen notice but no second vibration; the service's alert is not repeated by the page. Test in Task 3 (the page never calls a vibrate API).
- **An out-and-back on the way down**: a landmark alerted on the way up is not alerted again (once per landmark per hike, as W3's on-screen `shownIds`). Test in Task 1.
- **Android kills the WebView mid-hike**: the service keeps alerting from its own copy of the payload. Test in Task 2 (payload stored in the service, not read back from the page).
- **Finish or Stop recording from the notification**: alerts stop with the recording. Test in Task 2.
- **The option turned off mid-hike**: `clearAlerts` is sent and no further alert fires. Test in Task 3.

---

### Task 1: `AlertPlanner`, pure Java

**Files:**
- Create: `app/android/app/src/main/java/za/spoorsny/app/track/AlertPlanner.java`
- Test: `app/android/app/src/test/java/za/spoorsny/app/track/AlertPlannerTest.java`

**Interfaces:**
- Produces:
  ```java
  public final class AlertPlanner {
    public record Item(String id, String name, double alongM, String side) {}
    public record Settings(double noticeNearM, double noticeFarM, double spacingM, double offRouteM, double backOnM) {}
    public record Alert(String kind /* "close" | "off" */, String text) {}
    public AlertPlanner(double[][] line /* [lon, lat] */, boolean outAndBack, List<Item> items, Settings s);
    /** Feeds one accepted fix; returns the alerts to raise now (at most one). */
    public List<Alert> onFix(double lon, double lat, double accuracyM, long at);
  }
  ```
  Texts: `Breakfast Rock, 50 m ahead, on your left`; `Off route by 60 m`. Along-line location keeps continuity with the previous position (the same cheapest-pass rule as `locateOnLine`: going back costs three times going on), so an out-and-back's way down doesn't snap to the way up. Accuracy worse than 100 m is ignored.

- [ ] **Step 1: Failing tests** — on a straight 2 km line with items at 600 m (own) and 650 m (viewpoint): a fix at 460 m gives one `close` alert for the own item; the viewpoint never alerts within the same 500 m; walking back down after 2 km gives no second alert for either; 60 m off gives `Off route by 60 m` once, nothing more until back within 30 m and off again; a 150 m-accuracy fix gives nothing.
- [ ] **Step 2: Run** `cd app/android && ./gradlew testDebugUnitTest --tests za.spoorsny.app.track.AlertPlannerTest` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Recorder: a pure planner for close-to and off-route alerts"`

### Task 2: The service raises them; the plugin takes the payload

**Files:**
- Modify: `app/android/app/src/main/java/za/spoorsny/app/track/TrackRecorderService.java` (hold an `AlertPlanner`; feed it from `onBatch`; raise alerts on a new channel `alerts`, `IMPORTANCE_HIGH`, vibration pattern short-short; drop the planner in `end()`), `TrackRecorderPlugin.java` (`setAlerts`, `clearAlerts`), `TrackLog.java` (log each alert raised)
- Test: `app/android/app/src/test/java/za/spoorsny/app/track/AlertPayloadTest.java` (parsing the payload JSON into planner input)

**Interfaces:**
- Produces (plugin methods):
  ```
  setAlerts({ line: [number, number][], outAndBack: boolean, items: { id, name, alongM, side }[],
              settings: { noticeNearM, noticeFarM, spacingM, offRouteM, backOnM } }) → void
  clearAlerts() → void
  ```
  The service keeps its own copy (also written to its private file beside the track store, so a service restart while recording keeps alerting); `end()` clears it.

- [ ] **Step 1: Failing test** — `AlertPayload.parse(json)` builds the planner input; a payload with fewer than two line points throws `IllegalArgumentException`; round-trip to and from the stored file is equal.
- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests za.spoorsny.app.track.AlertPayloadTest` → FAIL.
- [ ] **Step 3: Implement** (`AlertPayload` as a small class beside `AlertPlanner`).
- [ ] **Step 4: Run** → PASS; `./gradlew assembleDebug` succeeds.
- [ ] **Step 5: Commit** — `git commit -m "Recorder: setAlerts/clearAlerts, alerts raised by the service on their own channel"`

### Task 3: The page's side and the Settings switch

**Files:**
- Modify: `app/src/lib/native/track-recorder-plugin.ts` (types for `setAlerts`, `clearAlerts`), `app/src/routes/settings/+page.svelte` (one row under Track recording: "Alerts in your pocket", off by default, the line "Vibrates and shows a notification near a landmark or when you leave the route. Uses the recording's notification.")
- Create: `app/src/lib/hike/pocket.ts`
- Modify: `app/src/lib/hike/session.svelte.ts` (call `syncPocketAlerts` on begin, restore, option change and end)
- Test: `app/src/lib/hike/pocket.test.ts`, `app/src/routes/settings/settings.test.ts`

**Interfaces:**
- Consumes: W3's `HikePlan`, `AheadItem`, `NOTICE_NEAR_M`, `NOTICE_FAR_M`, `NOTICE_SPACING_M`, `OFF_ROUTE_M`; `NATIVE`.
- Produces:
  ```ts
  export const pocketAlerts: Writable<boolean>;          // localStorage 'ks-pocket-alerts', default false
  export function alertPayload(plan: HikePlan, items: AheadItem[]): Parameters<TrackRecorderPlugin['setAlerts']>[0];
  export async function syncPocketAlerts(session: { plan: HikePlan; items: AheadItem[]; record: boolean } | null, on: boolean): Promise<void>;
  ```
  Sends only when native, recording, the plan has a line and `on`; otherwise `clearAlerts`. Errors are swallowed (an alert must never stop a hike).

- [ ] **Step 1: Failing tests** — `pocketAlerts` starts false with nothing stored; `alertPayload` carries the numbers from `ahead.ts`/`route-status.ts` exactly and `outAndBack: true` for that shape; `syncPocketAlerts(session, true)` calls `setAlerts` once when native and recording, never on the web, never with `record: false`; turning it off calls `clearAlerts`; no module in `src/lib/hike` references `navigator.vibrate` (grep in the test). Settings shows the row, unchecked by default.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/hike/pocket.test.ts src/routes/settings/settings.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Settings: alerts in your pocket, off by default, handed to the recorder"`

### Task 4: Check on the emulator

**Files:**
- Modify: `docs/superpowers/plans/2026-12-22-w4-pocket-alerts.md` (tick the steps; note results), no code unless the check finds a fault.

- [ ] **Step 1:** Build and install (`cd app && npm run android`), turn the option on, Start hike on Skeleton Gorge, lock the screen, and play a GPX along the route through the emulator's location controls (the recipe in memory `native-track-recorder.md`).
- [ ] **Step 2:** Expected: one vibration and notification near Breakfast Rock within a few seconds of crossing the 50 m mark, one when 60 m off; none with the option off; the recorder log lists each alert.
- [ ] **Step 3: Commit** any fix with its own test, message naming what the emulator showed.
