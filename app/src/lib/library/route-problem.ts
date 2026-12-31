import type { OwnRoute } from '$lib/data/types';

/** Why the account has not taken a route to follow, for a hiker; null when nothing is wrong. What the account itself says is of files and fields. */
export function routeProblem(r: Pick<OwnRoute, 'syncError' | 'held'>): string | null {
	const { syncError, held } = r;
	if (syncError !== undefined) {
		if (/at most \d+ MB\.$/.test(syncError)) return 'This file is too big to keep on your account.';
		if (/MB an account can keep/.test(syncError)) return 'Your account is full. Delete some to add more.';
		return 'The account would not take it.';
	}
	if (held === 'unverified') return 'Verify your email address to keep routes on your account.';
	return held === 'too-many' ? 'Too many uploads for now. It will be tried again later.' : null;
}
