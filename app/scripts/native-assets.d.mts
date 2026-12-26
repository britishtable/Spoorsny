export function missingAssets(staticDir: string): string[];
export function nativeEnv(env: Record<string, string | undefined>): Record<string, string | undefined>;
/** The country backdrop: the two map archives the app carries. */
export const CARRIED_TILES: string[];
/** Takes every region's map out of the built app's tiles folder, leaving the country backdrop. */
export function keepOnlyBackdrop(tilesDir: string): void;
/** Deletes every source map under the built app; returns the paths deleted. */
export function removeSourceMaps(dir: string): string[];
/** Why the RevenueCat key a build was given must not go into the app, or null. */
export function wrongStoreKey(env: Record<string, string | undefined>): string | null;
