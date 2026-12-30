import { writable } from 'svelte/store';

/**
 * A saved track the map has been asked to show ("Show on map" on a hike's or a route's page). MapView frames it,
 * switching region when the track lies in one, then clears the request. With `ids`, several at once (the
 * Hikes list's "Show these on the map"): framed together, with no card.
 */
export const trackRequest = writable<{ id: string } | { ids: string[] } | null>(null);
