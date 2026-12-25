/**
 * Your profile picture. A small square copy is made on the device, without the original's location and
 * camera details, and only that copy is uploaded.
 */
import { get } from 'svelte/store';
import { prepareSquare, type PhotoCopy, type Square } from '$lib/photos/prepare';
import { api, learnPicture, session, SessionError } from './session';

export const PICTURE_NEEDS_SIGNAL = 'Your picture needs signal.';
const FALLBACK = 'Something went wrong. Try again.';

type Client = NonNullable<ReturnType<typeof api>>;

async function call<T>(ask: () => Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T | undefined> {
	let res;
	try {
		res = await ask();
	} catch {
		throw new SessionError(PICTURE_NEEDS_SIGNAL);
	}
	if (!res.response.ok) {
		const detail = (res.error as { detail?: unknown } | undefined)?.detail;
		throw new SessionError(typeof detail === 'string' && detail ? detail : FALLBACK);
	}
	return res.data;
}

function signedIn(): { c: Client; id: string } {
	const c = api();
	const id = get(session)?.id;
	if (!c || !id) throw new SessionError("You're not signed in.");
	return { c, id };
}

/**
 * Makes the small copy of the square chosen, uploads it and puts it in place of the one before. The message of what
 * it throws is ready to show.
 */
export async function setPicture(photo: PhotoCopy, square: Square): Promise<void> {
	const { c, id } = signedIn();
	const copy = await prepareSquare(photo.blob, undefined, undefined, square);
	const picture = crypto.randomUUID();
	const signed = await call(() => c.POST('/api/v1/me/avatar/upload', { body: { id: picture, bytes: copy.size } }));
	if (!signed?.url) throw new SessionError(FALLBACK);
	let put: Response;
	try {
		put = await fetch(signed.url, { method: 'PUT', headers: signed.headers ?? {}, body: copy });
	} catch {
		throw new SessionError(PICTURE_NEEDS_SIGNAL);
	}
	if (!put.ok) throw new SessionError(FALLBACK);
	learnPicture(id, await call(() => c.PUT('/api/v1/me/avatar', { body: { id: picture } })));
}

export async function removePicture(): Promise<void> {
	const { c, id } = signedIn();
	learnPicture(id, await call(() => c.DELETE('/api/v1/me/avatar')));
}
