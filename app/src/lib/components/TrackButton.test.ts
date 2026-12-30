import { render, screen, fireEvent } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import TrackButton from './TrackButton.svelte';
import { QUIET_MS } from '$lib/tap-again.svelte';
import { HikeNotSavedError } from '$lib/tracks/save-recording';
import { hikes, replaceAll, startHike, viewer } from '$lib/journal/store';

const pt = (lat: number, at: number) => ({ lon: 19.32, lat, at, accuracy: 5 });
const base = { problem: null, onstart: vi.fn(), onstop: vi.fn(), onexport: vi.fn(), onclear: vi.fn() };

describe('TrackButton', () => {
  it('offers to record when off', () => {
    render(TrackButton, { ...base, recording: false, points: [] });
    expect(screen.getByRole('button', { name: 'Record track' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export GPX' })).toBeNull();
  });

  it('shows distance and time while recording, and pauses', async () => {
    const onstop = vi.fn();
    render(TrackButton, { ...base, onstop, recording: true, points: [pt(-33.48, 0), pt(-33.48018, 25 * 60_000)] });
    await fireEvent.click(screen.getByRole('button', { name: 'Pause recording (20 m · 25 min)' }));
    expect(onstop).toHaveBeenCalled();
    expect(screen.getByText('20 m · 25 min')).toBeTruthy();
    expect(screen.getByText('Recording')).toBeTruthy();
  });

  it("during a hike says the hike's time, as the banner does, though a rest records no point", () => {
    render(TrackButton, { ...base, hike: true, startedAt: Date.now() - 65 * 60_000, recording: true, points: [pt(-33.48, 0), pt(-33.48018, 25 * 60_000)] });
    expect(screen.getByText('20 m · 1 h 05')).toBeTruthy();
  });

  it('has the icon of what a tap does: bars to pause, a play triangle to resume', async () => {
    const icon = () => screen.getByRole('button', { name: / recording / }).querySelector('svg')!.getAttribute('data-icon');
    const view = render(TrackButton, { ...base, recording: true, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    expect(icon()).toBe('pause');
    await view.rerender({ recording: false });
    expect(icon()).toBe('play');
    expect(screen.queryByText('Recording')).toBeNull();
  });

  it('paused, says so and offers to resume beside saving, exporting and clearing', async () => {
    const onstart = vi.fn();
    render(TrackButton, { ...base, onstart, onsave: vi.fn(), recording: false, points: [pt(-33.48, 0), pt(-33.48018, 25 * 60_000)] });
    const resume = screen.getByRole('button', { name: 'Resume recording (20 m · 25 min)' });
    expect(resume.textContent).toMatch(/^\s*Paused\s*20 m · 25 min\s*$/);
    for (const name of ['Save', 'Export GPX', 'Clear track']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record track' })).toBeNull();
    await fireEvent.click(resume);
    expect(onstart).toHaveBeenCalledTimes(1);
  });

  it('says why it is not recording, on or off', () => {
    render(TrackButton, { ...base, problem: 'Location is off for Spoorsny.', recording: false, points: [] });
    expect(screen.getByRole('status').textContent).toBe('Location is off for Spoorsny.');
  });

  describe('while the recording is a hike’s', () => {
    const points = [pt(-33.48, 0), pt(-33.48018, 25 * 60_000)];
    const only = (name: string) => {
      expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([name]);
      return screen.getByRole('button', { name });
    };
    it('pauses and resumes, and nothing else', async () => {
      const [onstart, onstop] = [vi.fn(), vi.fn()];
      const view = render(TrackButton, { ...base, onstart, onstop, onsave: vi.fn(), hike: true, recording: true, points });
      await fireEvent.click(only('Pause recording (20 m · 25 min)'));
      expect(onstop).toHaveBeenCalledTimes(1);
      await view.rerender({ recording: false });
      const resume = only('Resume recording (20 m · 25 min)');
      expect(resume.textContent).toMatch(/Paused\s*20 m · 25 min/);
      expect(screen.queryByText(/The GPX file/)).toBeNull();
      await fireEvent.click(resume);
      expect(onstart).toHaveBeenCalledTimes(1);
    });
    it('is paused before the first point too', () => {
      render(TrackButton, { ...base, hike: true, recording: false, points: [] });
      expect(only('Resume recording (0 m · 0 min)').textContent).toContain('Paused');
    });
    it('puts the form for saving away when a hike takes the recording up', async () => {
      const view = render(TrackButton, { ...base, onsave: vi.fn(), recording: false, points });
      await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await view.rerender({ hike: true });
      expect(screen.queryByLabelText('Track name')).toBeNull();
    });
  });

  it('with no line recorded yet, says so and offers nothing to save or export', async () => {
    const [onclear, onstart] = [vi.fn(), vi.fn()];
    const lone = [pt(-33.48, 0), { ...pt(-33.49, 60_000), resumed: true as const }];
    for (const points of [lone.slice(0, 1), lone]) {
      const view = render(TrackButton, { ...base, onclear, onstart, onsave: vi.fn(), recording: false, points });
      expect(screen.getByText('Nothing recorded yet')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Export GPX' })).toBeNull();
      expect(screen.queryByText(/The GPX file/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Clear track' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Resume recording (0 m · 0 min)' })).toBeTruthy();
      view.unmount();
    }
  });

  it('says why a track from before the hike under way is saved on its own', async () => {
    const says = 'This track started before your hike, so it is saved on its own.';
    const view = render(TrackButton, { ...base, onsave: vi.fn(), recording: false, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByText(says)).toBeNull();
    await view.rerender({ older: true });
    expect(screen.getByText(says)).toBeTruthy();
  });

  it('asks twice before clearing, and a double tap is not twice', async () => {
    vi.useFakeTimers();
    const onclear = vi.fn();
    render(TrackButton, { ...base, onclear, recording: false, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    await fireEvent.click(screen.getByRole('button', { name: 'Clear track' }));
    expect(onclear).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Tap again to clear' }));
    expect(onclear).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    await fireEvent.click(screen.getByRole('button', { name: 'Tap again to clear' }));
    expect(onclear).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('exports a GPX', async () => {
    const onexport = vi.fn();
    render(TrackButton, { ...base, onexport, recording: false, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    await fireEvent.click(screen.getByRole('button', { name: 'Export GPX' }));
    expect(onexport).toHaveBeenCalled();
  });

  it('says beside Export GPX that the file is the whole track, ends and times included', () => {
    render(TrackButton, { ...base, recording: false, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    const says = 'The GPX file has the whole track, where it starts and ends included, and its times.';
    expect(screen.getByText(says)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export GPX' }).getAttribute('aria-describedby')).toBe(screen.getByText(says).id);
  });

  it('saves the stopped track under a name the hiker can change', async () => {
    const onsave = vi.fn(async () => {});
    render(TrackButton, { ...base, onsave, recording: false, points: [pt(-33.48, Date.UTC(2026, 11, 17, 8)), pt(-33.48018, Date.UTC(2026, 11, 17, 9))] });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const name = screen.getByLabelText('Track name') as HTMLInputElement;
    expect(name.value).toBe('Track 17 Dec 2026');
    await fireEvent.input(name, { target: { value: 'Morning loop' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
    expect(onsave).toHaveBeenCalledWith({ name: 'Morning loop', asHike: true, visibility: 'FRIENDS', hideEnds: false });
  });

  it('shows share-with and hide-ends only while "Save as a hike" is checked', async () => {
    const onsave = vi.fn(async () => {});
    render(TrackButton, { ...base, onsave, recording: false, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const asHike = screen.getByLabelText('Save as a hike') as HTMLInputElement;
    expect(asHike.checked).toBe(true);
    expect(screen.getByLabelText('Share with')).toBeTruthy();
    expect(screen.getByLabelText('Hide where it starts and ends')).toBeTruthy();
    await fireEvent.click(asHike);
    expect(screen.queryByLabelText('Share with')).toBeNull();
    expect(screen.queryByLabelText('Hide where it starts and ends')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
    expect(onsave).toHaveBeenCalledWith(expect.objectContaining({ asHike: false }));
  });

  it('shares with the account default, and hides the ends only when asked to, wherever it was', async () => {
    const onsave = vi.fn(async () => {});
    const points = [pt(-33.48, 0), pt(-33.48018, 1000)];
    const view = render(TrackButton, { ...base, onsave, recording: false, points, defaultVisibility: 'PUBLIC' });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((screen.getByLabelText('Share with') as HTMLSelectElement).value).toBe('PUBLIC');
    expect([...(screen.getByLabelText('Share with') as HTMLSelectElement).options].map((o) => o.text)).toEqual(['Just me', 'Friends', 'Everyone']);
    const hide = screen.getByLabelText('Hide where it starts and ends') as HTMLInputElement;
    expect(hide.checked).toBe(false);
    // With the ends showing, it says what that gives away.
    const warning = /^Others see exactly where your line starts and ends\./;
    expect(screen.getByText(warning)).toBeTruthy();
    await fireEvent.click(hide);
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.getByText("Others don't see the first and last part of your line, at least 300 m at each end.")).toBeTruthy();
    // Nobody else sees one that is only the hiker's: nothing to hide, nor to say of others.
    await fireEvent.change(screen.getByLabelText('Share with'), { target: { value: 'PRIVATE' } });
    expect(screen.queryByLabelText('Hide where it starts and ends')).toBeNull();
    expect(screen.queryByText(/^Others /)).toBeNull();
    await fireEvent.change(screen.getByLabelText('Share with'), { target: { value: 'FRIENDS' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
    expect(onsave).toHaveBeenCalledWith({ name: 'Track 1 Jan 1970', asHike: true, visibility: 'FRIENDS', hideEnds: true });
    view.unmount();
  });

  describe('saving the line of a hike under way that hides its ends', () => {
    const hide = () => screen.getByLabelText('Hide where it starts and ends') as HTMLInputElement;
    async function open(older = false, onsave = vi.fn(async (_: unknown) => {}), owner: string | null = null) {
      const hike = await startHike(null, undefined, { title: 'Walk' });
      await replaceAll({ hikes: [{ ...get(hikes).get(hike.id)!, hideEnds: true, owner }], routeNotes: [] });
      const points = [pt(-33.48, 1_000_000), pt(-33.481, 1_060_000)];
      render(TrackButton, { ...base, onsave, older, recording: false, points });
      await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      return onsave;
    }
    afterEach(async () => {
      await replaceAll({ hikes: [], routeNotes: [] });
    });

    it('starts on, and left alone is saved so', async () => {
      const onsave = await open();
      expect(hide().checked).toBe(true);
      await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
      expect(onsave.mock.calls[0][0]).toEqual({ name: 'Track 1 Jan 1970', asHike: true, visibility: 'FRIENDS', hideEnds: true });
    });

    it("signed out of that hike's account, the track is a hike of its own: off, and saved so", async () => {
      const onsave = await open(false, undefined, 'u1');
      expect(get(viewer)).toBeNull();
      expect(hide().checked).toBe(false);
      await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
      expect(onsave.mock.calls[0][0]).toMatchObject({ hideEnds: false });
    });

    it('turned off, says that the hiker chose it', async () => {
      const onsave = await open();
      await fireEvent.click(hide());
      await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
      expect(onsave.mock.calls[0][0]).toMatchObject({ hideEnds: false, showEndsChosen: true });
    });

    it('a track from before that hike is a hike of its own: off', async () => {
      const onsave = await open(true);
      expect(hide().checked).toBe(false);
      await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
      expect(onsave.mock.calls[0][0]).toMatchObject({ hideEnds: false });
    });
  });

  it('can back out of saving, and offers no Save while recording or with nothing to save', async () => {
    const onsave = vi.fn(async () => {});
    const view = render(TrackButton, { ...base, onsave, recording: false, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Track name')).toBeNull();
    expect(onsave).not.toHaveBeenCalled();
    await view.rerender({ recording: true });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await view.rerender({ recording: false, points: [] });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('says so when the track could not be saved, and keeps the name form open', async () => {
    const onsave = vi.fn(async () => { throw new Error('disk full'); });
    render(TrackButton, { ...base, onsave, recording: false, points: [pt(-33.48, 0), pt(-33.48018, 1000)] });
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
    expect(await screen.findByText("Couldn't save the track. Try again.")).toBeTruthy();
    expect(screen.getByLabelText('Track name')).toBeTruthy();
  });

  it('says when the hike was not saved, until a new recording starts or the points change', async () => {
    const onsave = vi.fn(async () => { throw new HikeNotSavedError('t1', new Error('disk full')); });
    const onstart = vi.fn();
    const points = [pt(-33.48, 0), pt(-33.48018, 1000)];
    const view = render(TrackButton, { ...base, onsave, onstart, recording: false, points });
    const sayIt = async () => {
      await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Save track' }));
      return screen.findByText("The track is in My tracks, but the hike couldn't be saved. Add it from there.");
    };
    await sayIt();
    expect(screen.queryByLabelText('Track name')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: /^Resume recording/ }));
    expect(onstart).toHaveBeenCalled();
    expect(screen.queryByText(/hike couldn't be saved/)).toBeNull();
    await sayIt();
    await view.rerender({ points: [...points, pt(-33.4803, 2000)] });
    expect(screen.queryByText(/hike couldn't be saved/)).toBeNull();
  });
});
