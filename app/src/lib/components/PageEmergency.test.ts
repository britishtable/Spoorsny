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
  });
});
