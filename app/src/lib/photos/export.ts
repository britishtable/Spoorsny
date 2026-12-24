import { get } from 'svelte/store';
import { hikes } from '$lib/journal/store';
import { saDate } from '$lib/tracks/save-recording';
import { loadVisits, visitRecords } from '$lib/visits/store';
import { loadPhotos, photoBlob, photoRecords, type Photo } from './store';
import { zipStored } from './zip';

/**
 * The viewer's photos (and those on no account) as one zip: each full photo, and photos.json saying
 * what each is: the hike it is on, or the place (its landmark id) for a photo on a place ticked by hand. A full photo not on the device is fetched with `ensure`; one that can't be is left out
 * and counted. `picture` fetches the viewer's profile picture, when they have one.
 */
export async function collectPhotos(
  viewer: string | null,
  ensure: ((id: string) => Promise<Blob | undefined>) | null,
  picture: (() => Promise<Blob>) | null = null,
): Promise<{ zip: Blob; count: number; leftOut: number }> {
  await Promise.all([loadPhotos(), loadVisits()]);
  const all = get(hikes);
  const visits = new Map(get(visitRecords).map((v) => [v.id, v]));
  const mine = get(photoRecords).filter((p) => !p.deleted && (p.owner === null || p.owner === viewer));
  const listed: Record<string, unknown>[] = [];
  const files: { name: string; data: Uint8Array; modified?: Date }[] = [];
  let leftOut = 0;
  for (const p of mine) {
    const h = p.hikeId ? all.get(p.hikeId) : undefined;
    const visit = p.visitId ? visits.get(p.visitId) : undefined;
    let full = p.hasFull ? await photoBlob(p.id, 'full') : undefined;
    if (!full && ensure) full = await ensure(p.id).catch(() => undefined);
    if (!full) {
      leftOut++;
      continue;
    }
    const visitDay = visit?.visitedOn?.length === 10 ? visit.visitedOn : undefined;
    const day = p.takenAt ? saDate(Date.parse(p.takenAt)) : (h?.date ?? visitDay ?? 'undated');
    files.push({
      name: `photos/${day}-${p.id}.jpg`,
      data: new Uint8Array(await full.arrayBuffer()),
      modified: p.takenAt ? new Date(p.takenAt) : undefined,
    });
    listed.push(
      p.visitId
        ? { ...entry(p, null, visit?.visitedOn ?? null), place: visit?.landmarkId ?? null }
        : entry(p, h?.title.trim() || h?.routeId || 'Untitled hike', h?.date ?? null),
    );
  }
  if (picture) {
    const copy = await picture().catch(() => null);
    if (copy) files.push({ name: 'profile-picture.jpg', data: new Uint8Array(await copy.arrayBuffer()) });
    else leftOut++;
  }
  const json = new TextEncoder().encode(JSON.stringify(listed, null, 2));
  return { zip: zipStored([{ name: 'photos.json', data: json }, ...files]), count: files.length, leftOut };
}

function entry(p: Photo, hike: string | null, date: string | null): Record<string, unknown> {
  return { id: p.id, hike, date, description: p.description, takenAt: p.takenAt, pin: p.pin };
}
