import { get } from 'svelte/store';
import { hikes } from '$lib/journal/store';
import { saDate } from '$lib/tracks/save-recording';
import { loadPhotos, photoBlob, photoRecords, type Photo } from './store';
import { zipStored } from './zip';

/**
 * The viewer's photos (and those on no account) as one zip: each full photo, and photos.json saying
 * what each is. A full photo not on the device is fetched with `ensure`; one that can't be is left out
 * and counted.
 */
export async function collectPhotos(
  viewer: string | null,
  ensure: ((id: string) => Promise<Blob | undefined>) | null,
): Promise<{ zip: Blob; count: number; leftOut: number }> {
  await loadPhotos();
  const all = get(hikes);
  const mine = get(photoRecords).filter((p) => !p.deleted && (p.owner === null || p.owner === viewer));
  const listed: Record<string, unknown>[] = [];
  const files: { name: string; data: Uint8Array; modified?: Date }[] = [];
  let leftOut = 0;
  for (const p of mine) {
    const h = all.get(p.hikeId);
    let full = p.hasFull ? await photoBlob(p.id, 'full') : undefined;
    if (!full && ensure) full = await ensure(p.id).catch(() => undefined);
    if (!full) {
      leftOut++;
      continue;
    }
    const day = p.takenAt ? saDate(Date.parse(p.takenAt)) : (h?.date ?? 'undated');
    files.push({
      name: `photos/${day}-${p.id}.jpg`,
      data: new Uint8Array(await full.arrayBuffer()),
      modified: p.takenAt ? new Date(p.takenAt) : undefined,
    });
    listed.push(entry(p, h?.title.trim() || h?.routeId || 'Untitled hike', h?.date ?? null));
  }
  const json = new TextEncoder().encode(JSON.stringify(listed, null, 2));
  return { zip: zipStored([{ name: 'photos.json', data: json }, ...files]), count: files.length, leftOut };
}

function entry(p: Photo, hike: string, date: string | null): Record<string, unknown> {
  return { id: p.id, hike, date, description: p.description, takenAt: p.takenAt, pin: p.pin };
}
