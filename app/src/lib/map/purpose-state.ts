import { writable, type Readable } from 'svelte/store';
import { FULL_RANGE, type PurposeState } from '$lib/data/purposes';

// Set only from the page address (the home page's browser-only effect), so a purpose lives
// exactly as long as its address: never stored, so opening the app is always the open map.
const state = writable<PurposeState>({ id: null, grades: FULL_RANGE });

// Read-only for consumers, as with areaState: the address is the one way to change it.
export const purposeState: Readable<PurposeState> = { subscribe: state.subscribe };

const sameKinds = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((k, i) => k === b[i]);

const sameRange = (a?: PurposeState['lengths'], b?: PurposeState['lengths']) => a?.lo === b?.lo && a?.hi === b?.hi;

export function setPurposeState(p: PurposeState): void {
  state.update((s) =>
    s.id === p.id && sameRange(s.grades, p.grades) && sameKinds(s.hidden, p.hidden) && sameRange(s.lengths, p.lengths) ? s : p
  );
}

/** Back to Everything: the home page calls this as it goes, so no purpose waits in the store for its next render. */
export function resetPurposeState(): void {
  state.set({ id: null, grades: FULL_RANGE });
}
