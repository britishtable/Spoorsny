import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// First run marked done, so its overlay covers no test but its own (e2e/first-run.spec.ts clears it).
// The file names every origin the configs serve on: local storage is kept per origin.
const FIRST_RUN_DONE = fileURLToPath(new URL('./e2e/first-run-done.json', import.meta.url));

// E2E_PORT serves the build on another port, so two checkouts on one machine can run the suite at
// once. The first-run flag is then set for that origin too, since the file names fixed ones.
const PORT = Number(process.env.E2E_PORT ?? 4173);
const STORAGE =
  PORT === 4173
    ? FIRST_RUN_DONE
    : {
        cookies: [],
        origins: [
          {
            origin: `http://localhost:${PORT}`,
            localStorage: [{ name: 'ks-first-run-done', value: '1' }]
          }
        ]
      };

export default defineConfig({
  testDir: './e2e',
  // Every test opens its own page, so a file's tests need not stay together: this is what lets
  // full-tests.yml share them evenly between machines.
  fullyParallel: true,
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    port: PORT,
    // E2E_REUSE=1 runs against a preview already serving on the port, for running one spec again
    // without building again.
    reuseExistingServer: process.env.E2E_REUSE === '1',
    // The build alone took over two minutes with other builds and browsers on the machine.
    timeout: 300_000,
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
  use: { baseURL: `http://localhost:${PORT}/`, storageState: STORAGE }
});
