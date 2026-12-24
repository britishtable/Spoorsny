import { getMeta, setMeta } from '$lib/journal/db';

/** A row of data/landmark-index.json: every landmark that can be ticked. */
export interface IndexRow { id: string; region: string; name: string; kind: string; lon: number; lat: number }

const KEY = 'landmarkIndex';

const isRows = (x: unknown): x is IndexRow[] =>
  Array.isArray(x) && x.every((r) => r && typeof r.id === 'string' && typeof r.region === 'string' && typeof r.name === 'string');

/**
 * The list of places that can be ticked, as the site publishes it. Each time it is read it is kept
 * on the device, so the page that counts them opens with no signal afterwards; null when it has
 * never been read and can't be now.
 */
export async function loadLandmarkIndex(fetchFn: typeof fetch, base: string): Promise<IndexRow[] | null> {
  try {
    const res = await fetchFn(`${base}/data/landmark-index.json`);
    if (res.ok) {
      const rows: unknown = await res.json();
      if (isRows(rows)) {
        void setMeta(KEY, rows).catch(() => {});
        return rows;
      }
    }
  } catch {
    /* no signal: the kept copy, if there is one */
  }
  try {
    const kept = await getMeta<IndexRow[]>(KEY);
    return isRows(kept) ? kept : null;
  } catch {
    return null;
  }
}
