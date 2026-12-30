/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import sirv from 'sirv';
import { fileURLToPath } from 'node:url';

const appStatic = fileURLToPath(new URL('../../app/static', import.meta.url));

/**
 * In dev and preview the game reads the map archives and fonts the app already has on disk
 * (app/static/tiles, app/static/fonts), so it needs no network. sirv answers byte ranges,
 * which PMTiles asks for. The published build reads tiles.spoorsny.app instead (VITE_REMOTE_TILES=1).
 */
function appMaps(): Plugin {
  const serve = sirv(appStatic, { dev: true });
  // Returns nothing: Vite would take a returned function for a hook to run later.
  const use = (server: { middlewares: { use: (fn: (req: any, res: any, next: () => void) => void) => void } }): void => {
    server.middlewares.use((req, res, next) => (/^\/(tiles|fonts)\//.test(req.url ?? '') ? serve(req, res, next) : next()));
  };
  return { name: 'app-maps', configureServer: use, configurePreviewServer: use };
}

export default defineConfig({
  // Relative, so the build can be put in any folder of the site (spoorsny.app/games/whichroute/).
  base: './',
  plugins: [svelte(), appMaps()],
  server: { port: 5198, fs: { allow: ['../..'] } },
  build: { target: 'es2022' },
  test: { include: ['src/**/*.test.ts'] }
});
