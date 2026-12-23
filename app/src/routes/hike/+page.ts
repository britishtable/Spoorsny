import { NATIVE } from '$lib/native/flag';

// A hike lives in the journal on the phone, not in the site's files: the page is one shell that
// reads the hike named by ?id= once it is in the browser, offline included. Prerendered on the
// website, so a link or a reload opens it there too; the native app renders it at run time.
export const prerender = !NATIVE;
