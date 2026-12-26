/**
 * The reader's own hikes as the people they share them with are shown them: which can be opened that way, and where.
 */
import { byHand, SHARE_WITH, visibilityOf } from '$lib/journal/store';
import { saDate } from '$lib/journal/sa-date';
import type { Hike, Visibility } from '$lib/data/types';
import { sharedDay } from './hikes';

/** A hike as it is shared, for its owner and for the people it is shared with. */
export const sharedHikeHref = (base: string, id: string): string => `${base}/friends/hike?id=${encodeURIComponent(id)}`;

/**
 * How a hike stands: under way; 'private', its owner's alone; 'unconfirmed', the same, but logged by hand before
 * such hikes were shown to anyone, and still to be asked about; 'later', shared, logged by hand for a day still to come;
 * or 'shared'.
 */
export type Standing = 'going' | 'private' | 'unconfirmed' | 'later' | 'shared';
export function standingOf(h: Hike): Standing {
	if (h.startedAt !== null && h.finishedAt === null) return 'going';
	if (h.visibility === 'PRIVATE') return 'private';
	if (visibilityOf(h) === 'PRIVATE') return 'unconfirmed';
	return isToCome(h) ? 'later' : 'shared';
}

/** Logged by hand for a day that has not come yet where it is walked: nobody else is shown it until then. */
export const isToCome = (h: Pick<Hike, 'startedAt' | 'finishedAt' | 'date'>): boolean =>
	byHand(h) && h.date !== null && h.date > saDate(Date.now());

/** Who will see a hike shared so, in a sentence, for where it is chosen. */
export function whoSees(v: Visibility, h: { byHand?: boolean; from?: string | null; signedOut?: boolean } = {}): string {
	if (v === 'PRIVATE') return 'Only you can see this hike.';
	const words = v === 'PUBLIC'
		? `anyone signed in can see this hike${h.byHand ? ', marked as logged by hand' : ''}. Only your friends can say something on it, and see what was said.`
		: `your friends can see this hike${h.byHand ? ', marked as logged by hand,' : ''} and say something on it.`;
	const when = h.signedOut ? "Once you're signed in, " : h.from ? `From ${sharedDay(h.from)}, ` : '';
	return when ? when + words : words[0].toUpperCase() + words.slice(1);
}

/** Said in place of a hike the reader has just deleted. */
export const deletedWords = (signedIn: boolean): string =>
	signedIn ? 'It leaves your account, and anyone you shared it with, as soon as you have signal.' : 'It is gone from this device.';

/** The reader's own hike in the journal: theirs, or one not yet given to the account they are signed in to. */
export const isOwn = (h: Hike, me: string | null): boolean => me !== null && (h.owner === null || h.owner === me);

export const sharedWith = (h: Hike): string =>
	`Shared with ${SHARE_WITH[visibilityOf(h)]}${isToCome(h) ? ` from ${sharedDay(h.date!)}` : ''}`;
