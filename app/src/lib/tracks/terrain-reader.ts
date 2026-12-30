import { base } from '$app/paths';
import { archiveHash, openArchive } from '$lib/map/tiles';
import { builtInHash } from '$lib/map/tile-manifest';
import { isPublishedTerrain, terrainEdition } from '$lib/map/terrain-editions';
import { tileArchiveUrl } from '$lib/map/style';
import type { Region } from '$lib/map/region';
import type { DemTile, TileReader } from './heights';

/**
 * Reads a region's terrain tiles straight from its archive, as pixels: the same archive the
 * map shades and tilts from. In the app that is the downloaded copy when there is one.
 */
export function terrainReader(region: Region): TileReader {
  const key = tileArchiveUrl('terrain', base, region);
  const archive = openArchive(key);
  const hash = archiveHash(key, builtInHash('terrain', region.id));
  const read = async (z: number, x: number, y: number): Promise<DemTile | null> => {
    const tile = await archive.getZxy(z, x, y);
    if (!tile?.data) return null;
    // Exactly the stored colours: a height is spread across the three of them.
    const image = await createImageBitmap(new Blob([tile.data]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
    if (!ctx) throw new Error('No canvas to read the terrain on.');
    ctx.drawImage(image, 0, 0);
    image.close();
    return { size: canvas.width, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  };
  return Object.assign(read, { edition: terrainEdition(hash), published: isPublishedTerrain(hash, region.id) });
}
