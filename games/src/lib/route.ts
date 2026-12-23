import { writable } from 'svelte/store';

/** Where the player is: the home page, a course's card, a hole of a course, or the daily hole. */
export type Route =
  | { page: 'home' }
  | { page: 'how' }
  | { page: 'course'; course: string }
  | { page: 'play'; course: string; index: number }
  | { page: 'daily' };

function parse(hash: string): Route {
  const [a, b, c] = hash.replace(/^#\/?/, '').split('/');
  if (a === 'how') return { page: 'how' };
  if (a === 'daily') return { page: 'daily' };
  if (a === 'course' && b && c) return { page: 'play', course: b, index: Math.max(0, Number(c) - 1 || 0) };
  if (a === 'course' && b) return { page: 'course', course: b };
  return { page: 'home' };
}
export const route = writable<Route>(parse(location.hash));
addEventListener('hashchange', () => route.set(parse(location.hash)));
export const go = (hash: string) => { location.hash = hash; };
