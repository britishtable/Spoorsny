import { writable } from 'svelte/store';
import { currentRegion } from '$lib/map/region';
import { selection } from '$lib/map/selection';
import type { TapHit } from '$lib/map/tap-pick';

/**
 * The short list a tap opens when it reaches several things. It is shown in the panel whenever no
 * card is: a card picked from it sits in its place, and closing that card shows the list again.
 */
export interface WhatsHere {
  hits: TapHit[];
  at: [number, number];
  /** Opens a picked row, set by whoever made the list (cardsOn). */
  open: (hit: TapHit, at: [number, number]) => void;
}

export const whatsHere = writable<WhatsHere | null>(null);

// A list is about one tap on one map. A route selected from anywhere (the list, search, a pin) takes
// the panel for its preview, and a region switch takes the map it was on: either way the list goes.
// A new tap, and a card opened from elsewhere, put it away too (cards.ts).
let selected: string | null = null;
selection.subscribe(({ selectedId }) => {
  if (selectedId !== selected && selectedId !== null) whatsHere.set(null);
  selected = selectedId;
});
let region: string | null = null;
currentRegion.subscribe(({ id }) => {
  if (region !== null && id !== region) whatsHere.set(null);
  region = id;
});
