import type { RouteInfo } from '../content/types';

export const LETTERS = ['A', 'B', 'C', 'D'];
/** The four lines: a colour, a dash and a letter each, so that no one of them is needed to tell them apart. */
export const STYLES = [
  { color: '#1f55c4', dash: null, svg: '' },
  { color: '#b0126a', dash: [2.6, 1.3], svg: '10 5' },
  { color: '#1b2420', dash: [0.9, 0.9], svg: '3.5 3.5' },
  { color: '#cf5f00', dash: [3.4, 1, 0.9, 1], svg: '13 4 3.5 4' }
] as const;

export const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
export const metres = (m: number) => `${Math.round(m)} m`;
/** "7.4 km there and back": the app's own words for a route it counts twice over. */
export const distanceWords = (r: RouteInfo) => `${km(r.m)}${r.back ? ' there and back' : ''}`;
