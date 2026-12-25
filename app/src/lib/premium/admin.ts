import type { components } from '$lib/api/schema';
import { ask } from '$lib/friends/friends';

export type AdminAccount = components['schemas']['AdminAccount'];
export type AdminSubscription = components['schemas']['AdminSubscription'];
export type Grant = components['schemas']['Grant'];
export type TesterCode = components['schemas']['TesterCode'];
/** What an admin may give by hand. Tester Premium comes only from a tester code. */
export type GivenReason = 'SUPPORT' | 'OWNER';

/** The account with exactly that email, which goes in the body so that no log of addresses holds it. A FriendsError with status 404 when there is none; a non-admin is refused. */
export async function findAccount(email: string): Promise<AdminAccount> {
	return (await ask((c) => c.POST('/api/v1/admin/premium/accounts/look-up', { body: { email } }))) as AdminAccount;
}

/** Gives the account Premium until `endsAt` (an ISO time), or with no end when it is null. */
export async function grantPremium(userId: string, reason: GivenReason, endsAt: string | null, note: string): Promise<Grant> {
	return (await ask((c) => c.POST('/api/v1/admin/premium/grants', { body: { userId, reason, endsAt, note } }))) as Grant;
}

/** Ends a grant now. */
export async function revokeGrant(id: string): Promise<void> {
	await ask((c) => c.DELETE('/api/v1/admin/premium/grants/{id}', { params: { path: { id } } }));
}

/** Every tester code, newest first. */
export async function testerCodes(): Promise<TesterCode[]> {
	return (await ask((c) => c.GET('/api/v1/admin/premium/tester-codes'))) as TesterCode[];
}

/** Makes a code for up to `maxUses` accounts, usable until `expiresAt`, giving Premium until `grantEndsAt` (ISO times). */
export async function makeTesterCode(label: string, maxUses: number, expiresAt: string, grantEndsAt: string): Promise<TesterCode> {
	return (await ask((c) => c.POST('/api/v1/admin/premium/tester-codes', { body: { label, maxUses, expiresAt, grantEndsAt } }))) as TesterCode;
}

/** Stops new uses of a code now. People who already used it keep what they have. */
export async function closeTesterCode(code: string): Promise<void> {
	await ask((c) => c.DELETE('/api/v1/admin/premium/tester-codes/{code}', { params: { path: { code } } }));
}
