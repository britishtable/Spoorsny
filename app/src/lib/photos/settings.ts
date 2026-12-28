import { get, writable, type Writable } from 'svelte/store';
import { NATIVE } from '$lib/native/flag';
import type { Connection } from '$lib/native/connection';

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

/** The phone's connection, loaded in the app only: the website's bundle never carries Capacitor. */
async function phoneConnection(): Promise<Connection> {
  if (NATIVE) return (await import('$lib/native/connection')).connection();
  return 'unknown';
}

/** Calls `then` whenever mayUploadPhotos may answer otherwise: the setting, or in the app the phone's connection, changed. */
export function onMayUploadChange(then: () => void): () => void {
  let over = false;
  let offConnection = () => {};
  if (NATIVE) {
    void import('$lib/native/connection').then(({ onConnectionChange }) => {
      if (!over) offConnection = onConnectionChange(then);
    });
  }
  let first = true;
  const offSetting = photosWifiOnly.subscribe(() => {
    if (first) first = false;
    else then();
  });
  return () => {
    over = true;
    offConnection();
    offSetting();
  };
}

/** False only in the Android app, with Wi-Fi only on, when the phone isn't on Wi-Fi. */
export async function mayUploadPhotos(conn: () => Promise<Connection> = phoneConnection): Promise<boolean> {
  if (!NATIVE || !get(photosWifiOnly)) return true;
  return (await conn()) === 'wifi';
}
