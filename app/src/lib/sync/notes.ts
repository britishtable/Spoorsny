import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import type { RouteNotes } from '$lib/data/types';
import type { api } from '$lib/account/session';
import { routeNotes, applyServerRouteNotes } from '$lib/journal/store';
import { getMeta, setMeta } from '$lib/journal/db';
import { cleanPlan } from '$lib/journal/convert';
import { problemDetail, request, stillSignedInAs } from './errors';

type ServerNote = components['schemas']['RouteNote'];
type Client = NonNullable<ReturnType<typeof api>>;

/** A server from before route notes answers 404: the notes wait on the phone, and that is no error. */
const NOT_YET = 404;

const time = (iso: string) => Date.parse(iso);

function fromServer(s: ServerNote, owner: string): RouteNotes {
	const n: RouteNotes = { routeId: s.routeId, notes: s.notes, updatedAt: new Date(s.updatedAt).toISOString(), owner, pending: false };
	if (s.plan) n.plan = cleanPlan(s.plan);
	return n;
}

/** Sends the viewer's (and this phone's unowned) notes written since the last run. */
export async function pushNotes(client: Client, me: string): Promise<void> {
	const queue = [...get(routeNotes).values()].filter((n) => n.pending && !n.syncError && (n.owner == null || n.owner === me));
	for (const sent of queue) {
		const res = await request(() => client.PUT('/api/v1/route-notes/{routeId}', {
			params: { path: { routeId: sent.routeId } },
			body: { notes: sent.notes, plan: sent.plan ?? null, updatedAt: sent.updatedAt }
		}));
		stillSignedInAs(me);
		const current = get(routeNotes).get(sent.routeId);
		const status = res.response.status;
		if (res.data) {
			if (current === sent) await applyServerRouteNotes(fromServer(res.data, me));
			else if (current) await applyServerRouteNotes({ ...current, owner: me }); // edited meanwhile: still queued
			continue;
		}
		if (status === NOT_YET) return;
		if (status === 400 || status === 409) {
			if (current === sent) {
				await applyServerRouteNotes({ ...current, pending: false, syncError: problemDetail(res.error, "The server didn't accept these notes.") });
			}
			continue;
		}
		throw new Error(`PUT route-notes ${status}`);
	}
}

/** Reads the account's notes changed since the last run; a note still being sent here wins if newer. */
export async function pullNotes(client: Client, me: string): Promise<void> {
	const key = `noteCursor:${me}`;
	let since = (await getMeta<number>(key)) ?? 0;
	for (;;) {
		const res = await request(() => client.GET('/api/v1/route-notes', { params: { query: { since } } }));
		stillSignedInAs(me);
		if (res.response.status === NOT_YET) return;
		if (!res.data) throw new Error(`GET route-notes ${res.response.status}`);
		for (const s of res.data.notes) {
			const local = get(routeNotes).get(s.routeId);
			if (!local || !local.pending || time(s.updatedAt) >= time(local.updatedAt)) {
				await applyServerRouteNotes(fromServer(s, me));
			}
		}
		since = res.data.next;
		await setMeta(key, since);
		if (!res.data.hasMore) return;
	}
}
