import { sentryVitePlugin } from '@sentry/vite-plugin';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { routeLinesPlugin } from './vite-plugin-route-lines';

// Only the published site's build has the token (deploy.yml). It makes source maps, uploads them
// to Sentry so crash reports show our own lines, then deletes them, so they are never published.
// Without the token nothing changes. The Android build is left out: its release is named
// differently (src/lib/errors/report.ts).
const sentryToken = process.env.VITE_KS_NATIVE === '1' ? undefined : process.env.SENTRY_AUTH_TOKEN;

export default defineConfig({
  // Sentry's plugin goes last, as its guide asks.
  plugins: [
    sveltekit(),
    routeLinesPlugin(),
    sentryToken
      ? sentryVitePlugin({
          org: 'student-trove',
          project: 'spoorsny',
          url: 'https://de.sentry.io',
          authToken: sentryToken,
          release: { name: 'spoorsny-web', setCommits: false },
          sourcemaps: { delete: true },
          telemetry: false,
          // Sentry being down must not stop the site from publishing.
          errorHandler: (error) => console.warn(`Sentry upload failed: ${error.message}`)
        })
      : null
  ],
  build: sentryToken ? { sourcemap: 'hidden' } : undefined,
  // PUBLIC_SENTRY_DSN is read as import.meta.env, which, unlike $env/static/public, builds with it unset.
  envPrefix: ['VITE_', 'PUBLIC_'],
  resolve: process.env.VITEST ? { conditions: ['browser'] } : undefined,
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest-setup.ts'],
    globals: true,
    include: ['src/**/*.{test,spec}.ts', 'scripts/**/*.{test,spec}.ts', '*.test.ts']
  }
});
