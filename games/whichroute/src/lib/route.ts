import { writable } from 'svelte/store';

/** Where the player is: home, how to play, today's round, its result, or practising a region. */
export type Route = { page: 'home' | 'how' | 'daily' | 'result' } | { page: 'practice'; region: string };
function parse(hash: string): Route {
  const [a, b] = hash.replace(/^#\/?/, '').split('/');
  if (a === 'how' || a === 'daily' || a === 'result') return { page: a };
  if (a === 'practice' && b) return { page: 'practice', region: b };
  return { page: 'home' };
}
export const route = writable<Route>(parse(location.hash));
addEventListener('hashchange', () => { route.set(parse(location.hash)); scrollTo(0, 0); });
export const go = (hash: string) => { location.hash = hash; };
