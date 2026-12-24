/**
 * Where your own profile's last answer is kept on this device. No imports of friends code, so the session
 * can forget it without importing what follows the session.
 */
import { read, remove, write } from './invite-store';

const KEY = (userId: string) => `spoorsny.profile:${userId}`;

export const keptProfile = (userId: string): string | null => read(KEY(userId));
export const keepProfile = (userId: string, json: string): void => write(KEY(userId), json);
/** It goes with the sign-in, and with the account. */
export const forgetKeptProfile = (userId: string): void => remove(KEY(userId));
