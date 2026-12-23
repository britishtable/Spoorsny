import type { PageLoad } from './$types';

// A hike lives in the journal on the phone, not in the site's files: nothing to prerender, nothing
// to render on a server. The page reads the journal once it is in the browser, offline included.
export const prerender = false;
export const ssr = false;

export const load: PageLoad = ({ params }) => ({ id: params.id });
