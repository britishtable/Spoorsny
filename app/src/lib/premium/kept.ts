/**
 * Where an account's last Premium answer is kept on this device. No imports of account code, so the session
 * can forget it without importing what follows the session.
 */
export const premiumKey = (userId: string): string => `spoorsny.premium:${userId}`;

/** It outlasts signing out, for a phone with no signal, but not the account. */
export function forgetKeptPremium(userId: string): void {
	try { localStorage.removeItem(premiumKey(userId)); } catch { /* nothing kept to remove */ }
}
