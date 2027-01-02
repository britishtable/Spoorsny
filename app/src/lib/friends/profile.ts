/**
 * People's profiles, as the server cuts them for this reader. Nobody else's is written to the device; the
 * last answer about your own is, so it opens with no signal, and it goes when you sign out.
 */
import type { components } from '$lib/api/schema';
import { get } from 'svelte/store';
import { session } from '$lib/account/session';
import { formatDistance } from '$lib/map/profile';
import { ask, FriendsError, type Person } from './friends';
import type { FriendHike } from './hikes';
import { keepProfile, keptProfile } from './profile-store';

type Schemas = components['schemas'];
export type Stats = Schemas['Stats'];
export type AreaCount = Schemas['AreaCount'];
export type ProfilePlace = Schemas['ProfilePlace'];
export interface Profile { person: Person; mine: boolean; stats: Stats; places: AreaCount[] }

/** A person's profile; null when they have none for this reader (the server says the same for every reason). */
export async function loadProfile(id: string): Promise<Profile | null> {
	try {
		const p = (await ask((c) => c.GET('/api/v1/people/{id}/profile', { params: { path: { id } } }))) as Profile;
		// The link to the picture stops working after a while: it is not kept. Nor is the supporter badge, which may be gone by then, nor an answer for someone who has just signed out.
		if (p.mine && get(session)?.id === id) keepProfile(id, JSON.stringify({ ...p, person: { ...p.person, avatarUrl: null, supporter: undefined } }));
		return p;
	} catch (e) {
		if (e instanceof FriendsError && e.status === 404) return null;
		throw e;
	}
}

/** What your own profile last said, for when there is no signal. */
export function lastOwnProfile(userId: string): Profile | null {
	try {
		const p = JSON.parse(keptProfile(userId) ?? 'null') as Profile | null;
		return p?.mine && p.person?.id === userId && p.stats && Array.isArray(p.places) ? p : null;
	} catch {
		return null;
	}
}

/** A page of the hikes on a profile, latest day first; `next` asks for the one after. */
export async function loadProfileHikes(id: string, before?: string): Promise<{ hikes: FriendHike[]; next: string | null }> {
	return (await ask((c) => c.GET('/api/v1/people/{id}/hikes', { params: { path: { id }, query: before ? { before } : {} } }))) as
		{ hikes: FriendHike[]; next: string | null };
}

/** The places in one region on a profile, by name. */
export async function loadProfilePlaces(id: string, region: string): Promise<ProfilePlace[]> {
	return (await ask((c) => c.GET('/api/v1/people/{id}/places', { params: { path: { id }, query: { region } } }))) as ProfilePlace[];
}

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const count = (n: number, one: string, many: string) => `${whole.format(n)} ${n === 1 ? one : many}`;

/** "12 hikes", "143 km recorded", "9,200 m climbed", "31 places, 7 this year": a figure of nothing is left out. */
export function statsLine(s: Stats): string[] {
	const out: string[] = [];
	if (s.hikes > 0) out.push(count(s.hikes, 'hike', 'hikes'));
	if (s.distanceM > 0) out.push(`${s.distanceM < 100_000 ? formatDistance(s.distanceM) : `${whole.format(s.distanceM / 1000)} km`} recorded`);
	if (s.ascentM > 0) out.push(`${whole.format(s.ascentM)} m climbed`);
	if (s.placesTotal > 0) {
		out.push(`${count(s.placesTotal, 'place', 'places')}${s.placesThisYear > 0 ? `, ${whole.format(s.placesThisYear)} this year` : ''}`);
	}
	return out;
}
