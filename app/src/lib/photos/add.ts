import { get } from 'svelte/store';
import type { SavedTrack } from '$lib/tracks/store';
import { pinFor, type Marks } from './pin';
import { PhotoError, preparePhoto } from './prepare';
import { addPhoto, photoCount, photoLimit, PhotoLimitError, type PhotoParent } from './store';

export interface AddProgress {
  done: number;
  total: number;
}
export interface AddResult {
  added: number;
  failed: { name: string; reason: string }[];
}

/**
 * One file at a time (a cheap phone can't hold twenty decoded photos at once): prepare, pin
 * against the hike's track (if it has points), store. Stops preparing at the limit. A photo on a
 * place ticked by hand (a visit) has no pin worked out: it belongs to the place. Nor has one taken
 * outside an end of the hike that the hiker moved (`marks`).
 */
export async function addPhotos(
  parent: PhotoParent,
  files: File[],
  track: SavedTrack | null,
  onprogress?: (p: AddProgress) => void,
  prepare: typeof preparePhoto = preparePhoto,
  /** Where the hiker set the hike to start and end, of which `track` is the part between. */
  marks: Marks | null = null,
): Promise<AddResult> {
  const result: AddResult = { added: 0, failed: [] };
  const onVisit = 'visitId' in parent;
  const segments = onVisit ? [] : (track?.segments.filter((s) => s.length > 0) ?? []);
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      const limit = get(photoLimit);
      if (photoCount(parent) >= limit) throw new PhotoLimitError(limit, onVisit);
      const prepared = await prepare(f);
      const taken = prepared.takenAt === null ? null : Date.parse(prepared.takenAt);
      const pin = segments.length ? pinFor(segments, taken, prepared.place, marks) : null;
      await addPhoto(parent, prepared, pin);
      result.added++;
    } catch (e) {
      const reason = e instanceof PhotoError || e instanceof PhotoLimitError ? e.message : "Couldn't add this photo. Try again.";
      result.failed.push({ name: f.name, reason });
    }
    onprogress?.({ done: i + 1, total: files.length });
  }
  return result;
}
