import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import type { api } from '$lib/account/session';
import { getMeta, setMeta } from '$lib/journal/db';
import { deletePhotosOfVisit, movePhotosToVisit } from '$lib/photos/store';
import { problemDetail, request, stillSignedInAs } from '$lib/sync/errors';
import { applyServerVisit, loadVisits, visitRecords, type Visit } from './store';

/**
 * Visits on the account. One ticked by hand goes up as a hike does: last write wins and a tombstone
 * is final. One ticked by a hike is made by the server when the hike and its track are saved, so
 * it only comes down; unticking it sends a tombstone, which the account remembers.
 */

type Client = NonNullable<ReturnType<typeof api>>;
type ServerVisit = components['schemas']['Visit'];
type VisitWrite = components['schemas']['VisitWrite'];

const ALREADY_TICKED = "You've already ticked this place.";
const PAGE = 500;

const time = (s: string) => Date.parse(s);
const record = (id: string) => get(visitRecords).find((v) => v.id === id);

function toWrite(v: Visit): VisitWrite {
  return {
    landmarkId: v.landmarkId,
    visitedOn: v.visitedOn,
    description: v.description,
    visibility: v.visibility,
    updatedAt: v.updatedAt,
    deleted: v.deleted,
  };
}

function fromServer(s: ServerVisit, me: string): Visit {
  return {
    id: s.id,
    landmarkId: s.landmarkId,
    hikeId: s.hikeId,
    visitedOn: s.visitedOn,
    description: s.description,
    visibility: s.visibility,
    updatedAt: new Date(s.updatedAt).toISOString(),
    deleted: false,
    owner: me,
    pending: false,
  };
}

/** The account has let this visit go: it leaves the device, and its photos with it. */
async function drop(id: string): Promise<void> {
  await applyServerVisit(id, () => null);
  await deletePhotosOfVisit(id);
}

/**
 * Another phone ticked this place first, and an account keeps one by-hand visit of a place. Takes
 * the account's visit, moves this phone's photos onto it, and lets the local one go. If the
 * account's visit can't be found (unticked again in between), the local one stays queued.
 */
async function yieldToTheAccounts(client: Client, me: string, local: Visit): Promise<void> {
  await pullVisits(client, me);
  const theirs = get(visitRecords).find(
    (v) => v.id !== local.id && v.landmarkId === local.landmarkId && v.hikeId === null && !v.deleted && v.owner === me,
  );
  if (!theirs) return;
  await movePhotosToVisit(local.id, theirs.id);
  await applyServerVisit(local.id, () => null);
}

/**
 * Sends each visit of `me` (or of no account) that waits to sync: by-hand visits, and tombstones
 * (a removed by-hand visit, or an unticked hike's visit).
 */
export async function pushVisits(client: Client, me: string): Promise<void> {
  await loadVisits();
  const queue = get(visitRecords).filter((v) => v.pending && (v.owner === null || v.owner === me));
  for (const sent of queue) {
    const res = await request(() =>
      client.PUT('/api/v1/visits/{id}', { params: { path: { id: sent.id } }, body: toWrite(sent) }),
    );
    if (res.data) {
      const s = res.data;
      // A tombstone on the server is final: this delete, or one from another phone that an edit here can't undo.
      if (s.deleted) await drop(sent.id);
      else {
        await applyServerVisit(sent.id, (c) => {
          if (!c) return undefined;
          if (c.updatedAt === sent.updatedAt && c.deleted === sent.deleted) return fromServer(s, me);
          // Edited while in flight: claim it and keep it queued.
          return { ...c, owner: me };
        });
      }
      stillSignedInAs(me);
      continue;
    }
    stillSignedInAs(me);
    const status = res.response.status;
    const detail = problemDetail(res.error, "The server didn't accept this place.");
    if (status === 409 && detail === ALREADY_TICKED && !sent.deleted) {
      await yieldToTheAccounts(client, me, sent);
    } else if (status === 400 || status === 409) {
      // Keep it, say why, and stop sending it; the next edit or sign-in queues it again.
      await applyServerVisit(sent.id, (c) =>
        c && c.updatedAt === sent.updatedAt && c.deleted === sent.deleted ? { ...c, pending: false, syncError: detail } : undefined,
      );
    } else {
      // 401: the session has already decided. Anything else: try again on the next trigger.
      throw new Error(`PUT ${status}`);
    }
  }
}

/** Takes the account's changes since last time: by-hand visits from other phones, and the ticks its hikes made. */
export async function pullVisits(client: Client, me: string): Promise<void> {
  await loadVisits();
  const key = `visitCursor:${me}`;
  let since = (await getMeta<number>(key)) ?? 0;
  for (;;) {
    const res = await request(() => client.GET('/api/v1/visits', { params: { query: { since, limit: PAGE } } }));
    stillSignedInAs(me);
    if (!res.data) throw new Error(`GET ${res.response.status}`);
    for (const s of res.data.visits) {
      const local = record(s.id);
      if (local && local.owner !== null && local.owner !== me) continue;
      if (s.deleted) {
        // Final, whatever waits here: an edit made after it could only be refused.
        if (local) await drop(s.id);
        continue;
      }
      if (local && local.pending && time(s.updatedAt) < time(local.updatedAt)) continue;
      await applyServerVisit(s.id, () => fromServer(s, me));
    }
    since = res.data.next;
    await setMeta(key, since);
    if (!res.data.hasMore) break;
  }
}
