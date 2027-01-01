import { get } from 'svelte/store';
import { base } from '$app/paths';
import { api, session } from '$lib/account/session';
import { downloadLine } from '$lib/sync/hike-line';
import { ask } from '$lib/friends/friends';
import { moveState } from '$lib/library/move-stores';
import { ownRouteRecords } from '$lib/library/routes';
import { downloadRouteFile } from '$lib/library/routes-sync';
import { NATIVE } from '$lib/native/flag';
import { premiumRecord } from '$lib/premium/record';
import { readTracks } from '$lib/tracks/old-tracks';
import { hikeOfLine, loadTracks, wholeLine, wholeLines } from '$lib/tracks/store';
import { loadLandmarkIndex } from '$lib/visits/landmark-index';
import { loadVisits, visitRecords } from '$lib/visits/store';
import { beforeWrite, getOldHikes } from './db';
import { collectLines, exportableHikes, exportableNotes, exportableVisits, serialize, serializeOld, type ExportedWords } from './io';
import { hikes, hydrate, journalLoaded, routeNotes, viewer } from './store';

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
 * it is read from the stores they were in before, which are as they were, and written as it was then (version 3).
 */
export async function exportAll(): Promise<Exported> {
  const me = get(session)?.id ?? null;
  const client = api();
  // One asked for as the app starts waits for the hikes to be given their lines, and to be read: one without them would pass for the whole.
  await Promise.resolve(beforeWrite()).catch(() => {});
  const failed = get(moveState) === 'failed';
  if (!get(journalLoaded)) await hydrate().catch((e) => { if (!failed) throw e; });
  const old = failed ? await Promise.all([getOldHikes(), readTracks()]) : null;
  if (!old) await loadTracks();
  // What is downloaded is kept with its hike, which there is not until the move is made.
  const ensure = me && client && !old
    ? async (id: string) => {
        const hike = hikeOfLine(id);
        const route = get(ownRouteRecords).find((r) => r.id === id);
        if (hike) await downloadLine(hike);
        else if (route) await downloadRouteFile(route);
        return wholeLine(id);
      }
    : null;
  // The whole of each recording, whatever part of it is the hike: this is the hiker's data.
  const whole = old ? null : await collectLines(get(wholeLines), get(viewer), ensure);
  const before = old && (await collectLines(old[1], get(viewer), null));
  const { leftOut } = (whole ?? before)!;
  // The places ticked, named where the list of places can be read (it is kept once it has been).
  await loadVisits().catch(() => {});
  const index = await loadLandmarkIndex(fetch, base);
  const names = new Map((index ?? []).map((r) => [r.id, r.name]));
  const words = me ? await ask((c) => c.GET('/api/v1/me/reactions-and-comments')).then((w) => w as ExportedWords, () => null) : undefined;
  const premium = me ? await premiumRecord() : null;
  const mine = get(viewer);
  // As they are now: what was downloaded has changed them.
  const byId = old ? new Map(old[0].map((h) => [h.id, h])) : get(hikes);
  const rest = {
    routeNotes: exportableNotes([...get(routeNotes).values()], mine),
    visits: exportableVisits(get(visitRecords), byId, mine, names), words: words ?? undefined, premium: premium?.record
  };
  return {
    json: old ? serializeOld({ hikes: exportableHikes(old[0], mine), lines: before!.lines, ...rest })
      : serialize({ hikes: exportableHikes([...get(hikes).values()], mine), lines: whole!.lines, ...rest }),
    leftOut, wordsLeftOut: words === null, premiumLeftOut: premium?.missing ?? false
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
