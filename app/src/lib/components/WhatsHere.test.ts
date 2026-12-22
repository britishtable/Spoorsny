import { render, screen, fireEvent, cleanup } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InfoCard from './InfoCard.svelte';
import source from './WhatsHere.svelte?raw';
import { closeCard, showCard, infoCard } from '$lib/map/info-card';
import { whatsHere } from '$lib/map/whats-here';
import type { TapHit } from '$lib/map/tap-pick';

const route: TapHit = { kind: 'route', key: 'route:a', name: 'Skeleton Gorge', layer: 'pins', under: true, fact: '5.6 km, +700 m', data: { routeId: 'a' } };
const garden: TapHit = {
  kind: 'place', key: 'place:1', name: 'Kirstenbosch', layer: 'parks-fill', under: true, fact: 'Botanical garden',
  data: { name: 'Kirstenbosch', kind: 'garden', ha: 5 }
};
const spot: TapHit = { kind: 'waypoint', key: 'wp:1', name: 'Marked spot', layer: 'waypoints-dot', under: false, data: { id: 1 } };

const open = vi.fn();
const texts = () => screen.queryAllByTestId('whats-here-row').map((b) => b.textContent!.replace(/\s+/g, ' ').trim());
const show = async (hits: TapHit[] = [route, garden, spot]) => {
  whatsHere.set({ hits, at: [18.4, -33.9], open });
  await tick();
};

beforeEach(() => {
  closeCard();
  whatsHere.set(null);
  open.mockClear();
});
afterEach(cleanup);

describe("What's here?", () => {
  it('shows nothing until a tap reaches several things', () => {
    render(InfoCard);
    expect(texts()).toEqual([]);
  });

  it('has one button a hit: what it is, its name and one fact', async () => {
    render(InfoCard);
    await show();
    expect(texts()).toEqual(['Route · Skeleton Gorge · 5.6 km, +700 m', 'Garden · Kirstenbosch', 'Marked spot']);
    for (const row of screen.getAllByTestId('whats-here-row')) expect(row.classList).toContain('ks-btn');
  });

  it('says the kind word once: not again at the start or end of a name or fact', async () => {
    render(InfoCard);
    const hit = (kind: TapHit['kind'], key: string, name: string, fact?: string): TapHit =>
      ({ kind, key, name, fact, layer: kind, under: true, data: null });
    await show([
      hit('cliff', 'cliff:1', 'Cliff', 'Cliff: the teeth point downhill'),
      hit('cluster', 'cluster:1', '3 routes'),
      hit('hike-day', 'day:3', 'Day 3'),
      hit('path', 'path:1', 'Contour Path', 'Footpath')
    ]);
    expect(texts()).toEqual(['Cliff · the teeth point downhill', 'Routes · 3', 'Day 3', 'Path · Contour Path · Footpath']);
  });

  it('has rows at least 44 px tall', async () => {
    render(InfoCard);
    await show();
    expect(screen.getAllByTestId('whats-here-row')[0].classList).toContain('row');
    expect(source).toMatch(/\.row\s*\{[^}]*min-height:\s*44px/);
  });

  it('opens the hit of the row picked', async () => {
    render(InfoCard);
    await show();
    await fireEvent.click(screen.getAllByTestId('whats-here-row')[1]);
    expect(open).toHaveBeenCalledWith(garden, [18.4, -33.9]);
  });

  it('gives way to a card, and is there again once the card closes', async () => {
    render(InfoCard);
    await show();
    showCard({ title: 'Kirstenbosch' });
    await tick();
    expect(texts()).toEqual([]);
    closeCard();
    await tick();
    expect(texts()).toHaveLength(3);
  });

  it('is cleared by its own Close', async () => {
    render(InfoCard);
    await show();
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(get(whatsHere)).toBeNull();
    expect(texts()).toEqual([]);
  });

  it("takes the phone's Back: from a card to the list, then away", async () => {
    render(InfoCard);
    await show();
    showCard({ title: 'Kirstenbosch' });
    await tick();
    const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
    expect(back()).toBe(false);
    expect(get(infoCard)).toBeNull();
    expect(get(whatsHere)).not.toBeNull();
    await tick();
    expect(back()).toBe(false);
    expect(get(whatsHere)).toBeNull();
    expect(back()).toBe(true);
  });
});
