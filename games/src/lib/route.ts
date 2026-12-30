import { writable } from 'svelte/store';

/** Where the player is: the home page, a course's card, a hole of a course, or the daily hole. */
export type Route =
  | { page: 'home' }
  | { page: 'how' }
  | { page: 'course'; course: string }
  | { page: 'play'; course: string; index: number }
  | { page: 'daily' }
  | { page: 'weekly' }
  | { page: 'weekplay'; index: number }
  /** A friend's line on a hole, to beat: the hole and their pins, packed (lib/challenge.ts). */
  | { page: 'challenge'; hole: string; pins: string };

function parse(hash: string): Route {
  const [a, b, c] = hash.replace(/^#\/?/, '').split('/');
  if (a === 'how') return { page: 'how' };
  if (a === 'daily') return { page: 'daily' };
  if (a === 'weekly') return b ? { page: 'weekplay', index: Math.max(0, Number(b) - 1 || 0) } : { page: 'weekly' };
  if (a === 'challenge' && b && c) return { page: 'challenge', hole: b, pins: c };
  if (a === 'course' && b && c) return { page: 'play', course: b, index: Math.max(0, Number(c) - 1 || 0) };
  if (a === 'course' && b) return { page: 'course', course: b };
  return { page: 'home' };
}
export const route = writable<Route>(parse(location.hash));
addEventListener('hashchange', () => route.set(parse(location.hash)));
export const go = (hash: string) => { location.hash = hash; };
