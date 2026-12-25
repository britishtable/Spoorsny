/**
 * The reader's own hikes as the people they share them with are shown them: which can be opened that way, and where.
 */
import { SHARE_WITH } from '$lib/journal/store';
import type { Hike } from '$lib/data/types';

/** A hike as it is shared, for its owner and for the people it is shared with. */
export const sharedHikeHref = (base: string, id: string): string => `${base}/friends/hike?id=${encodeURIComponent(id)}`;

/**
 * How a hike stands: under way; 'private', its owner's alone; 'unshown', shared, but with no start and finish time,
 * and only hikes with both are shown to anyone; or 'shared'.
 */
export type Standing = 'going' | 'private' | 'unshown' | 'shared';
export function standingOf(h: Hike): Standing {
	if (h.startedAt !== null && h.finishedAt === null) return 'going';
	if (h.visibility === 'PRIVATE') return 'private';
	return h.finishedAt === null ? 'unshown' : 'shared';
}

export const UNSHOWN = "Friends don't see this hike: only a hike with a start and a finish time is shown to them.";

/** The reader's own hike in the journal: theirs, or one not yet given to the account they are signed in to. */
export const isOwn = (h: Hike, me: string | null): boolean => me !== null && (h.owner === null || h.owner === me);

export const sharedWith = (h: Pick<Hike, 'visibility'>): string => `Shared with ${SHARE_WITH[h.visibility]}`;
