import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

vi.mock('$lib/photos/prepare', async (real) => ({
	...(await real<typeof import('$lib/photos/prepare')>()),
	prepareSquare: vi.fn(async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }))
}));

import { avatarUrl, configureSession, loadAccountSettings, restoreSession, signOut, type StoredSession } from './session';
import { removePicture, setPicture } from './avatar';
import { prepareSquare } from '$lib/photos/prepare';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
const photo = { blob: new Blob(['x'], { type: 'image/jpeg' }), width: 900, height: 600 };
const square = { x: 300, y: 20, side: 500 };

let calls: { what: string; body: unknown }[];
let refuse: string | null;
let offline: boolean;
let putStatus: number;
let picture: string | null;

beforeEach(() => {
	calls = [];
	refuse = null;
	offline = false;
	putStatus = 200;
	picture = 'https://media.test/old';
	let saved: StoredSession | null = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		if (offline) throw new TypeError('offline');
		const what = `${req.method} ${new URL(req.url).pathname}`;
		const body = req.method === 'POST' || req.method === 'PUT' ? await req.json().catch(() => null) : null;
		if (what !== 'GET /api/v1/me') calls.push({ what, body });
		if (what === 'POST /api/v1/me/avatar/upload') return json({ url: 'https://store.test/put', headers: { 'Content-Type': 'image/jpeg' }, expiresAt: '2030-01-01T00:00:00Z' });
		if (what === 'PUT /api/v1/me/avatar') {
			if (refuse) return json({ detail: refuse }, 400);
			picture = 'https://media.test/new';
		}
		if (what === 'DELETE /api/v1/me/avatar') picture = null;
		return json({ ...user, avatarUrl: picture });
	}) as typeof fetch;
	vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
		calls.push({ what: `${init.method} ${url}`, body: init.body });
		return new Response(null, { status: putStatus });
	}));
	configureSession({ storage: { load: () => saved, save: (s) => { saved = s; }, clear: () => { saved = null; } }, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
});
afterEach(() => { vi.unstubAllGlobals(); configureSession({ baseUrl: null }); });

describe('your picture', () => {
	it('is learned with the account settings, and gone once signed out', async () => {
		expect(get(avatarUrl)).toBeNull();
		await loadAccountSettings();
		expect(get(avatarUrl)).toBe('https://media.test/old');
		await signOut();
		expect(get(avatarUrl)).toBeNull();
	});

	it('is copied, given a link, uploaded and put in place, in that order', async () => {
		await setPicture(photo, square);
		expect(prepareSquare).toHaveBeenLastCalledWith(photo.blob, undefined, undefined, square);
		expect(calls.map((c) => c.what)).toEqual(['POST /api/v1/me/avatar/upload', 'PUT https://store.test/put', 'PUT /api/v1/me/avatar']);
		const asked = calls[0].body as { id: string; bytes: number };
		expect(asked.bytes).toBe(3);
		expect((calls[1].body as Blob).size).toBe(3);
		expect(calls[2].body).toEqual({ id: asked.id });
		expect(get(avatarUrl)).toBe('https://media.test/new');
	});

	it('refused, the old one stays and the server says why', async () => {
		await loadAccountSettings();
		refuse = "That file isn't a photo.";
		await expect(setPicture(photo, square)).rejects.toThrow("That file isn't a photo.");
		expect(get(avatarUrl)).toBe('https://media.test/old');
	});

	it('an upload the store turns down is never put in place', async () => {
		putStatus = 403;
		await expect(setPicture(photo, square)).rejects.toThrow('Something went wrong. Try again.');
		expect(calls.map((c) => c.what)).not.toContain('PUT /api/v1/me/avatar');
	});

	it('with no signal, says so', async () => {
		offline = true;
		await expect(setPicture(photo, square)).rejects.toThrow('Your picture needs signal.');
		await expect(removePicture()).rejects.toThrow('Your picture needs signal.');
	});

	it('can be removed', async () => {
		await loadAccountSettings();
		await removePicture();
		expect(get(avatarUrl)).toBeNull();
	});
});
