import { get } from 'svelte/store';
import { session } from '$lib/account/session';

/** No signal: the run ends and waits for the next trigger. */
export class Offline extends Error {}
/** Signed out or switched user mid-run: the run ends without a further request or write. */
export class Stop extends Error {}
/** The account no longer answers this version of the app (410): the run ends, and the hiker is told to update. */
export class Outdated extends Stop {}
export const OUTDATED = 'This version can no longer sync. Update the app.';

/** One request to the account or to storage; a rejected fetch means no signal. */
export async function request<T>(fn: () => Promise<T>): Promise<T> {
	let res: T;
	try {
		res = await fn();
	} catch {
		throw new Offline();
	}
	// Storage answers with a bare Response, which has none of its own.
	if ((res as { response?: Response } | undefined)?.response?.status === 410) throw new Outdated();
	return res;
}

/** A sign-out or user switch ends the run: no further requests or pulled writes for the old user. */
export function stillSignedInAs(me: string): void {
	if (get(session)?.id !== me) throw new Stop();
}

/** The server's reason, as a sentence, or `fallback`. */
export function problemDetail(error: unknown, fallback: string): string {
	const d = (error as { detail?: unknown } | undefined)?.detail;
	return typeof d === 'string' && d ? d : fallback;
}
