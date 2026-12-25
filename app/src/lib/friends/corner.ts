import { derived, type Readable } from 'svelte/store';
import { session } from '$lib/account/session';
import { incomingCount } from './friends';
import { acceptedCount, newsCount } from './news';

/** Everything new among friends: requests to answer, requests accepted, and hikes with news. 0 when signed out. */
export const friendsNew: Readable<number> = derived(
	[session, incomingCount, acceptedCount, newsCount],
	([user, incoming, accepted, news]) => (user ? incoming + accepted + news : 0)
);

/** The number on the friends button: nothing at 0, and 9+ past nine. */
export function badgeText(n: number): string {
	if (n <= 0) return '';
	return n > 9 ? '9+' : String(n);
}

/** What a screen reader calls the friends button: the true number, not the badge's 9+. */
export function cornerName(n: number): string {
	return n > 0 ? `Friends, ${n} new` : 'Friends';
}
