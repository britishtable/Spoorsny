import { writable } from 'svelte/store';

/** Where the player is. `all` is for whoever makes the views: every drawing with its answer on it. */
export type Route = { page: 'home' } | { page: 'how' } | { page: 'daily' } | { page: 'practice'; region: string } | { page: 'all'; region?: string };

function parse(hash: string): Route {
  const [a, b] = hash.replace(/^#\/?/, '').split('/');
  if (a === 'how' || a === 'daily') return { page: a };
  if (a === 'practice' && b) return { page: 'practice', region: b };
  if (a === 'all') return { page: 'all', region: b };
  return { page: 'home' };
}
export const route = writable<Route>(parse(location.hash));
addEventListener('hashchange', () => { route.set(parse(location.hash)); scrollTo(0, 0); });
export const go = (hash: string) => { location.hash = hash; };
