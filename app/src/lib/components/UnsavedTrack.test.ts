import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  track: null as unknown as import('svelte/store').Writable<{ figures: string; running: boolean } | null>,
  save: vi.fn(async () => {}), clear: vi.fn(async () => {})
}));
vi.mock('$lib/hike/unsaved-track', async () => {
  const { writable } = await import('svelte/store');
  h.track = writable(null);
  return { unsavedTrack: h.track, saveUnsavedTrack: h.save, clearUnsavedTrack: h.clear };
});
import { HikeNotSavedError } from '$lib/tracks/save-recording';
import { QUIET_MS, RESET_MS } from '$lib/tap-again.svelte';
import UnsavedTrack from './UnsavedTrack.svelte';

const show = (running = false) => {
  h.track.set({ figures: '6.2 km · 3 h 10', running });
  const [onready, oncancel] = [vi.fn(), vi.fn()];
  render(UnsavedTrack, { onready, oncancel });
  return { onready, oncancel };
};
const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => { h.save.mockReset().mockResolvedValue(); h.clear.mockReset().mockResolvedValue(); });

describe('UnsavedTrack', () => {
  it('asks about a paused track by its figures, and saves it before going on', async () => {
    const { onready } = show();
    expect(screen.getByRole('dialog', { name: 'You have an unsaved recording' }).textContent).toContain('6.2 km · 3 h 10. Save it as a hike, or clear it?');
    await tap('Save');
    await waitFor(() => expect(onready).toHaveBeenCalledTimes(1));
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.clear).not.toHaveBeenCalled();
  });
  it('says a running one is being recorded and stops when answered', () => {
    show(true);
    expect(screen.getByRole('dialog', { name: "You're already recording" }).textContent)
      .toContain('6.2 km · 3 h 10 so far. Stop it and save it as a hike, or clear it?');
  });
  it('clears only on a second tap, which a double tap is not, asked for a few seconds', async () => {
    vi.useFakeTimers();
    const { onready } = show();
    await tap('Clear');
    await tap('Tap again to clear');
    expect(h.clear).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RESET_MS);
    await tap('Clear');
    expect(h.clear).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    await tap('Tap again to clear');
    vi.useRealTimers();
    await waitFor(() => expect(onready).toHaveBeenCalledTimes(1));
    expect(h.clear).toHaveBeenCalledTimes(1);
  });
  it('asked in the middle of a hike, says it is the recording that has not started', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    h.save.mockRejectedValueOnce(new Error('disk full'));
    h.track.set({ figures: '6.2 km · 3 h 10', running: false });
    render(UnsavedTrack, { onready: vi.fn(), oncancel: vi.fn(), underWay: true });
    await tap('Save');
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save it, so recording hasn't started. Try again.");
  });
  it('kept, but with its hike not saved, says so before going on', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    h.save.mockRejectedValueOnce(new HikeNotSavedError('t1', new Error('disk full')));
    const { onready } = show();
    await tap('Save');
    expect((await screen.findByRole('alert')).textContent)
      .toBe("What you recorded is kept, but its hike couldn't be saved yet. It will show in Hikes later, for only you to see.");
    expect(onready).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    await tap('Start the hike');
    expect(onready).toHaveBeenCalledTimes(1);
  });
  it('Cancel changes nothing', async () => {
    const { onready, oncancel } = show();
    await tap('Cancel');
    expect(oncancel).toHaveBeenCalledTimes(1);
    expect(onready).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it('that could not be saved says the hike has not started, and can be tried again', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    h.save.mockRejectedValueOnce(new Error('disk full'));
    const { onready } = show();
    await tap('Save');
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save it, so the hike hasn't started. Try again.");
    expect(onready).not.toHaveBeenCalled();
    await tap('Save');
    await waitFor(() => expect(onready).toHaveBeenCalledTimes(1));
  });
});
