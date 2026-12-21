import { get } from 'svelte/store';
import { session } from '$lib/account/session';

/** No signal: the run ends and waits for the next trigger. */
export class Offline extends Error {}
/** Signed out or switched user mid-run: the run ends without a further request or write. */
export class Stop extends Error {}

/** One request; a rejected fetch means no signal. */
export async function request<T>(fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch {
		throw new Offline();
	}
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
