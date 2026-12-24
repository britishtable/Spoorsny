import { render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PageEmergency from './PageEmergency.svelte';
import { emergencyOpen } from '$lib/map/emergency';
import { currentRegion, regionById } from '$lib/map/region';
import { setSource, stopLive } from '$lib/position/live';

afterEach(() => { emergencyOpen.set(false); stopLive(); vi.unstubAllGlobals(); });

describe('PageEmergency', () => {
  it('renders nothing while closed', () => {
    const { container } = render(PageEmergency);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('off the map, opens the sheet with the live position and the region\'s ways out', async () => {
    currentRegion.set(regionById('hex-river'));
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({
      exits: [{ name: 'Zuurberg parking', lon: 19.28, lat: -33.5 }], shelters: [{ name: 'Perry Refuge', lon: 19.38, lat: -33.49 }]
    })));
    vi.stubGlobal('fetch', fetchMock);
    setSource({ watch: (onFix) => { onFix({ lon: 19.39, lat: -33.49, accuracy: 8, at: Date.now() }); return () => {}; } });
    render(PageEmergency);
    emergencyOpen.set(true);
    const d = await screen.findByRole('dialog', { name: 'Emergency' });
    await waitFor(() => expect(d.textContent).toContain('-33.49000, 19.39000'));
    await waitFor(() => expect(d.textContent).toContain('Perry Refuge'));
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/data\/exits-hex-river\.json$/);
    // This network cannot be read, so the distance stays the straight line, and says it is.
    await waitFor(() => expect(d.textContent).toMatch(/Perry Refuge · \d+ m in a straight line ·/));
  });

  it('off the map and outside every region, the sheet gives the national numbers and fetches no ways out', async () => {
    currentRegion.set(regionById('cape-town'));
    const fetchMock = vi.fn(async (_url: string) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    setSource({ watch: (onFix) => { onFix({ lon: 28.05, lat: -26.2, accuracy: 8, at: Date.now() }); return () => {}; } });
    render(PageEmergency);
    emergencyOpen.set(true);
    const d = await screen.findByRole('dialog', { name: 'Emergency' });
    await waitFor(() => expect(d.textContent).toContain('-26.20000, 28.05000'));
    expect(screen.queryByRole('link', { name: /021 937 0300/ })).toBeNull();
    expect(fetchMock.mock.calls.some((c) => /exits-/.test(String(c[0])))).toBe(false);
  });
});
