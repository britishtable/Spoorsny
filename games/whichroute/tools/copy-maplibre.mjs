// MapLibre starts its worker from a file of its own, and that file imports its neighbour by a
// relative address, so both are served as they are, next to each other (the app does the same).
import { copyFileSync, mkdirSync } from 'node:fs';
const from = new URL('../node_modules/maplibre-gl/dist/', import.meta.url), to = new URL('../public/maplibre/', import.meta.url);
mkdirSync(to, { recursive: true });
for (const f of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) copyFileSync(new URL(f, from), new URL(f, to));
