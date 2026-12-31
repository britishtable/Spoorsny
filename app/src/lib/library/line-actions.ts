import { base } from '$app/paths';
import { goto } from '$app/navigation';
import { guidance } from '$lib/map/guidance';
import { NATIVE } from '$lib/native/flag';
import { trackOnMap } from '$lib/tracks/layer';
import { trackRequest } from '$lib/tracks/request';
import { trackGpx, type SavedTrack } from '$lib/tracks/store';
import { setOnMap } from './store';

/** What a hike's page and a route's both do with a line. Each throws when it cannot, and the page says so. */

/** Turns the line on and opens the map framed on it. */
export async function showLine(id: string): Promise<void> {
  await setOnMap(id, true);
  trackRequest.set({ id });
  await goto(`${base}/`);
}

/** Guidance along the line under the name given, with the line on the map where there is one for it. */
export async function followLine(line: SavedTrack, label: string, reverse: boolean): Promise<void> {
  const { id } = line;
  if (trackOnMap(line)) {
    await setOnMap(id, true);
    trackRequest.set({ id });
  }
  guidance.set({ kind: 'track', id, label, reverse });
  await goto(`${base}/`);
}

// The phone's share sheet, loaded in the app only. Kept out of any try block: the bundler
// leaves code inside one alone, and the website's bundle would then carry the phone's code.
async function shareOnPhone(file: string, gpx: string, title: string): Promise<boolean> {
  if (NATIVE) {
    const { shareFile } = await import('$lib/native/export');
    await shareFile(file, gpx, title);
    return true;
  }
  return false;
}

/** The line as it is shown, of a hike's recording its part, as a GPX file under the name given: the share sheet in the app, a download on the website. */
export async function exportLine(line: SavedTrack, name: string, unnamed: string): Promise<void> {
  const file = `${name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || unnamed}.gpx`;
  const gpx = trackGpx({ ...line, name });
  if (await shareOnPhone(file, gpx, name)) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
  a.download = file;
  a.click();
  URL.revokeObjectURL(a.href);
}
