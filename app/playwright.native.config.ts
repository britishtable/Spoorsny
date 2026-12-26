import { defineConfig } from '@playwright/test';

// Runs e2e-native/ against the Android app's own build, in a browser with the phone's recorder faked
// (e2e-native/fake-phone.ts): recording is in that build only. A config of its own, run after the
// others, for the reason playwright.subpath.config.ts gives.
const PORT = Number(process.env.E2E_PORT ?? 4175);

export default defineConfig({
  testDir: './e2e-native',
  fullyParallel: true,
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: process.env.E2E_REUSE === '1',
    timeout: 300_000,
    // The address reaches nothing, as in playwright.config.ts: scripts/build-native.mjs gives the app the live one.
    env: { VITE_KS_NATIVE: '1', VITE_API_BASE_URL: 'http://127.0.0.1:9', KS_NATIVE_OUT: 'build-native-test' }
  },
  use: {
    baseURL: `http://localhost:${PORT}/`,
    storageState: {
      cookies: [],
      origins: [{ origin: `http://localhost:${PORT}`, localStorage: [{ name: 'ks-first-run-done', value: '1' }] }]
    }
  }
});
