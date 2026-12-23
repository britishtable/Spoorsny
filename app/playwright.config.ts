import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// First run marked done, so its overlay covers no test but its own (e2e/first-run.spec.ts clears it).
// The file names every origin the configs serve on: local storage is kept per origin.
const FIRST_RUN_DONE = fileURLToPath(new URL('./e2e/first-run-done.json', import.meta.url));

export default defineConfig({
  testDir: './e2e',
  // Every test opens its own page, so a file's tests need not stay together: this is what lets
  // full-tests.yml share them evenly between machines.
  fullyParallel: true,
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173',
    port: 4173,
    reuseExistingServer: false,
    timeout: 120_000,
    // Without a server address the app never asks for a forecast. This one reaches nothing (refused
    // at once, no DNS), so no test reaches the live server: a spec that needs an answer mocks it
    // (before-you-go.spec.ts).
    env: { VITE_API_BASE_URL: 'http://127.0.0.1:9' }
  },
  // Trailing slash matters: specs goto()/click relative URLs with no leading
  // slash (e.g. 'route/x', not '/route/x') so they resolve underneath
  // whichever config's base path — see playwright.subpath.config.ts, whose
  // baseURL has a real path component. Per the WHATWG URL spec a leading '/'
  // re-roots at the origin, which would silently drop a base path prefix;
  // consistent trailing-slash baseURLs plus leading-slash-free specs avoid
  // that regardless of which config is running.
  use: { baseURL: 'http://localhost:4173/', storageState: FIRST_RUN_DONE }
});
