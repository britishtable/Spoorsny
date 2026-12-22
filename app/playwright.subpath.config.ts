import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// First run marked done, so its overlay covers no test but its own (e2e/first-run.spec.ts clears it).
// The file names every origin the configs serve on: local storage is kept per origin.
const FIRST_RUN_DONE = fileURLToPath(new URL('./e2e/first-run-done.json', import.meta.url));

// Runs the e2e/ tests tagged @subpath against a build served under a path, BASE_PATH=/KaapSpoor,
// which is what production was before it had its own address (spoorsny.app, at the root),
// on a different port so this webServer never collides with
// playwright.config.ts's own. Every route this branch fixed — the maplibre
// worker URL, pmtiles URLs, font URLs, in-app links — was base-path
// dependent, so a suite that only ever exercised BASE_PATH='' would pass CI
// while shipping a broken production site.
//
// A separate config (not a second Playwright "project" sharing one config)
// on purpose: Playwright starts every webServer concurrently and does not
// wait for one to finish before starting another, so two `npm run build`
// invocations under a single config's webServer list would race on the
// static/maplibre and static/data output that `npm run build` writes as a
// side effect. Two sequential `playwright test` runs (package.json's "test:e2e") avoid that race.
//
// Only @subpath tests: the worker, tiles, fonts and links are what a path can break. Everything
// else behaves the same at either address, and running it all twice took 15 minutes.
const PORT = 4174;
const BASE_PATH = '/KaapSpoor';

export default defineConfig({
  testDir: './e2e',
  grep: /@subpath/,
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT}`,
    port: PORT,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { BASE_PATH }
  },
  use: { baseURL: `http://localhost:${PORT}${BASE_PATH}/`, storageState: FIRST_RUN_DONE }
});
