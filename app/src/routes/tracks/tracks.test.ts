import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({ native: false, goto: vi.fn(), shareFile: vi.fn() }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return h.native; } }));
vi.mock('$lib/native/export', () => ({ shareFile: h.shareFile }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));

import Page from './+page.svelte';
import { addTracks, applyServerTrack, savedTracks, loadTracks, trackRecords } from '$lib/tracks/store';
import { viewer } from '$lib/journal/store';
import { trackRequest } from '$lib/tracks/request';
import { guidance } from '$lib/map/guidance';
import { openedTrack } from '$lib/tracks/opened';
import type { ParsedTrack } from '$lib/tracks/gpx';

const climb: ParsedTrack = {
  name: 'Hex day 2',
  segments: [[[19.3, -33.4, 100, 1_000], [19.3, -33.41, 300, 3_601_000]]],
  marks: []
};
const plan: ParsedTrack = { name: 'Plan', segments: [[[18.4, -33.9, null, null], [18.41, -33.9, null, null]]], marks: [] };
const GPX = `<gpx><trk><name>From a watch</name><trkseg><trkpt lat="-33.9" lon="18.4"/><trkpt lat="-33.91" lon="18.4"/></trkseg></trk></gpx>`;

async function pick(text: string, name = 'walk.gpx') {
  const file = new File([text], name);
  vi.spyOn(file, 'text').mockResolvedValue(text);
  const input = screen.getByLabelText('Import GPX file') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await fireEvent.change(input);
}

beforeEach(async () => {
  h.native = false;
  h.goto.mockReset();
  h.shareFile.mockReset().mockResolvedValue(undefined);
  trackRequest.set(null);
  guidance.set(null);
  await loadTracks();
  viewer.set(null);
  for (const t of get(trackRecords)) await applyServerTrack(t.id, () => null);
  history.replaceState(null, '', '/tracks');
});

describe('My tracks', () => {
  it('says what the page is for when there are no tracks', async () => {
    render(Page);
    await waitFor(() => expect(screen.getByText(/Import a GPX file from a watch or another app/)).toBeTruthy());
    expect(screen.getByLabelText('Import GPX file')).toBeTruthy();
  });

  it('lists tracks with what each is, and a switch for the map', async () => {
    await addTracks([climb], 'imported');
    await addTracks([plan], 'recorded');
    render(Page);
    await waitFor(() => expect(screen.getByText('Hex day 2')).toBeTruthy());
    expect(screen.getByText('Imported · 1.1 km · 200 m up · 1 h 00')).toBeTruthy();
    expect(screen.getByText('Recorded · 923 m')).toBeTruthy();
    const sw = screen.getByRole('switch', { name: 'Show Hex day 2 on the map' }) as HTMLInputElement;
    expect(sw.checked).toBe(true);
    await fireEvent.click(sw);
    await waitFor(() => expect(get(savedTracks).find((t) => t.name === 'Hex day 2')!.visible).toBe(false));
  });

  it('imports a GPX file and opens the new track', async () => {
    render(Page);
    await pick(GPX);
    await waitFor(() => expect(get(savedTracks).map((t) => [t.name, t.source])).toEqual([['From a watch', 'imported']]));
    await waitFor(() => expect((screen.getByLabelText('Track name') as HTMLInputElement).value).toBe('From a watch'));
    // Asked of the map first; here it has none to give.
    expect(await screen.findByText('No heights in this track')).toBeTruthy();
  });

  it('asks the map for the heights of a track that came without any, and shows them', async () => {
    const [t] = await addTracks([plan], 'imported');
    const { giveHeights } = await import('$lib/tracks/store');
    const heights = vi.fn(async (id: string) => {
      const size = 2;
      const data = new Uint8ClampedArray(16);
      [250, 400, 250, 400].forEach((m, i) => { const v = (m + 10000) * 10; data.set([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255], i * 4); });
      await giveHeights(id, async () => ({ size, data }));
    });
    history.replaceState(null, '', `/tracks?id=${t.id}`);
    render(Page, { heights });
    await waitFor(() => expect(screen.getByText('Heights read from the map: the file had none.')).toBeTruthy());
    expect(heights).toHaveBeenCalledWith(t.id);
    expect(screen.getByText(/m up/)).toBeTruthy();
    expect(screen.queryByText('No heights in this track')).toBeNull();
  });

  it('does not ask the map about a track with heights of its own', async () => {
    const [t] = await addTracks([climb], 'imported');
    const heights = vi.fn(async () => {});
    history.replaceState(null, '', `/tracks?id=${t.id}`);
    render(Page, { heights });
    await waitFor(() => expect((screen.getByLabelText('Track name') as HTMLInputElement).value).toBe('Hex day 2'));
    expect(heights).not.toHaveBeenCalled();
  });

  it('says how many it imported when a file holds several, and stays on the list', async () => {
    render(Page);
    await pick(`<gpx><trk><name>A</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk><rte><name>B</name><rtept lat="2" lon="2"/><rtept lat="2.1" lon="2"/></rte></gpx>`);
    await waitFor(() => expect(screen.getByText('Imported 2 tracks.')).toBeTruthy());
    expect(screen.getByText('A')).toBeTruthy();
    expect(screen.getByText('B')).toBeTruthy();
  });

  it('says why a file was refused, and imports nothing', async () => {
    render(Page);
    await pick('<kml/>');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("This isn't a GPX file."));
    expect(get(savedTracks)).toEqual([]);
  });

  it('shows what became of a file opened from another app, even when already on the page', async () => {
    const [t] = await addTracks([plan], 'imported');
    render(Page);
    await screen.findByText('Plan');
    openedTrack.set({ problem: "This isn't a GPX file." });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("This isn't a GPX file."));
    openedTrack.set({ id: t.id });
    await waitFor(() => expect((screen.getByLabelText('Track name') as HTMLInputElement).value).toBe('Plan'));
    expect(get(openedTrack)).toBeNull();
  });

  describe('a track', () => {
    async function open(t: ParsedTrack = climb) {
      const [saved] = await addTracks([t], 'imported');
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${t.name}`) }));
      return saved;
    }

    it('shows its figures and its height profile', async () => {
      await open();
      expect(screen.getByText('Imported · 1.1 km · 200 m up · 1 h 00')).toBeTruthy();
      expect(document.querySelector('svg')).toBeTruthy();
      expect(screen.queryByText('No heights in this track')).toBeNull();
    });

    it('is renamed by editing its name', async () => {
      const t = await open();
      const name = screen.getByLabelText('Track name');
      await fireEvent.change(name, { target: { value: 'Hoare to Perry' } });
      await waitFor(() => expect(get(savedTracks).find((x) => x.id === t.id)!.name).toBe('Hoare to Perry'));
    });

    it('goes to the map and asks it to show the track, turning it on if it was hidden', async () => {
      const t = await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Show on map' }));
      await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
      expect(get(trackRequest)).toEqual({ id: t.id });
      expect(get(savedTracks)[0].visible).toBe(true);
    });

    it('is followed from its start, or in reverse, on the map', async () => {
      const t = await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Follow' }));
      await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
      expect(get(guidance)).toEqual({ kind: 'track', id: t.id, label: 'Hex day 2', reverse: false });
      expect(get(trackRequest)).toEqual({ id: t.id });
      await fireEvent.click(screen.getByRole('button', { name: 'Follow in reverse' }));
      expect(get(guidance)).toMatchObject({ id: t.id, reverse: true });
    });

    it('offers the map for a track in no region, anywhere on the country map', async () => {
      const t = await open({ name: 'Joburg loop', segments: [[[28.0, -26.2, null, null], [28.01, -26.2, null, null]]], marks: [] });
      expect(screen.queryByText(/outside the country Spoorsny maps/)).toBeNull();
      await fireEvent.click(screen.getByRole('button', { name: 'Show on map' }));
      await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
      expect(get(trackRequest)).toEqual({ id: t.id });
    });

    it('says so when a track lies outside the country, and does not offer the map', async () => {
      await open({ name: 'Brandberg', segments: [[[14.5, -21.1, null, null], [14.6, -19.0, null, null]]], marks: [] });
      expect(screen.getByText("This track is outside the country Spoorsny maps, so the map can't show it. It is kept here, and can still be followed and exported.")).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Show on map' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Follow' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Export GPX' })).toBeTruthy();
    });

    it('is deleted only on a second tap, and the list comes back', async () => {
      await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(get(savedTracks)).toHaveLength(1);
      await fireEvent.click(screen.getByRole('button', { name: 'Tap again to delete' }));
      await waitFor(() => expect(get(savedTracks)).toEqual([]));
      expect(screen.getByLabelText('Import GPX file')).toBeTruthy();
    });

    it('saved to an account, signed out: shown, followed and exported, but not renamed or deleted', async () => {
      const t = await open();
      await applyServerTrack(t.id, (c) => c && { ...c, owner: 'u1', uploaded: true, pending: false });
      await waitFor(() => expect(screen.getByText('Sign in to change tracks saved to your account.')).toBeTruthy());
      expect((screen.getByLabelText('Track name') as HTMLInputElement).readOnly).toBe(true);
      expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Follow' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Export GPX' })).toBeTruthy();
    });

    it('exports as a GPX download on the website', async () => {
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      URL.createObjectURL = vi.fn(() => 'blob:x');
      URL.revokeObjectURL = vi.fn();
      await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Export GPX' }));
      expect(click).toHaveBeenCalledOnce();
      click.mockRestore();
    });

    it('exports through the share sheet in the app', async () => {
      h.native = true;
      await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Export GPX' }));
      await waitFor(() => expect(h.shareFile).toHaveBeenCalledOnce());
      expect(h.shareFile.mock.calls[0][0]).toBe('Hex day 2.gpx');
      expect(h.shareFile.mock.calls[0][1]).toContain('<trkpt lat="-33.4" lon="19.3">');
    });

    it('opens straight from a link that names it', async () => {
      const [t] = await addTracks([plan], 'imported');
      history.replaceState(null, '', `/tracks?id=${t.id}`);
      render(Page);
      await waitFor(() => expect((screen.getByLabelText('Track name') as HTMLInputElement).value).toBe('Plan'));
    });
  });
});
