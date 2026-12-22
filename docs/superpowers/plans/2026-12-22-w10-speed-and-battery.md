# W10 Speed and battery, measured on the owner's phone — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure hiking mode's battery use and the map's open times on the owner's phone during a real recorded hike, against the decided budget of at most 8% per hour, and write the results to the repo before the closed test.

**Architecture:** Not a feature: the recorder's existing log (`TrackLog`) gains battery readings each hour and performance marks the page sends (map cold and warm open, hiking mode start), and a small script turns a shared log into the numbers. The owner walks; Claude reads the log. Anything over budget becomes its own plan.

**Tech Stack:** Android (Java, `BatteryManager`), Capacitor plugin call, the Performance API in the page, a Node script under `app/scripts/`, Vitest, JUnit.

**Spec:** `docs/superpowers/specs/2026-12-22-modes-and-launch-quality-design.md` (sections 2 goal 7, 3 Battery, 5.D9, 6 row W10, 7 answer 6, 8 last line).

**Branch:** `battery-measure`, after W3 (`hiking-mode`) and W4 (`pocket-alerts`) have merged and are installed on the owner's phone. Index: `2026-12-22-modes-and-launch-quality-index.md`.

## Global Constraints

- No `Co-Authored-By` trailer on any commit.
- **Battery budget: at most 8% per hour** of hiking mode with recording, screen mostly off. Anything over it is fixed (its own plan) before the closed test.
- Launch bar: the map opens in under 3 s on a cheap Android phone, checked separately from the owner's phone.
- The walk is the owner's: 2 hours or more, recorded, in hiking mode, screen mostly off with checks on; plus the same short walk once in planning mode and once in hiking mode.
- Logs stay on the phone until the owner shares them (`shareLog`); a log contains positions, so it is read locally and **never committed**. Only the derived numbers are written to the repo.
- The owner's yes before any push, server deploy, tile upload, or bucket/secret change.

## Review Focus

- **The phone charging during part of the walk** (a power bank): those hours are excluded from the per-hour figure. Test in Task 2.
- **A log that rotated mid-hike** (`TrackLog.rotate`): the script reads every file in order. Test in Task 2.
- **Fewer than two battery readings** (a walk under an hour): the script says so rather than dividing by zero. Test in Task 2.
- **The WebView frozen for long stretches**: page marks are missing for those spans; the native battery readings still cover them. Test in Task 2.
- **Battery saver on during the walk**: recorded in the log (`logPower` already does) and called out in the results. Test in Task 2.

---

### Task 1: Battery readings and page marks in the recorder log

**Files:**
- Modify: `app/android/app/src/main/java/za/spoorsny/app/track/TrackRecorderService.java` (every 15 minutes while recording and at start/stop: `log.event("battery", "level=<pct> charging=<bool> screen=<on|off>")`), `TrackRecorderPlugin.java` (`mark({ name, ms })` → `log.event("mark", "<name> <ms>")`), `app/src/lib/native/track-recorder-plugin.ts` (type), `app/src/lib/perf/marks.ts` (create: `markOnce(name)` reading `performance.now()` against navigation start, sent only when native and recording or when a debug flag is set)
- Modify: `app/src/lib/map/view/base-map.svelte.ts` (mark `map-style-loaded` and `map-first-idle`), `app/src/lib/hike/session.svelte.ts` (mark `hiking-mode-ready`)
- Test: `app/android/app/src/test/java/za/spoorsny/app/track/TrackLogTest.java` (battery line format), `app/src/lib/perf/marks.test.ts`

- [ ] **Step 1: Failing tests** — the battery line parses back to level, charging and screen; `markOnce('map-first-idle')` calls the plugin once per page load, never on the web without the debug flag.
- [ ] **Step 2: Run** `cd app/android && ./gradlew testDebugUnitTest --tests za.spoorsny.app.track.TrackLogTest` and `cd app && npx vitest run src/lib/perf/marks.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; `./gradlew assembleDebug` succeeds.
- [ ] **Step 5: Commit** — `git commit -m "Recorder log: battery every 15 minutes and the page's open-time marks"`

### Task 2: A script that reads the log

**Files:**
- Create: `app/scripts/read-recorder-log.mjs`, `app/scripts/read-recorder-log.test.ts` (fixtures written in the test, with made-up positions)

**Interfaces:**
- Produces: `node scripts/read-recorder-log.mjs <log files…>` printing: walk length, % per hour on battery (charging spans excluded), gaps over 60 s between stored points, the largest page batch delay, each mark's value (cold open = first launch of the day, warm otherwise), battery saver on/off spans.

- [ ] **Step 1: Failing tests** — two files from a rotation are read in order; 100% → 86% over 2 h with a 20-minute charging span gives the rate over the 1 h 40 min on battery; one reading gives `not enough battery readings`; marks are reported by name; a `power saveMode=true` event is listed.
- [ ] **Step 2: Run** `npx vitest run scripts/read-recorder-log.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "A script that turns a recorder log into battery and open-time numbers"`

### Task 3: The walks and the results

**Files:**
- Create: `docs/measurements/2026-12-hiking-mode-battery.md` (numbers only, no positions)

- [ ] **Step 1:** Build and install on the owner's phone (with the owner's yes for any release build). Ask the owner for: a recorded hike of 2 h or more in hiking mode, screen mostly off; the same short walk once in planning mode and once in hiking mode; battery % at the start and each hour if they can note it; then Share recording log.
- [ ] **Step 2:** Run the script on the shared logs; write the results: % per hour against the 8% budget, gaps and batch delays (against the GPS spike's ~34 s), cold and warm map open, hiking mode ready time, any jank the owner saw in the strip, planning vs hiking on the short walk.
- [ ] **Step 3:** Check the map's open time on a cheap Android phone separately (cold open under 3 s) and add it.
- [ ] **Step 4:** For anything over budget, write a separate fix plan under `docs/superpowers/plans/` and list it in the results.
- [ ] **Step 5: Commit** — `git commit -m "Hiking mode measured on the owner's phone: battery, gaps and open times"`
