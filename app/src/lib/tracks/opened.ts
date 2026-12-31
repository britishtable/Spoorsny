import { notMoved } from '$lib/hike/not-moved';
import { writable } from 'svelte/store';
import { base } from '$app/paths';
import { routeHref } from '$lib/library/pages';
import { GpxError, parseGpx } from './gpx';
import { addRoutes } from '$lib/library/routes';

/**
 * What Routes to follow should say of a file opened from another app: how many routes it became, when
 * more than the one that is then opened, or why it was refused. Empty, there is nothing to say, of this file
 * or of one before it. The page takes it and clears it.
 */
export const openedTrack = writable<{ note?: string; problem?: string } | null>(null);

/** A file handed over by the phone: its text, or why there is none. */
export interface OpenedFile {
  name: string;
  text?: string;
  tooBig?: boolean;
}

/** Imports a file another app opened Spoorsny with, then goes to Routes to follow to show the result: the route itself when it is one. */
export async function importOpened(file: OpenedFile, go: (path: string) => unknown): Promise<void> {
  let to = `${base}/routes`;
  try {
    if (file.tooBig) throw new GpxError('This file is too big to import (20 MB at most).');
    if (file.text === undefined) throw new GpxError("Couldn't read that file. Try opening it again.");
    const saved = await addRoutes(parseGpx(file.text, file.name));
    if (saved.length === 1) to = routeHref(base, saved[0].id);
    openedTrack.set(saved.length === 1 ? {} : { note: `Imported ${saved.length} routes.` });
  } catch (e) {
    openedTrack.set({ problem: e instanceof GpxError ? e.message : notMoved(e, false) ?? "Couldn't import that file. Try again." });
  }
  await go(to);
}
