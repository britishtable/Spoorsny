import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import {
	session, configureSession, restoreSession, defaultHikeVisibility, searchable, photoBytes, friendsIntroSeen, setSearchable, markFriendsIntroSeen, setDefaultHikeVisibility, loadAccountSettings, keepSessionIn, deleteAccount, requestPasswordReset, resetPassword, signIn, register, signOut, getAccessToken, api,
	SessionError, type StoredSession, type TokenStorage
} from './session';
import { viewer, hikes, replaceAll, logHike } from '$lib/journal/store';
import { getMeta, setMeta } from '$lib/journal/db';

const BASE = 'http://srv';
const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
const later = (ms: number) => new Date(Date.now() + ms).toISOString();

function memoryStorage(initial: StoredSession | null = null): TokenStorage & { value: StoredSession | null } {
	const s = {
		value: initial,
		load: () => s.value,
		save: (v: StoredSession) => { s.value = v; },
		clear: () => { s.value = null; }
	};
	return s;
}

function stored(over: Partial<StoredSession> = {}): StoredSession {
	return { accessToken: 'a1', accessExpiresAt: later(600_000), refreshToken: 'r1', user, ...over };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const pair = (n: number) => ({ accessToken: `a${n}`, accessExpiresAt: later(600_000), refreshToken: `r${n}` });

type Handler = (req: Request) => Response | Promise<Response>;
function fakeFetch(handler: Handler) {
	const calls: Request[] = [];
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		calls.push(req);
		return handler(req);
	}) as typeof fetch;
	return { f, calls, paths: () => calls.map((c) => new URL(c.url).pathname) };
}

beforeEach(async () => {
	await replaceAll({ hikes: [], routeNotes: [] });
	configureSession({ storage: memoryStorage(), baseUrl: BASE });
});

describe('sign in', () => {
	it('stores tokens and user, sets viewer', async () => {
		const st = memoryStorage();
		const { f, calls } = fakeFetch((r) => {
			const p = new URL(r.url).pathname;
			if (p === '/api/v1/auth/login') return json(pair(1));
			return json({ ...user, role: 'USER' });
		});
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		await signIn('t@example.com', 'secret-password');
		expect(get(session)).toEqual(user);
		expect(get(viewer)).toBe('u1');
		expect(st.value).toMatchObject({ accessToken: 'a1', refreshToken: 'r1', user });
		expect(calls[1].headers.get('Authorization')).toBe('Bearer a1');
		expect(calls[0].headers.get('Authorization')).toBeNull();
	});

	it('register posts the display name', async () => {
		const { f, calls } = fakeFetch((r) =>
			new URL(r.url).pathname === '/api/v1/auth/register' ? json(pair(1), 201) : json({ ...user, role: 'USER' }));
		configureSession({ storage: memoryStorage(), fetch: f, baseUrl: BASE });
		await register('t@example.com', 'long-enough-pw', 'Thandi');
		expect(await calls[0].clone().json()).toEqual({ email: 't@example.com', password: 'long-enough-pw', displayName: 'Thandi' });
		expect(get(session)).toEqual(user);
	});

	it('401 throws SessionError with the server detail', async () => {
		const { f } = fakeFetch(() => json({ detail: 'Email or password is wrong.' }, 401));
		configureSession({ storage: memoryStorage(), fetch: f, baseUrl: BASE });
		const err = await signIn('a@b.c', 'x').catch((e) => e);
		expect(err).toBeInstanceOf(SessionError);
		expect(err.message).toBe('Email or password is wrong.');
		expect(get(session)).toBeNull();
	});

	it('network failure throws the signal message', async () => {
		configureSession({ storage: memoryStorage(), fetch: (async () => { throw new TypeError('fail'); }) as typeof fetch, baseUrl: BASE });
		const err = await signIn('a@b.c', 'x').catch((e) => e);
		expect(err).toBeInstanceOf(SessionError);
		expect(err.message).toBe("Can't reach Spoorsny right now. Check your signal and try again.");
	});
});

describe('refresh', () => {
	it('access token near expiry refreshes before the request', async () => {
		const st = memoryStorage(stored({ accessExpiresAt: later(10_000) }));
		const { f, paths } = fakeFetch(() => json(pair(2)));
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		expect(await getAccessToken()).toBe('a2');
		expect(paths()).toEqual(['/api/v1/auth/refresh']);
		expect(st.value?.refreshToken).toBe('r2');
	});

	it('a fresh token is returned without a request', async () => {
		const { f, calls } = fakeFetch(() => json(pair(2)));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		expect(await getAccessToken()).toBe('a1');
		expect(calls).toHaveLength(0);
	});

	it('two concurrent getAccessToken calls make one refresh request', async () => {
		const { f, calls } = fakeFetch(() => json(pair(2)));
		configureSession({ storage: memoryStorage(stored({ accessExpiresAt: later(1000) })), fetch: f, baseUrl: BASE });
		restoreSession();
		const [a, b] = await Promise.all([getAccessToken(), getAccessToken()]);
		expect([a, b]).toEqual(['a2', 'a2']);
		expect(calls).toHaveLength(1);
	});

	it('refresh 401 with rotated storage adopts the stored session', async () => {
		const st = memoryStorage(stored({ accessExpiresAt: later(1000) }));
		const { f } = fakeFetch(() => {
			st.value = stored({ accessToken: 'a9', refreshToken: 'r9' }); // another tab rotated meanwhile
			return new Response(null, { status: 401 });
		});
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		expect(await getAccessToken()).toBe('a9');
		expect(get(session)).toEqual(user);
	});

	it('refresh 401 with unchanged storage signs out but leaves hikes in the store', async () => {
		await logHike({ routeId: 'r1', date: '2026-07-01', notes: '' });
		const before = get(hikes).size;
		expect(before).toBe(1);
		const st = memoryStorage(stored({ accessExpiresAt: later(1000) }));
		const { f } = fakeFetch(() => new Response(null, { status: 401 }));
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		expect(await getAccessToken()).toBeNull();
		expect(get(session)).toBeNull();
		expect(get(viewer)).toBeNull();
		expect(st.value).toBeNull();
		expect(get(hikes).size).toBe(before);
	});

	it('a network error during refresh keeps the session', async () => {
		const st = memoryStorage(stored({ accessExpiresAt: later(1000) }));
		configureSession({ storage: st, fetch: (async () => { throw new TypeError('offline'); }) as typeof fetch, baseUrl: BASE });
		restoreSession();
		expect(await getAccessToken()).toBe('a1');
		expect(get(session)).toEqual(user);
	});
});

describe('api()', () => {
	const invalid = () => new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } });

	it('data 401 invalid_token refreshes and retries once', async () => {
		const { f, calls, paths } = fakeFetch((r) => {
			const p = new URL(r.url).pathname;
			if (p === '/api/v1/auth/refresh') return json(pair(2));
			return r.headers.get('Authorization') === 'Bearer a2' ? json({ ...user, role: 'USER' }) : invalid();
		});
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		const res = await api()!.GET('/api/v1/me');
		expect(res.data?.id).toBe('u1');
		expect(paths()).toEqual(['/api/v1/me', '/api/v1/auth/refresh', '/api/v1/me']);
		expect(calls[2].headers.get('Authorization')).toBe('Bearer a2');
	});

	it('second 401 signs out', async () => {
		const { f, paths } = fakeFetch((r) =>
			new URL(r.url).pathname === '/api/v1/auth/refresh' ? json(pair(2)) : invalid());
		const st = memoryStorage(stored());
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		const res = await api()!.GET('/api/v1/me');
		expect(res.response.status).toBe(401);
		expect(paths().filter((p) => p === '/api/v1/me')).toHaveLength(2);
		expect(get(session)).toBeNull();
		expect(st.value).toBeNull();
	});

	it('refresh network error keeps the session and does not retry', async () => {
		const { f, paths } = fakeFetch((r) => {
			if (new URL(r.url).pathname === '/api/v1/auth/refresh') throw new TypeError('timeout');
			return invalid();
		});
		const st = memoryStorage(stored());
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		const res = await api()!.GET('/api/v1/me');
		expect(res.response.status).toBe(401);
		expect(paths().filter((p) => p === '/api/v1/me')).toHaveLength(1);
		expect(get(session)).toEqual(user);
		expect(st.value).not.toBeNull();
	});

	it('refresh 500 keeps the session and does not retry', async () => {
		const { f, paths } = fakeFetch((r) =>
			new URL(r.url).pathname === '/api/v1/auth/refresh' ? new Response(null, { status: 500 }) : invalid());
		const st = memoryStorage(stored());
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		const res = await api()!.GET('/api/v1/me');
		expect(res.response.status).toBe(401);
		expect(paths().filter((p) => p === '/api/v1/me')).toHaveLength(1);
		expect(get(session)).toEqual(user);
	});

	it('retrying a request with a JSON body resends the identical body with the new token', async () => {
		const { f, calls } = fakeFetch((r) => {
			if (new URL(r.url).pathname === '/api/v1/auth/refresh') return json(pair(2));
			return r.headers.get('Authorization') === 'Bearer a2' ? json({ ...user, role: 'USER' }) : invalid();
		});
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		const res = await api()!.PATCH('/api/v1/me', { body: { displayName: 'Thandi N' } });
		expect(res.data?.id).toBe('u1');
		const data = calls.filter((c) => new URL(c.url).pathname === '/api/v1/me');
		expect(data).toHaveLength(2);
		expect(data[1].method).toBe('PATCH');
		expect(data[1].headers.get('Authorization')).toBe('Bearer a2');
		expect(await data[0].text()).toBe('{"displayName":"Thandi N"}');
		expect(await data[1].text()).toBe('{"displayName":"Thandi N"}');
	});

	it('is null without a base URL', () => {
		configureSession({ storage: memoryStorage(), baseUrl: null });
		expect(api()).toBeNull();
	});
});

describe('sign out and storage', () => {
	it('signOut calls logout and clears even if logout fails', async () => {
		const st = memoryStorage(stored());
		const { f, paths } = fakeFetch(() => new Response(null, { status: 500 }));
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		await signOut();
		expect(paths()).toEqual(['/api/v1/auth/logout']);
		expect(get(session)).toBeNull();
		expect(st.value).toBeNull();
		const thrower = fakeFetch(() => { throw new TypeError('x'); });
		configureSession({ storage: memoryStorage(stored()), fetch: thrower.f, baseUrl: BASE });
		restoreSession();
		await expect(signOut()).resolves.toBeUndefined();
		expect(get(session)).toBeNull();
	});

	it('signOutForgetsTheKeptInvite: a shared browser keeps no invite link, and only this account\'s goes', async () => {
		const { f } = fakeFetch(() => new Response(null, { status: 204 }));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		const mine = `spoorsny.myInvite:${user.id}`;
		localStorage.setItem(mine, JSON.stringify({ token: 'T'.repeat(43), expiresAt: '2027-01-01T00:00:00Z' }));
		localStorage.setItem('spoorsny.myInvite:someone-else', '{}');
		await signOut();
		expect(localStorage.getItem(mine)).toBeNull();
		expect(localStorage.getItem('spoorsny.myInvite:someone-else')).toBe('{}');
		localStorage.removeItem('spoorsny.myInvite:someone-else');
	});

	it('signOutForgetsTheKeptInvite with no signal too', async () => {
		const { f } = fakeFetch(() => { throw new TypeError('offline'); });
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		const mine = `spoorsny.myInvite:${user.id}`;
		localStorage.setItem(mine, '{}');
		await signOut();
		expect(localStorage.getItem(mine)).toBeNull();
		expect(get(session)).toBeNull();
	});

	it('storage that throws acts as signed out', async () => {
		const bad: TokenStorage = {
			load() { throw new Error('denied'); },
			save() { throw new Error('denied'); },
			clear() { throw new Error('denied'); }
		};
		configureSession({ storage: bad, baseUrl: BASE });
		expect(() => restoreSession()).not.toThrow();
		expect(get(session)).toBeNull();
		await expect(signOut()).resolves.toBeUndefined();
	});
});

describe('where the sign-in is kept', () => {
	it('can be moved to another store, which restore then reads and sign-in then writes', async () => {
		const { f } = fakeFetch((req) => new URL(req.url).pathname.endsWith('/me') ? json(user) : json(pair(7)));
		configureSession({ storage: memoryStorage(), fetch: f, baseUrl: BASE });
		const phone = memoryStorage(stored());
		keepSessionIn(phone);
		expect(get(session)).toBeNull();
		restoreSession();
		expect(get(session)).toEqual(user);
		await signIn('t@example.com', 'pw');
		expect(phone.value?.refreshToken).toBe('r7');
	});
});

describe('deleting the account', () => {
	it('asks the server with the password and the choice, then signs this device out', async () => {
		const { f, calls } = fakeFetch(() => new Response(null, { status: 204 }));
		const st = memoryStorage(stored());
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		await deleteAccount('pw', true);
		expect(new URL(calls[0].url).pathname).toBe('/api/v1/me/deletion');
		expect(calls[0].headers.get('Authorization')).toBe('Bearer a1');
		expect(await calls[0].json()).toEqual({ password: 'pw', removeContributions: true });
		expect(get(session)).toBeNull();
		expect(st.value).toBeNull();
	});

	it('forgets the invite link this device kept for the account, and only that one', async () => {
		const { f } = fakeFetch(() => new Response(null, { status: 204 }));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		const mine = `spoorsny.myInvite:${user.id}`;
		localStorage.setItem(mine, JSON.stringify({ token: 'T'.repeat(43), expiresAt: '2027-01-01T00:00:00Z' }));
		localStorage.setItem('spoorsny.myInvite:someone-else', '{}');
		await deleteAccount('pw', false);
		expect(localStorage.getItem(mine)).toBeNull();
		expect(localStorage.getItem('spoorsny.myInvite:someone-else')).toBe('{}');
		localStorage.removeItem('spoorsny.myInvite:someone-else');
	});

	it('forgets the Premium answer this device kept for the account, and only that one', async () => {
		const { f } = fakeFetch(() => new Response(null, { status: 204 }));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		localStorage.setItem(`spoorsny.premium:${user.id}`, '{}');
		localStorage.setItem('spoorsny.premium:someone-else', '{}');
		await deleteAccount('pw', false);
		expect(localStorage.getItem(`spoorsny.premium:${user.id}`)).toBeNull();
		expect(localStorage.getItem('spoorsny.premium:someone-else')).toBe('{}');
		localStorage.removeItem('spoorsny.premium:someone-else');
	});

	it('keeps the invite link when the deletion fails', async () => {
		const { f } = fakeFetch(() => json({ detail: "That password isn't right." }, 403));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		const mine = `spoorsny.myInvite:${user.id}`;
		localStorage.setItem(mine, '{}');
		await expect(deleteAccount('nope', false)).rejects.toThrow();
		expect(localStorage.getItem(mine)).toBe('{}');
		localStorage.removeItem(mine);
	});

	it('stays signed in and says why when the password is wrong', async () => {
		const { f } = fakeFetch(() => json({ detail: "That password isn't right." }, 403));
		const st = memoryStorage(stored());
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		await expect(deleteAccount('nope', false)).rejects.toThrow("That password isn't right.");
		expect(get(session)).toEqual(user);
		expect(st.value).not.toBeNull();
	});

	it('stays signed in when the server cannot be reached', async () => {
		configureSession({ storage: memoryStorage(stored()), fetch: (async () => { throw new TypeError('fail'); }) as typeof fetch, baseUrl: BASE });
		restoreSession();
		await expect(deleteAccount('pw', false)).rejects.toThrow(/Can't reach Spoorsny/);
		expect(get(session)).toEqual(user);
	});
});

describe('a forgotten password', () => {
	it('asks the server to email a link', async () => {
		const { f, calls } = fakeFetch(() => new Response(null, { status: 204 }));
		configureSession({ storage: memoryStorage(), fetch: f, baseUrl: BASE });
		await requestPasswordReset('t@example.com');
		expect(new URL(calls[0].url).pathname).toBe('/api/v1/auth/password-reset');
		expect(await calls[0].json()).toEqual({ email: 't@example.com' });
		expect(calls[0].headers.get('Authorization')).toBeNull();
	});

	it('sets the new password from the link, and says why when the link is spent', async () => {
		let spent = false;
		const { f, calls } = fakeFetch(() => spent ? json({ detail: 'This link has expired or was already used. Ask for a new one.' }, 400)
			: new Response(null, { status: 204 }));
		configureSession({ storage: memoryStorage(), fetch: f, baseUrl: BASE });
		await resetPassword('tok', 'a-new-password');
		expect(new URL(calls[0].url).pathname).toBe('/api/v1/auth/password-reset/confirm');
		expect(await calls[0].json()).toEqual({ token: 'tok', password: 'a-new-password' });
		spent = true;
		await expect(resetPassword('tok', 'a-new-password')).rejects.toThrow(/expired or was already used/);
	});

	it('says so when the server cannot be reached', async () => {
		configureSession({ storage: memoryStorage(), fetch: (async () => { throw new TypeError('fail'); }) as typeof fetch, baseUrl: BASE });
		await expect(requestPasswordReset('t@example.com')).rejects.toThrow(/Can't reach Spoorsny/);
		await expect(resetPassword('tok', 'a-new-password')).rejects.toThrow(/Can't reach Spoorsny/);
	});
});

describe('who new hikes are shared with', () => {
	const me = (vis: string) => json({ ...user, role: 'USER', defaultHikeVisibility: vis });

	it('is FRIENDS signed out, and the account default once signed in, which logHike then uses', async () => {
		expect(get(defaultHikeVisibility)).toBe('FRIENDS');
		const { f } = fakeFetch((r) => new URL(r.url).pathname === '/api/v1/auth/login' ? json(pair(1)) : me('PUBLIC'));
		configureSession({ storage: memoryStorage(), fetch: f, baseUrl: BASE });
		await signIn('t@example.com', 'secret-password');
		expect(get(defaultHikeVisibility)).toBe('PUBLIC');
		expect((await logHike({ routeId: 'r1', date: null, notes: '' })).visibility).toBe('PUBLIC');
		await vi.waitFor(async () => expect(await getMeta('defaultHikeVisibility:u1')).toBe('PUBLIC'));
		await signOut();
		expect(get(defaultHikeVisibility)).toBe('FRIENDS');
	});

	it('restored offline, the last known value is used; loading /me updates it', async () => {
		await setMeta('defaultHikeVisibility:u1', 'PRIVATE');
		let online = false;
		const { f, paths } = fakeFetch(() => { if (!online) throw new TypeError('offline'); return me('PUBLIC'); });
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		await vi.waitFor(() => expect(get(defaultHikeVisibility)).toBe('PRIVATE'));
		await loadAccountSettings(); // no signal: nothing changes
		expect(get(defaultHikeVisibility)).toBe('PRIVATE');
		online = true;
		await loadAccountSettings();
		expect(paths().at(-1)).toBe('/api/v1/me');
		expect(get(defaultHikeVisibility)).toBe('PUBLIC');
		expect(await getMeta('defaultHikeVisibility:u1')).toBe('PUBLIC');
	});

	it('another account on the phone starts from its own value, not the last one', async () => {
		await setMeta('defaultHikeVisibility:u1', 'PRIVATE');
		configureSession({ storage: memoryStorage(stored()), fetch: (async () => { throw new TypeError('x'); }) as typeof fetch, baseUrl: BASE });
		restoreSession();
		await vi.waitFor(() => expect(get(defaultHikeVisibility)).toBe('PRIVATE'));
		const other = { id: 'u2', displayName: 'Bongi', initials: 'B', role: 'USER' as const };
		configureSession({ storage: memoryStorage(stored({ user: other })), fetch: (async () => { throw new TypeError('x'); }) as typeof fetch, baseUrl: BASE });
		restoreSession();
		await new Promise((r) => setTimeout(r, 20));
		expect(get(defaultHikeVisibility)).toBe('FRIENDS');
	});

	it('setDefaultHikeVisibility PATCHes /me and keeps the answer', async () => {
		const { f, calls } = fakeFetch(() => me('PRIVATE'));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		await setDefaultHikeVisibility('PRIVATE');
		expect(calls[0].method).toBe('PATCH');
		expect(new URL(calls[0].url).pathname).toBe('/api/v1/me');
		expect(await calls[0].json()).toEqual({ defaultHikeVisibility: 'PRIVATE' });
		expect(get(defaultHikeVisibility)).toBe('PRIVATE');
		expect(await getMeta('defaultHikeVisibility:u1')).toBe('PRIVATE');
	});

	it('a refused or unsent change throws and keeps the previous value', async () => {
		const { f } = fakeFetch(() => json({ detail: 'Not allowed.' }, 400));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		await expect(setDefaultHikeVisibility('PUBLIC')).rejects.toThrow('Not allowed.');
		expect(get(defaultHikeVisibility)).toBe('FRIENDS');
		configureSession({ storage: memoryStorage(stored()), fetch: (async () => { throw new TypeError('x'); }) as typeof fetch, baseUrl: BASE });
		restoreSession();
		await expect(setDefaultHikeVisibility('PUBLIC')).rejects.toThrow(/Can't reach Spoorsny/);
		expect(get(defaultHikeVisibility)).toBe('FRIENDS');
		configureSession({ storage: memoryStorage(), baseUrl: BASE });
		await expect(setDefaultHikeVisibility('PUBLIC')).rejects.toThrow("You're not signed in.");
	});
});

describe('photo settings from /me', () => {
	const me = (extra: object) => json({ ...user, role: 'USER', defaultHikeVisibility: 'FRIENDS', searchable: false, friendsIntroSeen: false, ...extra });

	it('photoBytes and the per-hike limit are unknown (and free) until the server says; sign-out forgets them', async () => {
		const { photoLimit } = await import('$lib/photos/store');
		expect(get(photoBytes)).toBeNull();
		expect(get(photoLimit)).toBe(20);
		const { f } = fakeFetch(() => me({ photoBytes: 12_400_000, photosPerHike: 100 }));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		await loadAccountSettings();
		expect(get(photoBytes)).toBe(12_400_000);
		expect(get(photoLimit)).toBe(100);
		await signOut();
		expect(get(photoBytes)).toBeNull();
		expect(get(photoLimit)).toBe(20);
	});
});

describe('friends settings', () => {
	const me = (extra: object) => json({ ...user, role: 'USER', defaultHikeVisibility: 'FRIENDS', searchable: false, friendsIntroSeen: false, ...extra });

	it('are off and unknown until the server says; loading /me fills them, and sign-out forgets them', async () => {
		expect(get(searchable)).toBe(false);
		expect(get(friendsIntroSeen)).toBeNull();
		const { f } = fakeFetch(() => me({ searchable: true, friendsIntroSeen: true }));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		await loadAccountSettings();
		expect(get(searchable)).toBe(true);
		expect(get(friendsIntroSeen)).toBe(true);
		await signOut();
		expect(get(searchable)).toBe(false);
		expect(get(friendsIntroSeen)).toBeNull();
	});

	it('setSearchable and markFriendsIntroSeen PATCH /me and keep the answer', async () => {
		let state = {};
		const { f, calls } = fakeFetch(async (r) => { if (r.method === 'PATCH') state = { ...state, ...(await r.clone().json()) }; return me(state); });
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		await setSearchable(true);
		expect(await calls[0].json()).toEqual({ searchable: true });
		expect(get(searchable)).toBe(true);
		await markFriendsIntroSeen();
		expect(await calls[1].json()).toEqual({ friendsIntroSeen: true });
		expect(get(friendsIntroSeen)).toBe(true);
	});

	it('a refused or unsent change throws and keeps the previous value', async () => {
		const { f } = fakeFetch(() => json({ detail: 'Not allowed.' }, 400));
		configureSession({ storage: memoryStorage(stored()), fetch: f, baseUrl: BASE });
		restoreSession();
		await expect(setSearchable(true)).rejects.toThrow('Not allowed.');
		expect(get(searchable)).toBe(false);
		configureSession({ storage: memoryStorage(stored()), fetch: (async () => { throw new TypeError('x'); }) as typeof fetch, baseUrl: BASE });
		restoreSession();
		await expect(markFriendsIntroSeen()).rejects.toThrow(/Can't reach Spoorsny/);
		expect(get(friendsIntroSeen)).toBeNull();
	});
});

describe('role', () => {
	const me = (role: string) => json({ ...user, role, defaultHikeVisibility: 'FRIENDS', searchable: false, friendsIntroSeen: true });

	it('a stored session with no role is a USER', () => {
		const { role: _unused, ...noRole } = user;
		void _unused;
		configureSession({ storage: memoryStorage(stored({ user: noRole as unknown as StoredSession['user'] })), baseUrl: BASE });
		restoreSession();
		expect(get(session)?.role).toBe('USER');
	});

	it('signing in takes the role from /me', async () => {
		const { f } = fakeFetch((r) => new URL(r.url).pathname === '/api/v1/auth/login' ? json(pair(1)) : me('ADMIN'));
		configureSession({ storage: memoryStorage(), fetch: f, baseUrl: BASE });
		await signIn('t@example.com', 'secret-password');
		expect(get(session)?.role).toBe('ADMIN');
	});

	it('loading the account settings refreshes the role, and keeps it for next time', async () => {
		const st = memoryStorage(stored());
		const { f } = fakeFetch(() => me('ADMIN'));
		configureSession({ storage: st, fetch: f, baseUrl: BASE });
		restoreSession();
		expect(get(session)?.role).toBe('USER');
		await loadAccountSettings();
		expect(get(session)?.role).toBe('ADMIN');
		expect(st.value?.user.role).toBe('ADMIN');
	});
});
