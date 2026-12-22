import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// First run marked done, so its overlay covers no test but its own (e2e/first-run.spec.ts clears it).
// The file names every origin the configs serve on: local storage is kept per origin.
const FIRST_RUN_DONE = fileURLToPath(new URL('./e2e/first-run-done.json', import.meta.url));

// Opens the build that is about to be published, as it stands in build/ (it does not build), and
// checks that its maps come from tiles.spoorsny.app. Needs the network, so it is not part of
// test:e2e. To run it here:
//   VITE_REMOTE_TILES=1 npm run build && npm run test:published
const PORT = 4175;

export default defineConfig({
  testDir: './e2e-published',
  webServer: {
    command: `npm run preview -- --port ${PORT}`,
    port: PORT,
    reuseExistingServer: false,
    timeout: 60_000
  },
  use: { baseURL: `http://localhost:${PORT}/`, storageState: FIRST_RUN_DONE }
});
