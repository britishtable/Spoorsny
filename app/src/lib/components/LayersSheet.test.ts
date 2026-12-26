import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LayersSheet from './LayersSheet.svelte';
import { ICON_KINDS } from '$lib/map/landmark-icons';
import { layerVisibility, ALL_ON, readStoredVisibility } from '$lib/map/layer-groups';
import { imagery } from '$lib/map/imagery';
import { detail } from '$lib/map/detail';
import { currentRegion, regionById } from '$lib/map/region';
import { terrain3d } from '$lib/map/terrain';

beforeEach(() => {
  layerVisibility.set({ ...ALL_ON });
  imagery.set('map');
  detail.set(0);
  terrain3d.set(false);
  currentRegion.set(regionById('hex-river'));
});

describe('LayersSheet', () => {
  it('lists 3D terrain first, as a switch that follows the map', async () => {
    terrain3d.set(false);
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    const first = screen.getAllByRole('switch')[0] as HTMLInputElement;
    expect(first).toBe(screen.getByRole('switch', { name: '3D terrain' }));
    const style = screen.getByRole('heading', { name: 'Map style' });
    expect(first.compareDocumentPosition(style) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first.checked).toBe(false);
    await fireEvent.click(first);
    expect(get(terrain3d)).toBe(true);
    await fireEvent.click(first);
    expect(get(terrain3d)).toBe(false);
  });

  it("closes on the phone's Back, which then does nothing more, and leaves Back alone once closed or gone", async () => {
    const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
    const { unmount } = render(LayersSheet);
    const button = screen.getByRole('button', { name: 'Layers' });
    expect(back()).toBe(true);
    await fireEvent.click(button);
    expect(back()).toBe(false);
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Done' })).toBeNull());
    expect(document.activeElement).toBe(button);
    expect(back()).toBe(true);
    await fireEvent.click(button);
    unmount();
    expect(back()).toBe(true);
  });

  it('shows 3D as on when the map is already in 3D', async () => {
    terrain3d.set(true);
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    expect((screen.getByRole('switch', { name: '3D terrain' }) as HTMLInputElement).checked).toBe(true);
  });

  it('lets the hiker choose how soon details show, and remembers it', async () => {
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    const slider = screen.getByRole('slider', { name: 'Show details' }) as HTMLInputElement;
    expect(slider.value).toBe('0');
    expect(screen.getByText('Standard')).toBeTruthy();
    await fireEvent.input(slider, { target: { value: '3' } });
    expect(get(detail)).toBe(3);
    expect(localStorage.getItem('kaapspoor.detail')).toBe('3');
    expect(screen.getByText('3 zoom levels sooner')).toBeTruthy();
    expect(slider.getAttribute('aria-valuetext')).toBe('3 zoom levels sooner');
  });

  it('is closed until its button is tapped', async () => {
    render(LayersSheet);
    expect(screen.queryByRole('switch', { name: 'Peaks' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    expect(screen.getByRole('switch', { name: 'Peaks' })).toBeTruthy();
  });

  it('turns a group off', async () => {
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    await fireEvent.click(screen.getByRole('switch', { name: 'Huts' }));
    expect(get(layerVisibility).huts).toBe(false);
    expect(get(layerVisibility).peaks).toBe(true);
  });

  it('explains what each layer shows, in sections', async () => {
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    for (const h of ['Landmarks', 'More landmarks', 'Lines', 'Ground']) expect(screen.getByRole('heading', { name: h })).toBeTruthy();
    expect(screen.getByText(/Dashed: approximate, placed from route descriptions/)).toBeTruthy();
    expect(screen.getByText(/teeth point downhill/)).toBeTruthy();
  });

  it("shows a landmark kind by the icon it has on the map", async () => {
    const { container } = render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    const label = screen.getByRole('switch', { name: 'Huts' }).closest('label')!;
    const svg = label.querySelector('svg.sw');
    expect(svg).toBeTruthy();
    expect(svg!.querySelector('circle')!.getAttribute('fill')).toBe('#b5442c');
    expect(svg!.querySelector('path')!.getAttribute('d')).toBe(ICON_KINDS.hut.path);
    void container;
  });

  it('lists Picnic spots under More landmarks, off until turned on', async () => {
    layerVisibility.set(readStoredVisibility(null));
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    const more = screen.getByRole('heading', { name: 'More landmarks' }).closest('section')!;
    const picnic = within(more).getByRole('switch', { name: 'Picnic spots' }) as HTMLInputElement;
    expect(picnic.checked).toBe(false);
    await fireEvent.click(picnic);
    expect(get(layerVisibility).picnic).toBe(true);
  });

  it('lists History with the main landmarks, on from the start', async () => {
    layerVisibility.set(readStoredVisibility(null));
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    const main = screen.getByRole('heading', { name: 'Landmarks' }).closest('section')!;
    expect((within(main).getByRole('switch', { name: 'History' }) as HTMLInputElement).checked).toBe(true);
  });

  it('closes with Done', async () => {
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('switch', { name: /Peaks/ })).toBeNull();
  });

  it('starts on the drawn map', async () => {
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    expect((screen.getByRole('radio', { name: /^Map/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('asks before streaming online imagery over mobile data', async () => {
    render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    await fireEvent.click(screen.getByRole('radio', { name: /Satellite \(online\)/ }));
    expect(get(imagery)).toBe('map');
    expect(screen.getByText(/uses mobile data/)).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Use online imagery' }));
    expect(get(imagery)).toBe('sat-online');
  });

  it("offers to keep the region's map on the phone, in the app only", async () => {
    const { configureRegionPacks, checkRegionPack } = await import('$lib/map/region-packs');
    const view = render(LayersSheet);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    expect(screen.queryByText('Not downloaded')).toBeNull();
    const nothing = async () => null;
    configureRegionPacks(
      { exists: nothing, size: nothing, readText: nothing, download: async () => '', remove: async () => {}, toUrl: (u) => u, writeText: async () => {}, removeDir: async () => {}, moveDir: async () => {}, listDir: async () => [] },
      { regions: [{ id: 'hex-river', bytes: 56_901_465, version: 'v', files: [] }] }
    );
    await checkRegionPack('hex-river');
    expect(await screen.findByRole('button', { name: 'Download (57 MB)' })).toBeTruthy();
    expect(screen.getByText('Not downloaded')).toBeTruthy();
    view.unmount();
  });
  it('says where to get offline satellite while it cannot be chosen', async () => {
    const { configurePacks } = await import('$lib/map/packs');
    configurePacks({} as never);
    try {
      render(LayersSheet);
      await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
      expect((screen.getByRole('radio', { name: 'Satellite (offline)' }) as HTMLInputElement).disabled).toBe(true);
      expect(screen.getByText('Satellite offline: download it below first.')).toBeTruthy();
    } finally {
      configurePacks(null as never);
    }
  });
});
