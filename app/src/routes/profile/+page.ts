import { NATIVE } from '$lib/native/flag';

// A profile is asked for from the server: the page is one shell that reads who it is for (?id=, or you) once
// it is in the browser. Prerendered on the website, so a link or a reload opens it there too; the native app
// renders it at run time.
export const prerender = !NATIVE;
