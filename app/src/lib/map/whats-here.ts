import { writable } from 'svelte/store';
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
