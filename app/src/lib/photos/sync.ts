import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import type { api } from '$lib/account/session';
import { hikes, mayBeJoined, notOnAccount } from '$lib/journal/store';
import { getMeta, setMeta } from '$lib/journal/db';
import { loadVisits, visitRecords } from '$lib/visits/store';
import { isPremium } from '$lib/premium/entitlement';
import { Offline, problemDetail, request, stillSignedInAs } from '$lib/sync/errors';
import {
  applyServerPhoto,
  loadPhotos,
  photoBlob,
  photoRecords,
  putPhotoBlob,
  type Photo,
  type PhotoSize,
} from './store';

/**
 * Photos on the account. A photo goes up as tracks do: both files (full and thumbnail) to storage
 * through signed URLs, then the record to the server, which refuses a live record whose files are
 * not there. Coming back, the record lands first and the thumbnail follows; the full photo is
 * fetched only when it's opened.
 */

type Client = NonNullable<ReturnType<typeof api>>;
type ServerPhoto = components['schemas']['Photo'];
type PhotoWrite = components['schemas']['PhotoWrite'];

const FILE_MISSING = 'Upload the photo first.';
const HIKE_MISSING = 'Add the hike first.';
const HIKE_DELETED = 'That hike has been deleted.';
const VISIT_MISSING = 'Tick the place first.';
const VISIT_DELETED = 'That tick has been removed.';
const ALREADY_UPLOADED = 'This photo is already uploaded.';
const BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const PAGE = 500;

const time = (s: string) => Date.parse(s);
const record = (id: string) => get(photoRecords).find((p) => p.id === id);

function toWrite(p: Photo): PhotoWrite {
  return {
    hikeId: p.hikeId,
    visitId: p.visitId ?? null,
    description: p.description,
    takenAt: p.takenAt,
    pin: p.pin ? [p.pin.lon, p.pin.lat] : null,
    pinAlongM: p.pin ? p.pin.alongM : null,
    width: p.width,
    height: p.height,
    updatedAt: p.updatedAt,
    deleted: p.deleted,
  };
}

/** Without the fields that only mean something while a photo waits to sync. */
function settled(p: Photo): Photo {
  const out = { ...p };
  delete out.syncError;
  delete out.nextTryAt;
  delete out.attempts;
  delete out.held;
  return out;
}

/** The server's record over what the phone has: the phone keeps its files. */
function fromServer(s: ServerPhoto, me: string, local: Photo | undefined): Photo {
  const keep = local && !local.deleted ? local : undefined;
  return settled({
    ...(keep ?? {}),
    id: s.id,
    hikeId: s.hikeId,
    visitId: s.visitId ?? null,
    description: s.description,
    takenAt: s.takenAt === null ? null : new Date(s.takenAt).toISOString(),
    pin: s.pin && s.pin.length === 2 ? { lon: s.pin[0], lat: s.pin[1], alongM: s.pinAlongM ?? 0 } : null,
    width: s.width,
    height: s.height,
    addedAt: keep?.addedAt ?? Date.now(),
    updatedAt: new Date(s.updatedAt).toISOString(),
    deleted: false,
    owner: me,
    pending: false,
    uploaded: true,
    hasFull: keep?.hasFull ?? false,
    hasThumb: keep?.hasThumb ?? false,
  });
}

/** A failed upload: wait 30 s, then twice as long after each further failure, at most an hour. */
async function backOff(id: string): Promise<void> {
  await applyServerPhoto(id, (c) => {
    if (!c) return undefined;
    const attempts = c.attempts ?? 0;
    return { ...c, attempts: attempts + 1, nextTryAt: Date.now() + Math.min(BACKOFF_MS * 2 ** attempts, MAX_BACKOFF_MS) };
  });
}

/** The server refused this version of the photo: keep it, say why, and stop sending it. */
async function refuse(sent: Photo, error: unknown): Promise<void> {
  const held = heldBy(error);
  if (held) {
    await applyServerPhoto(sent.id, (c) => {
      if (!c) return undefined;
      const next: Photo = { ...c, held };
      delete next.syncError;
      return next;
    });
    await backOff(sent.id);
    return;
  }
  const syncError = problemDetail(error, "The server didn't accept this photo.");
  await applyServerPhoto(sent.id, (c) => {
    if (!c || c.updatedAt !== sent.updatedAt || c.deleted !== sent.deleted) return undefined;
    const next: Photo = { ...c, pending: false, syncError };
    delete next.held;
    return next;
  });
}

/**
 * Which free limit stopped it, where Premium would let it on: then it stays in the queue, to go up once there is
 * Premium or room. Null for every other refusal, one at the top limit among them. The contract lists no 409 body.
 */
function heldBy(error: unknown): Photo['held'] | null {
  const p = error as { limit?: unknown; premiumAllows?: unknown } | undefined;
  if (typeof p?.premiumAllows !== 'number') return null;
  return p.limit === 'HIKE' || p.limit === 'PLACE' || p.limit === 'ACCOUNT' ? p.limit : null;
}

/** Puts both files in storage. False when they didn't get there (and the photo waits). */
async function upload(client: Client, me: string, sent: Photo): Promise<boolean> {
  const [full, thumb] = await Promise.all([photoBlob(sent.id, 'full'), photoBlob(sent.id, 'thumb')]);
  if (!full || !thumb) return false;
  // The sizes are signed into the links: storage takes exactly these files and nothing bigger.
  const res = await request(() =>
    client.POST('/api/v1/photos/{id}/upload', {
      params: { path: { id: sent.id } },
      body: sent.visitId
        ? { visitId: sent.visitId, fullBytes: full.size, thumbBytes: thumb.size }
        : { hikeId: sent.hikeId, fullBytes: full.size, thumbBytes: thumb.size },
    }),
  );
  stillSignedInAs(me);
  const status = res.response.status;
  if (status === 409 && problemDetail(res.error, '') === ALREADY_UPLOADED) {
    // Both files are already on the account: go on to the record.
    await markUploaded(sent.id, me);
    return true;
  }
  if (!res.data?.full?.url || !res.data.thumb?.url) {
    if (status === 400 || status === 409) await refuse(sent, res.error);
    else if (status === 401) throw new Error(`POST ${status}`);
    else await backOff(sent.id);
    return false;
  }
  for (const [signed, blob] of [[res.data.full, full], [res.data.thumb, thumb]] as const) {
    // As bytes: every fetch takes them, whichever Blob made them.
    const body = await blob.arrayBuffer();
    const put = await request(() => fetch(signed.url!, { method: 'PUT', headers: signed.headers ?? {}, body }));
    if (!put.ok) {
      await backOff(sent.id);
      return false;
    }
  }
  await markUploaded(sent.id, me);
  return true;
}

/** The files are under `me` now: claim the photo. Its files never change, so any version counts. */
async function markUploaded(id: string, me: string): Promise<void> {
  await applyServerPhoto(id, (c) => {
    if (!c || c.deleted) return undefined;
    const next = settled({ ...c, owner: c.owner ?? me, uploaded: true });
    if (c.syncError) next.syncError = c.syncError;
    return next;
  });
  stillSignedInAs(me);
}

/**
 * Sends each photo of `me` (or of no account) that waits to sync, files first. `mayUpload` is
 * asked once, and only when a photo's files need to go up: Wi-Fi only never holds back an edit
 * or a delete.
 */
export async function pushPhotos(
  client: Client,
  me: string,
  opts: { mayUpload?: () => Promise<boolean> } = {},
): Promise<void> {
  await Promise.all([loadPhotos(), loadVisits()]);
  let allowed: Promise<boolean> | null = null;
  const mayUpload = () => (allowed ??= (opts.mayUpload ?? (async () => true))());
  // What a free limit held goes up at once when Premium is on.
  const premium = get(isPremium);
  const queue = get(photoRecords).filter(
    (p) => p.pending && (p.owner === null || p.owner === me) && (p.deleted || (p.nextTryAt ?? 0) <= Date.now() || (p.held && premium)),
  );
  for (const queued of queue) {
    // Its hike was deleted on this phone: the server has already let the photo go, or never had it.
    const hike = queued.hikeId ? get(hikes).get(queued.hikeId) : undefined;
    if (hike?.deleted) {
      // The account has not heard, and may not do it, where the hike has a line that this phone knows nothing of.
      if (hike.pending && !hike.lineKnown && !hike.syncError) continue;
      // Deleted elsewhere, as another hike has its recording: the photo goes to that one (carryOver in library/join.ts).
      if (mayBeJoined(hike)) continue;
      await applyServerPhoto(queued.id, () => null);
      continue;
    }
    // Its tick was removed on this phone, or is no longer here: the same.
    if (queued.visitId) {
      const visit = get(visitRecords).find((v) => v.id === queued.visitId);
      if (!visit || visit.deleted) {
        await applyServerPhoto(queued.id, () => null);
        continue;
      }
    }
    if (!queued.deleted && !queued.uploaded) {
      // The account would refuse a photo of a hike it does not have, once its files were up.
      if (queued.hikeId && notOnAccount(get(hikes).get(queued.hikeId))) continue;
      if (!(await mayUpload())) continue;
      if (!(await upload(client, me, queued))) continue;
    }
    const sent = record(queued.id);
    if (!sent || !sent.pending || (!sent.deleted && !sent.uploaded)) continue;
    const res = await request(() =>
      client.PUT('/api/v1/photos/{id}', { params: { path: { id: sent.id } }, body: toWrite(sent) }),
    );
    if (res.data) {
      const s = res.data;
      await applyServerPhoto(sent.id, (c) => {
        if (!c) return undefined;
        // A tombstone on the server is final: this one, its hike's, or a delete from another phone.
        if (s.deleted) return null;
        if (c.updatedAt === sent.updatedAt && c.deleted === sent.deleted) return fromServer(s, me, c);
        return { ...c, owner: me };
      });
      stillSignedInAs(me);
      continue;
    }
    stillSignedInAs(me);
    const status = res.response.status;
    const detail = problemDetail(res.error, "The server didn't accept this photo.");
    if (status === 409 && detail === FILE_MISSING) {
      await applyServerPhoto(sent.id, (c) => c && { ...c, uploaded: false });
    } else if (status === 409 && (detail === HIKE_MISSING || detail === VISIT_MISSING)) {
      // The hike, or the tick, hasn't reached the server yet: wait for it.
      await backOff(sent.id);
    } else if (status === 409 && detail === HIKE_DELETED && mayBeJoined(get(hikes).get(sent.hikeId!))) {
      // The account has never had it. It waits for what became of the hike, which the rest of the run tells.
    } else if (status === 409 && (detail === HIKE_DELETED || detail === VISIT_DELETED)) {
      await applyServerPhoto(sent.id, () => null);
    } else if (status === 400 || status === 409) {
      await refuse(sent, res.error);
    } else if (status === 401) {
      throw new Error(`PUT ${status}`);
    } else {
      await backOff(sent.id);
    }
  }
}

/** A signed GET for one size of a photo; null when the server says there's no such photo for this viewer. */
export async function signedPhotoUrl(client: Client, id: string, size: PhotoSize): Promise<string | null> {
  const res = await request(() =>
    client.GET('/api/v1/photos/{id}/file', { params: { path: { id }, query: { size } } }),
  );
  return res.data?.url ?? null;
}

async function download(client: Client, id: string, size: PhotoSize): Promise<Blob | undefined> {
  const url = await signedPhotoUrl(client, id, size);
  if (!url) return undefined;
  const got = await request(() => fetch(url));
  if (!got.ok) return undefined;
  const blob = await got.blob();
  return blob.type === 'image/jpeg' ? blob : new Blob([blob], { type: 'image/jpeg' });
}

/** The full photo: from the device, or downloaded and kept. Throws Offline with no signal. */
export async function fullPhoto(client: Client, me: string, id: string): Promise<Blob | undefined> {
  const here = await photoBlob(id, 'full');
  if (here) return here;
  const blob = await download(client, id, 'full');
  if (blob && record(id)?.owner === me) await putPhotoBlob(id, 'full', blob);
  return blob;
}

/** Takes the account's changes since last time, then fetches the thumbnails still missing. */
export async function pullPhotos(client: Client, me: string): Promise<void> {
  await loadPhotos();
  const key = `photoCursor:${me}`;
  let since = (await getMeta<number>(key)) ?? 0;
  for (;;) {
    const res = await request(() => client.GET('/api/v1/photos', { params: { query: { since, limit: PAGE } } }));
    stillSignedInAs(me);
    if (!res.data) throw new Error(`GET ${res.response.status}`);
    for (const s of res.data.photos) {
      await applyServerPhoto(s.id, (local) => {
        if (local && local.owner !== null && local.owner !== me) return undefined;
        if (local && local.pending && time(s.updatedAt) < time(local.updatedAt)) return undefined;
        if (s.deleted) return local ? null : undefined;
        return fromServer(s, me, local);
      });
    }
    since = res.data.next;
    await setMeta(key, since);
    if (!res.data.hasMore) break;
  }
  for (const p of get(photoRecords).filter((x) => !x.hasThumb && !x.deleted && x.owner === me && x.uploaded)) {
    try {
      const blob = await download(client, p.id, 'thumb');
      if (blob) await putPhotoBlob(p.id, 'thumb', blob);
    } catch (e) {
      if (e instanceof Offline) throw e;
      // Left for the next run.
    }
    stillSignedInAs(me);
  }
}
