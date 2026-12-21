import { get, writable, type Writable } from 'svelte/store';
import { NATIVE } from '$lib/native/flag';
import { connection, type Connection } from '$lib/native/connection';

const KEY = 'spoorsny.photosWifiOnly';

function stored(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    return false;
  }
}

/** "Upload photos on Wi-Fi only": the Android app's setting, off by default. Holds back photos only. */
export const photosWifiOnly: Writable<boolean> = writable(stored());
photosWifiOnly.subscribe((on) => {
  try {
    if (on || localStorage.getItem(KEY) !== null) localStorage.setItem(KEY, String(on));
  } catch {
    /* unavailable: the setting lasts until the app closes */
  }
});

/** False only in the Android app, with Wi-Fi only on, when the phone isn't on Wi-Fi. */
export async function mayUploadPhotos(conn: () => Promise<Connection> = connection): Promise<boolean> {
  if (!NATIVE || !get(photosWifiOnly)) return true;
  return (await conn()) === 'wifi';
}
