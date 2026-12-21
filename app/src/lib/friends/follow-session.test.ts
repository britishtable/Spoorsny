import { writable } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '$lib/account/session';
import type { Person } from './friends';
import { followSessionForFriends } from './follow-session';

const user = (id: string): SessionUser => ({ id, displayName: id, initials: id[0], role: 'USER' });
const sam: Person = { id: 'p1', displayName: 'Sam', initials: 'S', mutualFriends: 0, relation: 'FRIEND' };

function setup(start: SessionUser | null, held: Person | null = null) {
	const session = writable<SessionUser | null>(start);
	const redeemHeld = vi.fn(async () => held);
	const refresh = vi.fn(async () => {});
	const redeemed = vi.fn();
	const goToFriends = vi.fn();
	const stop = followSessionForFriends({ session, redeemHeld, refresh, redeemed, goToFriends });
	return { session, redeemHeld, refresh, redeemed, goToFriends, stop };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('following the session for friends', () => {
	it('signInRedeemsTheHeldInviteThenGoesToFriends', async () => {
		const s = setup(null, sam);
		s.session.set(user('u1'));
		await settle();
		expect(s.redeemHeld).toHaveBeenCalledTimes(1);
		expect(s.redeemed).toHaveBeenCalledTimes(1);
		expect(s.goToFriends).toHaveBeenCalledTimes(1);
		expect(s.refresh).not.toHaveBeenCalled();
	});

	it('signInWithNoHeldInviteRefreshesAndStaysPut', async () => {
		const s = setup(null);
		s.session.set(user('u1'));
		await settle();
		expect(s.refresh).toHaveBeenCalledTimes(1);
		expect(s.goToFriends).not.toHaveBeenCalled();
	});

	it('initialRestoreDoesNotRedeemTwiceOrDoubleRefresh', async () => {
		const s = setup(user('u1'));
		await settle();
		s.session.set(user('u1'));
		await settle();
		expect(s.redeemHeld).toHaveBeenCalledTimes(1);
		expect(s.refresh).toHaveBeenCalledTimes(1);
	});

	it('tokenRefreshForTheSameUserDoesNothing', async () => {
		const s = setup(user('u1'));
		await settle();
		s.session.set({ ...user('u1') });
		await settle();
		expect(s.redeemHeld).toHaveBeenCalledTimes(1);
		expect(s.refresh).toHaveBeenCalledTimes(1);
	});

	it('switchingToAnotherUserRunsAgain', async () => {
		const s = setup(user('u1'));
		await settle();
		s.session.set(user('u2'));
		await settle();
		expect(s.redeemHeld).toHaveBeenCalledTimes(2);
		expect(s.refresh).toHaveBeenCalledTimes(2);
	});

	it('signOutDoesNothing', async () => {
		const s = setup(user('u1'));
		await settle();
		s.session.set(null);
		await settle();
		expect(s.redeemHeld).toHaveBeenCalledTimes(1);
		expect(s.refresh).toHaveBeenCalledTimes(1);
		expect(s.goToFriends).not.toHaveBeenCalled();
	});

	it('aStaleRedeemForAUserWhoSignedOutDoesNotNavigate', async () => {
		const session = writable<SessionUser | null>(null);
		let finish!: (p: Person | null) => void;
		const redeemHeld = vi.fn(() => new Promise<Person | null>((r) => { finish = r; }));
		const goToFriends = vi.fn();
		const refresh = vi.fn(async () => {});
		followSessionForFriends({ session, redeemHeld, refresh, goToFriends });
		session.set(user('u1'));
		session.set(null);
		finish(sam);
		await settle();
		expect(goToFriends).not.toHaveBeenCalled();
		expect(refresh).not.toHaveBeenCalled();
	});
});
