import { getMeta, setMeta } from '$lib/journal/db';

/**
 * The last answer the server gave for something read, kept on the phone so it can still be shown
 * with no signal: a fire or closure report read at home must still be there at the trailhead.
 * Kept in the journal's `meta` store, so no schema change. A broken IndexedDB just means no cache.
 */
export interface Cached<T> { fetchedAt: string; value: T }

export async function keepRead<T>(key: string, value: T, now = new Date()): Promise<void> {
	try {
		await setMeta(`read:${key}`, { fetchedAt: now.toISOString(), value } satisfies Cached<T>);
	} catch { /* no cache, nothing lost */ }
}

export async function lastRead<T>(key: string): Promise<Cached<T> | null> {
	try {
		const c = await getMeta<Cached<T>>(`read:${key}`);
		return c && typeof c.fetchedAt === 'string' ? c : null;
	} catch {
		return null;
	}
}
