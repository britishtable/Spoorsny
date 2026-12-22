import { derived, get, writable, type Readable, type Writable } from 'svelte/store';

/**
 * Larger text: every --ks-text-* token is multiplied by --ks-text-scale (app.css), so turning this
 * on makes all the app's text a quarter bigger. Remembered on the phone.
 *
 * It sits on top of the phone's own font size, which the Android WebView already applies by itself:
 * Chromium's AwSettings sets its text zoom to Configuration.fontScale x 100 unless the app calls
 * setTextZoom(), and neither MainActivity nor Capacitor does. So a large system font never turns
 * this on as well, which would scale the text twice.
 */
export const LARGE_SCALE = 1.25;
const KEY = 'ks-larger-text';
/** The WebView follows the phone's font size on its own (see above). */
const WEBVIEW_APPLIES_SYSTEM_SCALE = true;

/** What the hiker chose wins; otherwise on only for a large system font the WebView would ignore. */
export function initialLargerText(stored: string | null, systemScale: number | null): boolean {
  if (stored !== null) return stored === '1';
  return !WEBVIEW_APPLIES_SYSTEM_SCALE && (systemScale ?? 1) >= 1.3;
}

function initial(): boolean {
  try {
    return initialLargerText(globalThis.localStorage?.getItem(KEY) ?? null, null);
  } catch {
    return false;
  }
}

const chosen = writable<boolean>(initial());

/** Saved only when set, which is the hiker's doing: the default is never stored as their choice. */
export const largerText: Writable<boolean> = {
  subscribe: chosen.subscribe,
  set(on) {
    try {
      globalThis.localStorage?.setItem(KEY, on ? '1' : '0');
    } catch {
      /* not remembered */
    }
    chosen.set(on);
  },
  update(change) {
    largerText.set(change(get(chosen)));
  }
};

export const textScale: Readable<number> = derived(largerText, (on) => (on ? LARGE_SCALE : 1));

/** Keeps --ks-text-scale on <html>, where the tokens are declared, in step with the switch. */
export function followTextScale(root: HTMLElement = document.documentElement): () => void {
  return textScale.subscribe((s) => root.style.setProperty('--ks-text-scale', String(s)));
}

// In the browser the scale goes on as soon as this is loaded, before the layout mounts, so a
// prerendered page does not sit at the usual size and then jump.
if (typeof document !== 'undefined') document.documentElement.style.setProperty('--ks-text-scale', String(get(textScale)));
