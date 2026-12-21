import type { Readable } from 'svelte/store';
import type { SessionUser } from '$lib/account/session';
import type { Person } from './friends';

export interface FollowDeps {
	session: Readable<SessionUser | null>;
	/** Redeems the invite held through sign-up, if there is a fresh one. */
	redeemHeld: () => Promise<Person | null>;
	/** Brings the friends up to date (the caller may limit how often). */
	refresh: () => Promise<void>;
	/** Called when a held invite was redeemed, which has already refreshed the friends. */
	redeemed?: () => void;
	goToFriends: () => void | Promise<void>;
}

/**
 * Whenever a different person signs in (or the app starts with one): completes an invite they held
 * through sign-up and shows their friends; otherwise just refreshes. A token refresh for the same
 * person, and sign-out, do nothing. Returns the way to stop.
 */
export function followSessionForFriends(deps: FollowDeps): () => void {
	let current: string | null = null;
	return deps.session.subscribe((u) => {
		const id = u?.id ?? null;
		if (id === current) return;
		current = id;
		if (!id) return;
		void deps.redeemHeld().then(async (person) => {
			if (id !== current) return; // signed out, or another person, meanwhile
			if (person) {
				deps.redeemed?.();
				await deps.goToFriends();
			} else {
				await deps.refresh();
			}
		});
	});
}
