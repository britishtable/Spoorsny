/**
 * Recordings on their way in: the track is written before the hike walked on it, and between the two
 * it looks like a recording without a hike. Adoption (library/adopt.ts) leaves these alone.
 */
const saving = new Set<string>();

/** Marks a track as being saved, before it is written. Call what this returns when all is saved, or has failed. */
export function markBeingSaved(id: string): () => void {
  saving.add(id);
  return () => { saving.delete(id); };
}

export const beingSaved = (id: string): boolean => saving.has(id);
