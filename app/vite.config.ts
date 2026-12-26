import { sentryVitePlugin } from '@sentry/vite-plugin';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { routeLinesPlugin } from './vite-plugin-route-lines';
import { SENTRY_ORG, SENTRY_PROJECT, SENTRY_URL, sentryUpload } from './scripts/sentry-upload.mjs';

// A build with SENTRY_AUTH_TOKEN makes source maps, uploads them to Sentry so crash reports show our
// own lines, then deletes them, so they are never published or put in the app. The website uploads
// under its release, the Android build under the one its app reports (scripts/sentry-upload.mjs).
// Without the token nothing changes.
const upload = sentryUpload(process.env);

export default defineConfig({
  // Sentry's plugin goes last, as its guide asks.
  plugins: [
    sveltekit(),
    routeLinesPlugin(),
    upload
      ? sentryVitePlugin({
          org: SENTRY_ORG,
          project: SENTRY_PROJECT,
          url: SENTRY_URL,
          authToken: upload.token,
          release: { name: upload.release, setCommits: false },
          sourcemaps: { delete: true },
          telemetry: false,
          // Sentry being down must not stop the site from publishing, or the app from building.
          errorHandler: (error) => console.warn(`Sentry upload failed: ${error.message}`)
        })
      : null
  ],
  build: upload ? { sourcemap: 'hidden' } : undefined,
  // PUBLIC_SENTRY_DSN is read as import.meta.env, which, unlike $env/static/public, builds with it unset.
  envPrefix: ['VITE_', 'PUBLIC_'],
  // src/lib/data/notices.ts imports it, and `npm run dev` serves nothing of static/ to an import unless told to.
  server: { fs: { allow: ['static/notices.json'] } },
  resolve: process.env.VITEST ? { conditions: ['browser'] } : undefined,
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest-setup.ts'],
    globals: true,
    include: ['src/**/*.{test,spec}.ts', 'scripts/**/*.{test,spec}.ts', '*.test.ts']
  }
});
