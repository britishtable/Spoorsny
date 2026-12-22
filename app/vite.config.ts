import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { routeLinesPlugin } from './vite-plugin-route-lines';

export default defineConfig({
  plugins: [sveltekit(), routeLinesPlugin()],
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
