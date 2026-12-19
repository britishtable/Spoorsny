/**
 * Whether this website reads its maps from tiles.spoorsny.app. Set for the build that is
 * published (.github/workflows/deploy.yml); dev, tests and any other build read the archives in
 * static/tiles, so they need no network. The Android app does not look at this.
 */
export const REMOTE_TILES: boolean = import.meta.env.VITE_REMOTE_TILES === '1';
