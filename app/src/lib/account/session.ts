import { writable, type Readable } from 'svelte/store';
import { createApiClient } from '$lib/api/client';
import { apiBaseUrl } from '$lib/api/config';
import { viewer, newHikeVisibility } from '$lib/journal/store';
import { getMeta, setMeta } from '$lib/journal/db';
import { forgetKeptInvite } from '$lib/friends/invite-store';
import { forgetKeptProfile } from '$lib/friends/profile-store';
import { forgetKeptPremium } from '$lib/premium/kept';
import { FREE_PHOTOS_PER_HIKE, photoLimit } from '$lib/photos/store';
import type { Visibility } from '$lib/data/types';

/** `role` only chooses what to show: the server decides what an admin may do. */
export interface SessionUser { id: string; displayName: string; initials: string; role: 'USER' | 'ADMIN' }
export interface StoredSession {
	accessToken: string;
	accessExpiresAt: string;
	refreshToken: string;
	user: SessionUser;
}
export interface TokenStorage {
	load(): StoredSession | null;
	save(s: StoredSession): void;
	clear(): void;
}

const KEY = 'kaapspoor.session';
const NETWORK_MESSAGE = "Can't reach Spoorsny right now. Check your signal and try again.";
const FALLBACK_MESSAGE = 'Something went wrong. Try again.';
const REFRESH_MARGIN_MS = 30_000;

export class SessionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SessionError';
	}
}

/** localStorage-backed storage, for the website. The phone keeps its sign-in elsewhere: see keepSessionIn. */
export const localTokenStorage: TokenStorage = {
	load() {
		try {
			const raw = localStorage.getItem(KEY);
			if (!raw) return null;
			const s = JSON.parse(raw) as StoredSession;
			return s && s.accessToken && s.refreshToken && s.user ? s : null;
		} catch {
			return null;
		}
	},
	save(s) {
		try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* unavailable: session lasts until reload */ }
	},
	clear() {
		try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
	}
};

let storage: TokenStorage = localTokenStorage;
let fetchImpl: typeof fetch | undefined;
let baseUrlOverride: string | null | undefined;
let current: StoredSession | null = null;
let inflight: Promise<void> | null = null;

const store = writable<SessionUser | null>(null);
export const session: Readable<SessionUser | null> = { subscribe: store.subscribe };

/** Who the account shares new hikes with: FRIENDS when signed out or not yet known. */
export const defaultHikeVisibility: Readable<Visibility> = { subscribe: newHikeVisibility.subscribe };
const VISIBILITIES: readonly unknown[] = ['PRIVATE', 'FRIENDS', 'PUBLIC'];
const isVisibility = (v: unknown): v is Visibility => VISIBILITIES.includes(v);
/** Whether other hikers may find this account by name; false until the server says. */
const searchableStore = writable(false);
export const searchable: Readable<boolean> = { subscribe: searchableStore.subscribe };
/** Whether the Friends page has explained name search to this account: null until the server says. */
const introStore = writable<boolean | null>(null);
export const friendsIntroSeen: Readable<boolean | null> = { subscribe: introStore.subscribe };
/**
 * Whether the account has proven its email address (or signs in with Google or Apple): null until the
 * server says. Until it has, friends, name search, public reviews and reports, and uploads wait.
 */
const verifiedStore = writable<boolean | null>(null);
export const verified: Readable<boolean | null> = { subscribe: verifiedStore.subscribe };
/** Bytes this account's photos use (both sizes): null until the server says. */
const photoBytesStore = writable<number | null>(null);
export const photoBytes: Readable<number | null> = { subscribe: photoBytesStore.subscribe };
/** A signed link to this account's picture, good for a while; null with none, and until the server says. */
const avatarStore = writable<string | null>(null);
export const avatarUrl: Readable<string | null> = { subscribe: avatarStore.subscribe };
const visibilityKey = (userId: string) => `defaultHikeVisibility:${userId}`;
/** The user the value is for; `learned` moves on whenever a fresher value arrives. */
let visibilityUser: string | null = null;
let learned = 0;

/** A new user starts from the last value this phone knew for them (it works offline), else FRIENDS. */
function followUser(id: string | null) {
	if (id === visibilityUser) return;
	visibilityUser = id;
	const at = ++learned;
	newHikeVisibility.set('FRIENDS');
	searchableStore.set(false);
	introStore.set(null);
	verifiedStore.set(null);
	photoBytesStore.set(null);
	avatarStore.set(null);
	photoLimit.set(FREE_PHOTOS_PER_HIKE);
	if (id === null) return;
	getMeta<unknown>(visibilityKey(id)).then((v) => {
		if (at === learned && isVisibility(v)) newHikeVisibility.set(v);
	}, () => { /* no database: FRIENDS until the server says */ });
}

/** Keeps what the server said about this user, and remembers it for the next time offline. */
function learnVisibility(id: string, v: unknown) {
	if (!isVisibility(v)) return;
	if (id === visibilityUser) {
		learned++;
		newHikeVisibility.set(v);
	}
	setMeta(visibilityKey(id), v).catch(() => { /* kept for this run only */ });
}

/** Keeps the friends settings the server sent, when they are for the user on screen. */
function learnFriendsSettings(id: string, me: { searchable?: unknown; friendsIntroSeen?: unknown; verified?: unknown } | undefined) {
	if (id !== visibilityUser || !me) return;
	if (typeof me.searchable === 'boolean') searchableStore.set(me.searchable);
	if (typeof me.friendsIntroSeen === 'boolean') introStore.set(me.friendsIntroSeen);
	if (typeof me.verified === 'boolean') verifiedStore.set(me.verified);
}

/** How much space the account's photos use, and how many it may add to one hike. */
function learnPhotoSettings(id: string, me: { photoBytes?: unknown; photosPerHike?: unknown } | undefined) {
	if (id !== visibilityUser || !me) return;
	if (typeof me.photoBytes === 'number' && Number.isFinite(me.photoBytes)) photoBytesStore.set(me.photoBytes);
	if (typeof me.photosPerHike === 'number' && me.photosPerHike > 0) photoLimit.set(me.photosPerHike);
}

/** Keeps the link to the account's picture that the server sent, when it is for the user on screen. */
export function learnPicture(id: string, me: { avatarUrl?: unknown } | undefined): void {
	if (id !== visibilityUser || !me) return;
	if (typeof me.avatarUrl === 'string' || me.avatarUrl === null) avatarStore.set(me.avatarUrl);
}

function baseUrl(): string | null {
	return baseUrlOverride === undefined ? apiBaseUrl() : baseUrlOverride;
}

function setCurrent(s: StoredSession | null) {
	current = s;
	// First: whoever hears of the new user may already know something of theirs (the photo limit Premium gives).
	followUser(s ? s.user.id : null);
	store.set(s ? s.user : null);
	viewer.set(s ? s.user.id : null);
}

function guard<T>(fn: () => T): T | null {
	try { return fn(); } catch { return null; }
}

function adopt(s: StoredSession) {
	guard(() => storage.save(s));
	setCurrent(s);
}

function dropSession() {
	guard(() => storage.clear());
	setCurrent(null);
}

export function configureSession(opts: { storage?: TokenStorage; fetch?: typeof fetch; baseUrl?: string | null } = {}): void {
	storage = opts.storage ?? localTokenStorage;
	fetchImpl = opts.fetch;
	baseUrlOverride = opts.baseUrl;
	inflight = null;
	setCurrent(null);
}

/**
 * Keeps the sign-in somewhere other than localStorage (the phone's secure store). Call before
 * restoreSession; nothing else about the session changes.
 */
export function keepSessionIn(s: TokenStorage): void {
	storage = s;
}

const roleOf = (r: unknown): 'USER' | 'ADMIN' => (r === 'ADMIN' ? 'ADMIN' : 'USER');

/** A session stored before roles existed has none: it is a USER. */
function withRole(s: StoredSession | null): StoredSession | null {
	return s ? { ...s, user: { ...s.user, role: roleOf(s.user.role) } } : null;
}

export function restoreSession(): void {
	setCurrent(withRole(guard(() => storage.load())));
}

/** Client for the public auth endpoints (never sends Authorization). */
function authClient() {
	const url = baseUrl();
	if (!url) throw new SessionError("Accounts aren't available in this build yet.");
	return createApiClient(url, () => null, fetchImpl);
}

function problemDetail(error: unknown): string {
	const detail = (error as { detail?: unknown } | undefined)?.detail;
	return typeof detail === 'string' && detail ? detail : FALLBACK_MESSAGE;
}

type Pair = { accessToken: string; accessExpiresAt: string; refreshToken: string };

async function establish(
	call: (c: ReturnType<typeof authClient>) => Promise<{ data?: Pair; error?: unknown }>
): Promise<void> {
	try {
		const c = authClient();
		const tokens = await call(c);
		if (!tokens.data) throw new SessionError(problemDetail(tokens.error));
		const me = await c.GET('/api/v1/me', { headers: { Authorization: `Bearer ${tokens.data.accessToken}` } });
		if (!me.data) throw new SessionError(problemDetail(me.error));
		adopt({
			accessToken: tokens.data.accessToken,
			accessExpiresAt: tokens.data.accessExpiresAt,
			refreshToken: tokens.data.refreshToken,
			user: { id: me.data.id, displayName: me.data.displayName, initials: me.data.initials, role: roleOf(me.data.role) }
		});
		learnVisibility(me.data.id, me.data.defaultHikeVisibility);
		learnFriendsSettings(me.data.id, me.data);
		learnPicture(me.data.id, me.data);
	} catch (e) {
		if (e instanceof SessionError) throw e;
		throw new SessionError(NETWORK_MESSAGE);
	}
}

export function signIn(email: string, password: string): Promise<void> {
	return establish((c) => c.POST('/api/v1/auth/login', { body: { email, password } }));
}

export function register(email: string, password: string, displayName: string): Promise<void> {
	return establish((c) => c.POST('/api/v1/auth/register', { body: { email, password, displayName } }));
}

export async function signOut(): Promise<void> {
	const s = current;
	// The invite link this browser kept would make whoever opens it a friend: it goes with the sign-in,
	// signal or not.
	if (s) { forgetKeptInvite(s.user.id); forgetKeptProfile(s.user.id); }
	dropSession();
	if (!s || !baseUrl()) return;
	try {
		await authClient().POST('/api/v1/auth/logout', { body: { refreshToken: s.refreshToken } });
	} catch { /* best effort: the local session is already gone */ }
}

/** A public auth call that answers with no body: throws a SessionError saying why when it fails. */
async function ask(call: (c: ReturnType<typeof authClient>) => Promise<{ error?: unknown; response: Response }>): Promise<void> {
	let res;
	try {
		res = await call(authClient());
	} catch (e) {
		if (e instanceof SessionError) throw e;
		throw new SessionError(NETWORK_MESSAGE);
	}
	if (!res.response.ok) throw new SessionError(problemDetail(res.error));
}

/** Asks for a reset link to be emailed. The server answers the same whether or not the address has an account. */
export function requestPasswordReset(email: string): Promise<void> {
	return ask((c) => c.POST('/api/v1/auth/password-reset', { body: { email } }));
}

/** Sets a new password with the token from an emailed link. Every device is signed out by the server. */
export function resetPassword(token: string, password: string): Promise<void> {
	return ask((c) => c.POST('/api/v1/auth/password-reset/confirm', { body: { token, password } }));
}

/**
 * Confirms the account's email address with the token from an emailed link. Only the signed-in account the
 * link was sent for can use it, so someone who owns the mailbox but not the account can't confirm it.
 */
export async function verifyEmail(token: string): Promise<void> {
	const c = api();
	if (!c || !current) throw new SessionError("You're not signed in.");
	let res;
	try {
		res = await c.POST('/api/v1/me/email-verification/confirm', { body: { token } });
	} catch {
		throw new SessionError(NETWORK_MESSAGE);
	}
	if (!res.response.ok) throw new SessionError(problemDetail(res.error));
}

/** Asks for the verification link to be emailed again (the server sends at most one a minute). */
export async function resendVerification(): Promise<void> {
	const c = api();
	if (!c || !current) throw new SessionError("You're not signed in.");
	let res;
	try {
		res = await c.POST('/api/v1/me/email-verification');
	} catch {
		throw new SessionError(NETWORK_MESSAGE);
	}
	if (!res.response.ok) throw new SessionError(problemDetail(res.error));
}

/**
 * Deletes the account on the server for good, then signs this device out. Hikes on the device stay.
 * A wrong password, or no signal, throws a SessionError and leaves everything as it was.
 * @param removeContributions also delete the person's reviews and reports
 */
export async function deleteAccount(password: string, removeContributions: boolean): Promise<void> {
	const c = api();
	if (!c || !current) throw new SessionError("You're not signed in.");
	const id = current.user.id;
	let res;
	try {
		res = await c.POST('/api/v1/me/deletion', { body: { password, removeContributions } });
	} catch {
		throw new SessionError(NETWORK_MESSAGE);
	}
	if (!res.response.ok) throw new SessionError(problemDetail(res.error));
	// The account's invite link is dead on the server: it is not kept here either.
	forgetKeptInvite(id);
	forgetKeptProfile(id);
	forgetKeptPremium(id);
	dropSession();
}

/**
 * Asks the server for the account's settings (today, who new hikes are shared with). Call once
 * after a restored sign-in; signing in already does it. No signal or no answer changes nothing.
 */
export async function loadAccountSettings(): Promise<void> {
	const c = api();
	const id = current?.user.id;
	if (!c || !id) return;
	try {
		const res = await c.GET('/api/v1/me');
		if (res.data && current?.user.id === id) {
			const role = roleOf(res.data.role);
			if (current.user.role !== role) adopt({ ...current, user: { ...current.user, role } });
			learnVisibility(id, res.data.defaultHikeVisibility);
			learnFriendsSettings(id, res.data);
			learnPhotoSettings(id, res.data);
			learnPicture(id, res.data);
		}
	} catch { /* offline: keep the last known value */ }
}

/** Changes who new hikes are shared with. Throws a SessionError saying why, and keeps the old value, when it fails. */
export async function setDefaultHikeVisibility(v: Visibility): Promise<void> {
	const c = api();
	const id = current?.user.id;
	if (!c || !id) throw new SessionError("You're not signed in.");
	let res;
	try {
		res = await c.PATCH('/api/v1/me', { body: { defaultHikeVisibility: v } });
	} catch {
		throw new SessionError(NETWORK_MESSAGE);
	}
	if (!res.response.ok) throw new SessionError(problemDetail(res.error));
	learnVisibility(id, res.data?.defaultHikeVisibility ?? v);
}

/** Saves a change to the account's friends settings. Throws a SessionError saying why, and keeps the old value, when it fails. */
async function patchFriendsSettings(body: { searchable?: boolean; friendsIntroSeen?: boolean }): Promise<void> {
	const c = api();
	const id = current?.user.id;
	if (!c || !id) throw new SessionError("You're not signed in.");
	let res;
	try {
		res = await c.PATCH('/api/v1/me', { body });
	} catch {
		throw new SessionError(NETWORK_MESSAGE);
	}
	if (!res.response.ok) throw new SessionError(problemDetail(res.error));
	learnFriendsSettings(id, { ...body, ...res.data });
}

/** Lets people find this account by name, or stops them. */
export function setSearchable(v: boolean): Promise<void> {
	return patchFriendsSettings({ searchable: v });
}

/** Records that the Friends page has explained name search; it is never shown again. */
export function markFriendsIntroSeen(): Promise<void> {
	return patchFriendsSettings({ friendsIntroSeen: true });
}

function nearExpiry(s: StoredSession): boolean {
	return Date.parse(s.accessExpiresAt) - Date.now() < REFRESH_MARGIN_MS;
}

async function refreshOnce(adoptedAlready: boolean): Promise<void> {
	const s = current;
	if (!s) return;
	let res;
	try {
		res = await authClient().POST('/api/v1/auth/refresh', { body: { refreshToken: s.refreshToken } });
	} catch {
		return; // offline: keep the session and the current token
	}
	if (res.data) {
		adopt({ ...s, accessToken: res.data.accessToken, accessExpiresAt: res.data.accessExpiresAt, refreshToken: res.data.refreshToken });
		return;
	}
	if (res.response.status !== 401) return; // server trouble is not a sign-out
	// Another tab may have rotated the token a moment ago; the server answers a reused token with a bare 401.
	const stored = guard(() => storage.load());
	if (!adoptedAlready && stored && stored.refreshToken !== s.refreshToken) {
		setCurrent(withRole(stored));
		if (nearExpiry(stored)) await refreshOnce(true);
		return;
	}
	dropSession();
}

/** Single-flight refresh: concurrent callers share one request. */
function refresh(): Promise<void> {
	inflight ??= refreshOnce(false).finally(() => { inflight = null; });
	return inflight;
}

export async function getAccessToken(): Promise<string | null> {
	if (!current) return null;
	if (nearExpiry(current)) await refresh();
	return current?.accessToken ?? null;
}

/** fetch wrapper: a 401 invalid_token refreshes and retries once; a second 401 signs out. */
function retryingFetch(): typeof fetch {
	return async (input, init) => {
		const base = fetchImpl ?? fetch;
		const req = input instanceof Request ? input : new Request(input, init);
		const retry = req.clone();
		const res = await base(req);
		if (res.status !== 401 || !(res.headers.get('WWW-Authenticate') ?? '').includes('invalid_token')) return res;
		const sent = req.headers.get('Authorization');
		if (!current) return res;
		if (sent === `Bearer ${current.accessToken}`) {
			await refresh(); // else another caller already refreshed
			// Refresh failed for a reason that keeps the session (offline, 5xx): the token is unchanged, so a retry would only 401 again.
			if (current && sent === `Bearer ${current.accessToken}`) return res;
		}
		if (!current) return res;
		retry.headers.set('Authorization', `Bearer ${current.accessToken}`);
		const second = await base(retry);
		if (second.status === 401) dropSession();
		return second;
	};
}

export function api(): ReturnType<typeof createApiClient> | null {
	const url = baseUrl();
	return url ? createApiClient(url, getAccessToken, retryingFetch()) : null;
}

/**
 * Client for a public read that the sign-in only shapes (a reviews list without the people you
 * blocked). It sends the access token but never refreshes on a 401 and never signs out: the caller
 * repeats the read with publicApi() instead. Null when signed out or with no API base.
 */
export function viewerApi(): ReturnType<typeof createApiClient> | null {
	const url = baseUrl();
	return url && current ? createApiClient(url, getAccessToken, fetchImpl) : null;
}

/**
 * Client for public reads that never sends Authorization. An expired token sent to a public
 * endpoint is refused with a 401, so a read that needs no account must not carry one.
 */
export function publicApi(): ReturnType<typeof createApiClient> | null {
	const url = baseUrl();
	return url ? createApiClient(url, () => null, fetchImpl) : null;
}
