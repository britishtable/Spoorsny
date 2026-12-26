import { NATIVE } from '$lib/native/flag';

// The Android app's page, for buying through Google Play. As with /draw, `prerender = false` with
// `strict: false` (svelte.config.js) means the website has no such page: its own sales are another page's.
export const prerender = false;
// On the website's development server, which has every route, it says there is nothing here.
export const load = () => ({ inApp: NATIVE });
