import { derived } from 'svelte/store';
import { viewer } from '$lib/journal/store';
import { NATIVE } from '$lib/native/flag';
import { photoRecords } from './store';

/** How many of the signed-in viewer's photos (or unowned ones) wait for their files to go up. One held at a limit does not wait for this page. */
const waitingToUpload = derived([photoRecords, viewer], ([$p, $v]) =>
  // Signed out, nothing uploads: the photos wait for an account, not for this page.
  $v === null ? 0 : $p.filter((p) => !p.deleted && p.pending && !p.uploaded && !p.held && (p.owner === null || p.owner === $v)).length,
);

/**
 * On the website, photos go up only while the page is open: warn before it's closed while any wait.
 * The handler is there only while the count is above zero. Does nothing in the app. Returns a teardown.
 */
export function guardPhotoUploads(): () => void {
  if (NATIVE) return () => {};
  const block = (e: BeforeUnloadEvent) => {
    e.preventDefault();
  };
  let on = false;
  const off = waitingToUpload.subscribe((n) => {
    if (n > 0 && !on) window.addEventListener('beforeunload', block);
    if (n === 0 && on) window.removeEventListener('beforeunload', block);
    on = n > 0;
  });
  return () => {
    off();
    if (on) window.removeEventListener('beforeunload', block);
    on = false;
  };
}
