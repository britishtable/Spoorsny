import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { currentRegion, REGIONS } from './region';
import { clearSelection, setHovered, setSelected } from './selection';
import type { TapHit } from './tap-pick';
import { whatsHere } from './whats-here';

const list = () =>
  whatsHere.set({ hits: [{ kind: 'path', key: 'p', name: 'Smuts Track', layer: 'paths', under: true, data: null } as TapHit], at: [18.4, -33.9], open: () => {} });

beforeEach(() => {
  clearSelection();
  whatsHere.set(null);
});

describe('the list of what a tap reached', () => {
  it('goes when a route is selected from anywhere: its preview takes the panel', () => {
    list();
    setSelected('skeleton-gorge');
    expect(get(whatsHere)).toBeNull();
  });

  it('stays while only the hover changes, or while the same route stays selected', () => {
    setSelected('skeleton-gorge');
    list();
    setHovered('nursery-ravine');
    setSelected('skeleton-gorge');
    expect(get(whatsHere)).not.toBeNull();
  });

  it("goes when the region changes: it was another region's map", () => {
    list();
    const other = REGIONS.find((r) => r.id !== get(currentRegion).id)!;
    currentRegion.set(other);
    expect(get(whatsHere)).toBeNull();
  });
});
