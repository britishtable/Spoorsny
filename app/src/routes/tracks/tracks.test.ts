import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIET_MS } from '$lib/tap-again.svelte';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({ native: false, goto: vi.fn(), shareFile: vi.fn() }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return h.native; } }));
vi.mock('$lib/native/export', () => ({ shareFile: h.shareFile }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));

import Page from './+page.svelte';
import { addTracks, applyServerTrack, savedTracks, loadTracks, trackRecords } from '$lib/tracks/store';
import { applyServerHike, hikes, logHike, setSummary, viewer } from '$lib/journal/store';
import { buildSummary } from '$lib/hike/summary';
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
  hikes.set(new Map());
  for (const t of get(trackRecords)) await applyServerTrack(t.id, () => null);
  history.replaceState(null, '', '/tracks');
});

describe('My tracks', () => {
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const primaries = () => [...document.querySelectorAll('.ks-btn-primary')].filter((b) => !b.closest('[hidden]'));

  it('with no tracks, says what to do next with one action: Import GPX on the website', async () => {
    const { container } = render(Page);
    await waitFor(() => expect(container.querySelector('.empty p')).toBeTruthy());
    expect(norm(container.querySelector('.empty p')!.textContent)).toBe('No tracks yet. Record a hike or import a GPX file.');
    expect(primaries().map((b) => norm(b.textContent))).toEqual(['Import GPX']);
    // The action opens the file picker; the file input stays there to take the file.
    const input = screen.getByLabelText('Import GPX file') as HTMLInputElement;
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});
    await fireEvent.click(screen.getByRole('button', { name: 'Import GPX' }));
    expect(click).toHaveBeenCalledOnce();
  });

  it('with no tracks in the app, the one action is Record, on the map', async () => {
    h.native = true;
    const { container } = render(Page);
    await waitFor(() => expect(container.querySelector('.empty p')).toBeTruthy());
    expect(norm(container.querySelector('.empty p')!.textContent)).toBe('No tracks yet. Record a hike or import a GPX file.');
    expect(primaries().map((b) => norm(b.textContent))).toEqual(['Record']);
    expect(screen.getByRole('link', { name: 'Record' }).getAttribute('href')).toBe('/');
    // Import is still there, as a plain button.
    expect(screen.getByLabelText('Import GPX file')).toBeTruthy();
  });

  it('with tracks there is no empty line, and Import GPX is the header action', async () => {
    await addTracks([climb], 'imported');
    const { container } = render(Page);
    await waitFor(() => expect(screen.getByText('Hex day 2')).toBeTruthy());
    expect(container.querySelector('.empty')).toBeNull();
    expect(primaries().map((b) => norm(b.textContent))).toEqual(['Import GPX']);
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
      const again = screen.getByRole('button', { name: 'Tap again to delete' });
      // The other half of a double tap is no answer.
      await fireEvent.click(again);
      expect(get(savedTracks)).toHaveLength(1);
      await waitFor(() => expect(again.getAttribute('aria-disabled')).toBe('false'), { timeout: QUIET_MS + 500 });
      await fireEvent.click(again);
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

    describe('says what the exported file has', () => {
      const note = () => norm(document.getElementById(screen.getByRole('button', { name: 'Export GPX' }).getAttribute('aria-describedby')!)?.textContent);

      it('for a track with times', async () => {
        await open();
        expect(note()).toBe('The GPX file has the whole track, where it starts and ends included, and its times.');
      });

      it('for a track with no times, which names none', async () => {
        const [t] = await addTracks([plan], 'imported');
        history.replaceState(null, '', `/tracks?id=${t.id}`);
        render(Page);
        await waitFor(() => screen.getByRole('button', { name: 'Export GPX' }));
        expect(note()).toBe('The GPX file has the whole track, where it starts and ends included.');
      });

      it.each([
        [true, 'The GPX file has the whole track, where it starts and ends included, and its times, even though your hike hides the ends.'],
        [false, 'The GPX file has the whole track, where it starts and ends included, and its times.']
      ])('for the track of a hike with its ends hidden: %s', async (hideEnds, says) => {
        const [t] = await addTracks([climb], 'recorded');
        await logHike({ routeId: null, trackId: t.id, title: 'Hex', date: '2026-12-01', notes: '', description: '', visibility: 'FRIENDS', hideEnds });
        history.replaceState(null, '', `/tracks?id=${t.id}`);
        render(Page);
        await waitFor(() => expect(note()).toBe(says));
      });
    });

    it('opens straight from a link that names it', async () => {
      const [t] = await addTracks([plan], 'imported');
      history.replaceState(null, '', `/tracks?id=${t.id}`);
      render(Page);
      await waitFor(() => expect((screen.getByLabelText('Track name') as HTMLInputElement).value).toBe('Plan'));
    });

    it('used by a hike, says who sees the hike and edits it', async () => {
      const [t] = await addTracks([climb], 'recorded');
      const hike = await logHike({ routeId: null, date: '2026-12-17', notes: '', title: 'Hex day 2', trackId: t.id, visibility: 'FRIENDS', hideEnds: true });
      render(Page);
      expect(await screen.findByText('Hike · Friends')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: /^Hex day 2/ }));
      expect(screen.getByText('Hike · Friends')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Add as a hike' })).toBeNull();
      await fireEvent.click(screen.getByRole('button', { name: 'Edit hike' }));
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Hex day 2');
      expect((screen.getByLabelText('Description') as HTMLTextAreaElement).maxLength).toBe(5000);
      expect((screen.getByLabelText('Hide where it starts and ends') as HTMLInputElement).checked).toBe(true);
      await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Up the kloof' } });
      await fireEvent.input(screen.getByLabelText('Description'), { target: { value: 'Hot day.' } });
      await fireEvent.change(screen.getByLabelText('Share with'), { target: { value: 'PUBLIC' } });
      expect(screen.queryByText(/^Others see exactly where/)).toBeNull();
      await fireEvent.click(screen.getByLabelText('Hide where it starts and ends'));
      expect(screen.getByText(/^Others see exactly where your line starts and ends\./)).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      await waitFor(() => expect(get(hikes).get(hike.id)).toMatchObject({
        title: 'Up the kloof', description: 'Hot day.', visibility: 'PUBLIC', hideEnds: false, trackId: t.id
      }));
      expect(await screen.findByText('Hike · Everyone')).toBeTruthy();
      await waitFor(() => expect(screen.queryByLabelText('Title')).toBeNull());
    });

    it('its hike keeps ends hidden on another phone while it is edited, and says so when the other hikes hide the place', async () => {
      const [t, u] = await addTracks([climb, { ...climb, name: 'Hex day 3' }], 'recorded');
      const hike = await logHike({ routeId: null, date: '2026-12-17', notes: '', title: 'Hex day 2', trackId: t.id, visibility: 'FRIENDS' });
      await logHike({ routeId: null, date: '2026-12-18', notes: '', title: 'Hex day 3', trackId: u.id, visibility: 'FRIENDS', hideEnds: true });
      const hide = () => screen.queryByLabelText('Hide where it starts and ends') as HTMLInputElement | null;
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Hex day 2/ }));
      await fireEvent.click(screen.getByRole('button', { name: 'Edit hike' }));
      expect(hide()!.checked).toBe(false);
      expect(screen.getByText(/Your other hikes hide this place\. This one will show it\./)).toBeTruthy();
      await fireEvent.change(screen.getByLabelText('Share with'), { target: { value: 'PRIVATE' } });
      expect(hide()).toBeNull();
      expect(screen.queryByText(/^Others see exactly/)).toBeNull();
      await fireEvent.change(screen.getByLabelText('Share with'), { target: { value: 'FRIENDS' } });
      await applyServerHike({ ...get(hikes).get(hike.id)!, hideEnds: true });
      await waitFor(() => expect(hide()!.checked).toBe(true));
      await fireEvent.input(screen.getByLabelText('Description'), { target: { value: 'Hot day.' } });
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      await waitFor(() => expect(get(hikes).get(hike.id)).toMatchObject({ description: 'Hot day.', hideEnds: true }));
    });

    it('its hike can show the route first, and only a change is saved', async () => {
      const [t] = await addTracks([climb], 'recorded');
      const hike = await logHike({ routeId: null, date: '2026-12-17', notes: '', title: 'Hex day 2', trackId: t.id, visibility: 'FRIENDS' });
      const lead = () => screen.queryByRole('switch', { name: 'Show the route first' }) as HTMLInputElement | null;
      const save = async () => {
        await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
        await waitFor(() => expect(screen.queryByLabelText('Title')).toBeNull());
      };
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Hex day 2/ }));
      await fireEvent.click(screen.getByRole('button', { name: 'Edit hike' }));
      expect(lead()!.checked).toBe(false);
      expect(screen.getByText('Friends see the map before your photos.')).toBeTruthy();
      await save();
      // Untouched, it says nothing of it: another phone may have turned it on.
      expect(get(hikes).get(hike.id)).not.toHaveProperty('routeFirst');
      await fireEvent.click(screen.getByRole('button', { name: 'Edit hike' }));
      await fireEvent.change(screen.getByLabelText('Share with'), { target: { value: 'PRIVATE' } });
      expect(lead()).toBeNull();
      await fireEvent.change(screen.getByLabelText('Share with'), { target: { value: 'FRIENDS' } });
      await fireEvent.click(lead()!);
      await save();
      expect(get(hikes).get(hike.id)).toMatchObject({ routeFirst: true, visibility: 'FRIENDS' });
      await fireEvent.click(screen.getByRole('button', { name: 'Edit hike' }));
      expect(lead()!.checked).toBe(true);
      await fireEvent.click(lead()!);
      await save();
      expect(get(hikes).get(hike.id)!.routeFirst).toBe(false);
    });

    it('with no hike, is added as one from a form filled in from the track', async () => {
      const t = await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Add as a hike' }));
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Hex day 2');
      expect((screen.getByLabelText('Share with') as HTMLSelectElement).value).toBe('FRIENDS');
      expect([...(screen.getByLabelText('Share with') as HTMLSelectElement).options].map((o) => o.text)).toEqual(['Just me', 'Friends', 'Everyone']);
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      await waitFor(() => expect([...get(hikes).values()]).toHaveLength(1));
      expect([...get(hikes).values()][0]).toMatchObject({
        routeId: null, title: 'Hex day 2', trackId: t.id, visibility: 'FRIENDS', hideEnds: false,
        date: '1970-01-01', startedAt: new Date(1_000).toISOString(), finishedAt: new Date(3_601_000).toISOString()
      });
      expect(await screen.findByText('Hike · Friends')).toBeTruthy();
    });

    it('used by a hike, asks before deleting, and the hike keeps everything but the line', async () => {
      const [t] = await addTracks([climb], 'recorded');
      const hike = await logHike({ routeId: 'r1', date: '2026-12-17', notes: 'n', title: '', trackId: t.id, visibility: 'FRIENDS' });
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Hex day 2/ }));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(screen.getByText('This also removes the line from your hike. Delete the track?')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByText('This also removes the line from your hike. Delete the track?')).toBeNull();
      expect(get(savedTracks)).toHaveLength(1);
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete the track' }));
      await waitFor(() => expect(get(savedTracks)).toEqual([]));
      expect(get(hikes).get(hike.id)).toMatchObject({ routeId: 'r1', notes: 'n', date: '2026-12-17', trackId: null, deleted: false });
    });

    it('used by a hike with nothing else to name it, gives the hike its name when deleted', async () => {
      const [t] = await addTracks([climb], 'recorded');
      const hike = await logHike({ routeId: null, date: null, notes: '', title: '', trackId: t.id });
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Hex day 2/ }));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete the track' }));
      await waitFor(() => expect(get(hikes).get(hike.id)).toMatchObject({ title: 'Hex day 2', trackId: null }));
    });

    it('still waiting for its points, says so and offers nothing that needs them', async () => {
      const [t] = await addTracks([climb], 'imported');
      await applyServerTrack(t.id, (c) => c && { ...c, segments: [], needsFile: true });
      render(Page);
      expect(await screen.findByText('Downloading…')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: /^Hex day 2/ }));
      expect(screen.getByText('Downloading…')).toBeTruthy();
      expect(screen.queryByText(/Imported ·/)).toBeNull();
      for (const name of ['Show on map', 'Follow', 'Follow in reverse', 'Export GPX']) {
        expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
      }
    });

    it('saved to an account, signed out: no hike to add or edit', async () => {
      const [t] = await addTracks([climb], 'recorded');
      const [u] = await addTracks([plan], 'recorded');
      await logHike({ routeId: null, date: null, notes: '', title: 'x', trackId: t.id, visibility: 'FRIENDS' });
      for (const id of [t.id, u.id]) await applyServerTrack(id, (c) => c && { ...c, owner: 'u1', uploaded: true, pending: false });
      const [hk] = [...get(hikes).values()];
      hikes.set(new Map([[hk.id, { ...hk, owner: 'u1' }]]));
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Hex day 2/ }));
      expect(screen.getByText('Hike · Friends')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Edit hike' })).toBeNull();
      await fireEvent.click(screen.getByRole('button', { name: '‹ All tracks' }));
      await fireEvent.click(await screen.findByRole('button', { name: /^Plan/ }));
      expect(screen.queryByRole('button', { name: 'Add as a hike' })).toBeNull();
    });

    it('on this device but used by a hike saved to an account, signed out: no Delete, and both stay', async () => {
      const [t] = await addTracks([climb], 'recorded');
      await logHike({ routeId: 'r1', date: null, notes: '', title: '', trackId: t.id });
      const [hk] = [...get(hikes).values()];
      hikes.set(new Map([[hk.id, { ...hk, owner: 'u1' }]]));
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Hex day 2/ }));
      expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
      expect(screen.getByText('Sign in to change tracks saved to your account.')).toBeTruthy();
      expect(get(savedTracks)).toHaveLength(1);
      expect(get(hikes).get(hk.id)!.trackId).toBe(t.id);
    });

    it('used by a hike that cannot be changed, deletes nothing', async () => {
      const [t] = await addTracks([climb], 'recorded');
      const hike = await logHike({ routeId: 'r1', date: null, notes: '', title: '', trackId: t.id });
      const journal = await import('$lib/journal/store');
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Hex day 2/ }));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      const boom = vi.spyOn(journal, 'updateHike').mockRejectedValue(new Error('disk full'));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete the track' }));
      expect(await screen.findByText("Couldn't delete the track. Try again.")).toBeTruthy();
      expect(get(savedTracks)).toHaveLength(1);
      expect(get(hikes).get(hike.id)!.trackId).toBe(t.id);
      boom.mockRestore();
    });
  });

  describe("a hike's summary", () => {
    const T0 = Date.UTC(2026, 11, 21, 6);
    // About 5.6 km north in an hour; the first and last 300 m are its ends.
    const walk: ParsedTrack = {
      name: 'Kloof walk', marks: [],
      segments: [Array.from({ length: 41 }, (_, i): [number, number, number, number] => [18.4, -33.95 + i * 0.00125, 100 + i * 5, T0 + i * 90_000])]
    };
    const first: [number, number] = [18.4, -33.95];
    const passed = [
      { name: 'Gate', kind: 'gate', at: T0 + 90_000 },
      { name: 'Breakfast Rock', kind: 'peak', at: T0 + 20 * 90_000 }
    ];
    async function hikeOn(hideEnds: boolean, summary: boolean) {
      const [t] = await addTracks([walk], 'recorded');
      const hk = await logHike({ routeId: null, date: '2026-12-21', notes: '', title: 'Kloof walk', trackId: t.id, hideEnds, visibility: 'FRIENDS' });
      if (summary) {
        const s = buildSummary({
          plan: null, track: { segments: walk.segments }, hideEnds, startedAt: T0, finishedAt: T0 + 3_600_000,
          passes: passed.map((p, i) => ({ ...p, id: String(i), alongM: i ? 2780 : 139 }))
        });
        await setSummary(hk.id, s);
      }
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Kloof walk/ }));
      return { t, hk };
    }
    const summaryOf = (id: string) => get(hikes).get(id)!.summary!;
    async function setHide(on: boolean) {
      await fireEvent.click(screen.getByRole('button', { name: 'Edit hike' }));
      const box = screen.getByLabelText('Hide where it starts and ends') as HTMLInputElement;
      if (box.checked !== on) await fireEvent.click(box);
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    }

    it('with one, links to it', async () => {
      const { hk } = await hikeOn(false, true);
      expect(screen.getByRole('link', { name: 'Summary' }).getAttribute('href')).toBe(`/hike?id=${hk.id}`);
      expect(screen.queryByRole('button', { name: 'Make a summary' })).toBeNull();
    });

    it('with none, makes one from the track, and then links to it', async () => {
      const { hk } = await hikeOn(true, false);
      expect(screen.queryByRole('link', { name: 'Summary' })).toBeNull();
      await fireEvent.click(screen.getByRole('button', { name: 'Make a summary' }));
      await waitFor(() => expect(get(hikes).get(hk.id)!.summary).toBeTruthy());
      expect(summaryOf(hk.id).shape.flat()).not.toContainEqual(first);
      expect(await screen.findByRole('link', { name: 'Summary' })).toBeTruthy();
    });

    it('hiding the ends takes them out of it, and the time of a place near one', async () => {
      const { hk } = await hikeOn(false, true);
      expect(summaryOf(hk.id).shape.flat()).toContainEqual(first);
      await setHide(true);
      await waitFor(() => expect(summaryOf(hk.id).shape.flat()).not.toContainEqual(first));
      expect(summaryOf(hk.id).passed.map((p) => p.at)).toEqual([null, passed[1].at]);
      await waitFor(() => expect(get(hikes).get(hk.id)!.hideEnds).toBe(true));
    });

    it('showing the ends again puts the line back, but not a time once hidden', async () => {
      const { hk } = await hikeOn(true, true);
      expect(summaryOf(hk.id).passed.map((p) => p.at)).toEqual([null, passed[1].at]);
      await setHide(false);
      await waitFor(() => expect(summaryOf(hk.id).shape.flat()).toContainEqual(first));
      expect(summaryOf(hk.id).passed.map((p) => p.at)).toEqual([null, passed[1].at]);
    });

    it('hiding the ends: if the summary cannot be saved, the hike is not saved hidden with its ends shown', async () => {
      const { hk } = await hikeOn(false, true);
      const journal = await import('$lib/journal/store');
      const boom = vi.spyOn(journal, 'setSummary').mockRejectedValue(new Error('disk full'));
      await setHide(true);
      expect(await screen.findByText("Couldn't save the hike. Try again.")).toBeTruthy();
      const stored = get(hikes).get(hk.id)!;
      expect(stored.hideEnds && stored.summary!.shape.flat().some((p) => p[0] === first[0] && p[1] === first[1])).toBe(false);
      expect(stored.hideEnds).toBe(false);
      boom.mockRestore();
    });

    it('a track with too few points to summarise offers no summary to make', async () => {
      const [t] = await addTracks([{ name: 'Blip', marks: [], segments: [[[18.4, -33.95, 100, T0]]] }], 'recorded');
      await logHike({ routeId: null, date: '2026-12-21', notes: '', title: 'Blip', trackId: t.id, visibility: 'FRIENDS' });
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: /^Blip/ }));
      expect(screen.getByText('Hike · Friends')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Make a summary' })).toBeNull();
    });

    it('hiding the ends of a track not on this device yet clears the line and every time', async () => {
      const { t, hk } = await hikeOn(false, true);
      await fireEvent.click(screen.getByRole('button', { name: '‹ All tracks' }));
      await applyServerTrack(t.id, (x) => (x ? { ...x, segments: [], needsFile: true } : x));
      await fireEvent.click(await screen.findByRole('button', { name: /^Kloof walk/ }));
      await setHide(true);
      await waitFor(() => expect(summaryOf(hk.id).shape).toEqual([]));
      expect(summaryOf(hk.id)).toMatchObject({ profile: null, routeLine: null });
      expect(summaryOf(hk.id).passed.map((p) => p.at)).toEqual([null, null]);
    });
  });
});

describe('photos on a track\'s hike', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  it('a track with a hike shows Photos; one without a hike does not', async () => {
    const [t] = await addTracks([climb], 'recorded');
    const [lone] = await addTracks([plan], 'imported');
    await logHike({ routeId: null, date: '2026-12-17', notes: '', title: 'Hex day 2', trackId: t.id });
    history.replaceState(null, '', `/tracks?id=${t.id}`);
    const { unmount } = render(Page);
    expect(await screen.findByRole('heading', { name: 'Photos' })).toBeTruthy();
    expect(screen.getByLabelText('Add photos')).toBeTruthy();
    unmount();
    history.replaceState(null, '', `/tracks?id=${lone.id}`);
    render(Page);
    await waitFor(() => expect((screen.getByLabelText('Track name') as HTMLInputElement).value).toBe('Plan'));
    expect(screen.queryByRole('heading', { name: 'Photos' })).toBeNull();
  });

  it('?photo=<id> opens the viewer on that photo', async () => {
    const photos = await import('$lib/photos/store');
    const [t] = await addTracks([climb], 'recorded');
    const hike = await logHike({ routeId: null, date: '2026-12-17', notes: '', title: 'Hex day 2', trackId: t.id });
    const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
    const ready = { full: jpeg, thumb: jpeg, width: 4, height: 3, place: null };
    await photos.addPhoto(hike.id, { ...ready, takenAt: '2026-12-17T06:00:00.000Z' }, null);
    const second = await photos.addPhoto(hike.id, { ...ready, takenAt: '2026-12-17T07:00:00.000Z' }, null);
    history.replaceState(null, '', `/tracks?id=${t.id}&photo=${second.id}`);
    render(Page);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Photo 2 of 2')).toBeTruthy();
  });
});
