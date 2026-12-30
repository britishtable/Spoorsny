import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  // Relative, so the build can be put in any folder of the site (spoorsny.app/games/skyline/).
  base: './',
  plugins: [svelte()],
  server: { port: 5190 },
  preview: { port: 5191 },
  build: { target: 'es2022' },
  test: { include: ['src/**/*.test.ts', 'tools/**/*.test.ts'], testTimeout: 60000 }
});
