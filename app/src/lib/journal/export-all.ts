import { get } from 'svelte/store';
import { base } from '$app/paths';
import { api, session } from '$lib/account/session';
import { downloadLine } from '$lib/sync/hike-line';
import { ask } from '$lib/friends/friends';
import type { Hike } from '$lib/data/types';
import type { OldHike } from '$lib/library/move';
import { moveState } from '$lib/library/move-stores';
import { NATIVE } from '$lib/native/flag';
import { premiumRecord } from '$lib/premium/record';
import { readTracks } from '$lib/tracks/old-tracks';
import { hikeOfLine, loadTracks, trackRecords, type SavedTrack } from '$lib/tracks/store';
import { loadLandmarkIndex } from '$lib/visits/landmark-index';
import { loadVisits, visitRecords } from '$lib/visits/store';
import { getOldHikes } from './db';
import { collectTracks, exportableHikes, exportableNotes, exportableVisits, serialize, type ExportedWords } from './io';
import { hikes, routeNotes, viewer } from './store';

/** The export file and what is missing from it. */
export interface Exported {
  json: string;
  /** Lines that are not on this device and could not be downloaded. */
  leftOut: number;
  wordsLeftOut: boolean;
  premiumLeftOut: boolean;
}

/** Said of an export without them. */
export const WORDS_LEFT_OUT = "Your comments and reactions couldn't be downloaded, so they're not in this file. Try again with signal.";
export const PREMIUM_LEFT_OUT = "What we keep about your Premium couldn't be downloaded, so it's not in this file. Try again with signal.";

/**
 * Everything of the viewer's as one file. Where the hikes could not be given their lines (library/move-stores.ts)
 * it is read from the stores they were in before, which are as they were.
 */
export async function exportAll(): Promise<Exported> {
  const me = get(session)?.id ?? null;
  const client = api();
  const moved = get(moveState) !== 'failed';
  if (moved) await loadTracks();
  const [ofHikes, lines]: [(Hike | OldHike)[], SavedTrack[]] = moved ? [[...get(hikes).values()], get(trackRecords)] : await Promise.all([getOldHikes(), readTracks()]);
  // What is downloaded is kept with its hike, which there is not until the move is made.
  const ensure = me && client && moved
    ? async (id: string) => {
        const hike = hikeOfLine(id);
        // Task 7: a route's file is not asked for while routes to follow do not sync (ROUTES_SYNC in sync/sync.ts).
        if (hike) await downloadLine(hike);
        return get(trackRecords).find((t) => t.id === id);
      }
    : null;
  const found = await collectTracks(lines, get(viewer), ensure);
  // The places ticked, named where the list of places can be read (it is kept once it has been).
  await loadVisits().catch(() => {});
  const index = await loadLandmarkIndex(fetch, base);
  const names = new Map((index ?? []).map((r) => [r.id, r.name]));
  const words = me ? await ask((c) => c.GET('/api/v1/me/reactions-and-comments')).then((w) => w as ExportedWords, () => null) : undefined;
  const premium = me ? await premiumRecord() : null;
  return {
    json: serialize({
      hikes: exportableHikes(ofHikes, get(viewer)),
      routeNotes: exportableNotes([...get(routeNotes).values()], get(viewer)), tracks: found.tracks,
      visits: exportableVisits(get(visitRecords), new Map(ofHikes.map((h) => [h.id, h])), get(viewer), names), words: words ?? undefined,
      premium: premium?.record
    }),
    leftOut: found.leftOut, wordsLeftOut: words === null, premiumLeftOut: premium?.missing ?? false
  };
}

// The phone's share sheet, loaded in the app only. Kept out of any try block: the bundler
// leaves code inside one alone, and the website's bundle would then carry the phone's code.
async function shareOnPhone(json: string): Promise<boolean> {
  if (NATIVE) {
    const { shareExport } = await import('$lib/native/export');
    await shareExport(json);
    return true;
  }
  return false;
}

/** Hands the file over: the share sheet in the app, a download on the website. */
export async function handOver(json: string): Promise<void> {
  if (await shareOnPhone(json)) return;
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'spoorsny-data.json'; a.click();
  URL.revokeObjectURL(url);
}
