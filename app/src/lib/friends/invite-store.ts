/**
 * Where invite links are kept on this device. No imports, so the session can forget an account's link
 * without importing the friends code (which itself follows the session).
 */

export const HELD_KEY = 'spoorsny.invite';
export const KEPT_KEY = (userId: string) => `spoorsny.myInvite:${userId}`;

// localStorage when it works; when it does not (private mode), a copy in memory.
const memory = new Map<string, string>();
export function read(key: string): string | null {
	try { return localStorage.getItem(key); } catch { return memory.get(key) ?? null; }
}
export function write(key: string, value: string): void {
	try { localStorage.setItem(key, value); } catch { memory.set(key, value); }
}
export function remove(key: string): void {
	memory.delete(key);
	try { localStorage.removeItem(key); } catch { /* nothing kept to remove */ }
}

/** Forgets the invite link kept for an account: it must not outlive the account. */
export function forgetKeptInvite(userId: string): void {
	remove(KEPT_KEY(userId));
}
