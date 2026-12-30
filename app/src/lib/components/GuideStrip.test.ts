import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GuideStrip from './GuideStrip.svelte';
import { bearingDeg, guidance } from '$lib/map/guidance';

vi.mock('$lib/hike/unsaved-track', async () => {
  const { writable } = await import('svelte/store');
  return { unsavedTrack: writable({ figures: '3.0 km · 40 min', running: false }), saveUnsavedTrack: async () => {}, clearUnsavedTrack: async () => {} };
});
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };

// The strip measures its own height for the purpose chip; jsdom has no ResizeObserver, and
// nothing here depends on a size.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => guidance.set(null));

describe('GuideStrip', () => {
  it('is hidden with nothing to guide to', () => {
    render(GuideStrip, { fix: null, mapBearing: 0 });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says how far and which way to the target', () => {
    guidance.set({ kind: 'point', name: 'Buffelshoekpiek', lon: 19.4054, lat: -33.4806 });
    render(GuideStrip, { fix: { lon: 19.3849, lat: -33.496, accuracy: 8, at: 0 }, mapBearing: 0 });
    const s = screen.getByRole('status');
    expect(s.textContent).toContain('Buffelshoekpiek');
    expect(s.textContent).toContain('2.6 km');
    expect(s.textContent).toMatch(/4\d° true NE/);
  });

  it('turns its arrow with the map', () => {
    guidance.set({ kind: 'point', name: 'X', lon: 19.4, lat: -33.4 });
    render(GuideStrip, { fix: { lon: 19.4, lat: -33.5, accuracy: 8, at: 0 }, mapBearing: 30 });
    expect(screen.getByTestId('guide-arrow').getAttribute('style')).toContain('rotate(-30deg)');
  });

  it('waits for a fix', () => {
    guidance.set({ kind: 'point', name: 'X', lon: 19.4, lat: -33.4 });
    render(GuideStrip, { fix: null, mapBearing: 0 });
    expect(screen.getByRole('status').textContent).toContain('Waiting for your position');
  });

  it('stops', async () => {
    guidance.set({ kind: 'point', name: 'X', lon: 19.4, lat: -33.4 });
    render(GuideStrip, { fix: null, mapBearing: 0 });
    await fireEvent.click(screen.getByRole('button', { name: 'Stop guiding' }));
    expect(get(guidance)).toBeNull();
  });

  it('says when the position it is working from is old', () => {
    guidance.set({ kind: 'point', name: 'X', lon: 19.4, lat: -33.4 });
    render(GuideStrip, { fix: { lon: 19.4, lat: -33.5, accuracy: 8, at: Date.now() - 6 * 60_000 }, mapBearing: 0 });
    expect(screen.getByRole('status').textContent).toContain('position 6 min old');
  });

  it('shows what the route says, and aims its arrow where the route says', () => {
    guidance.set({ kind: 'point', name: 'Perry Refuge', lon: 19.4, lat: -33.4 });
    const fix = { lon: 19.4, lat: -33.5, accuracy: 8, at: Date.now() };
    const aim = { lon: 19.41, lat: -33.49 };
    render(GuideStrip, { fix, mapBearing: 20, facing: null, info: { headline: '6.4 km to walk · +820 m · ~2 h 39', detail: 'straight 11.1 km, 0° true N', aim } });
    const s = screen.getByRole('status');
    expect(s.textContent).toContain('6.4 km to walk');
    expect(s.textContent).toContain('straight 11.1 km');
    const want = bearingDeg(fix, aim) - 20;
    expect(screen.getByTestId('guide-arrow').getAttribute('style')).toContain(`rotate(${want}deg)`);
  });

  it('turns its arrow with the phone when it knows which way the phone faces', () => {
    guidance.set({ kind: 'point', name: 'X', lon: 19.4, lat: -33.4 });
    const fix = { lon: 19.4, lat: -33.5, accuracy: 8, at: Date.now() };
    const aim = { lon: 19.41, lat: -33.49 };
    render(GuideStrip, { fix, mapBearing: 20, facing: 90, info: { headline: 'h', detail: 'd', aim } });
    expect(screen.getByTestId('guide-arrow').getAttribute('style')).toContain(`rotate(${bearingDeg(fix, aim) - 90}deg)`);
  });

  const text = () => screen.getAllByRole('status')[0].textContent!.replace(/\s+/g, ' ');

  it('has a Hiking mode button when the guidance can become a hike, with or without a fix', async () => {
    guidance.set({ kind: 'day', id: 'd2', label: 'Day 2' });
    const hike = vi.fn(async () => "You're already on a hike.");
    render(GuideStrip, { fix: null, mapBearing: 0, info: { hike } });
    await fireEvent.click(screen.getByRole('button', { name: 'Hiking mode' }));
    expect(hike).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(text()).toContain("You're already on a hike."));
  });

  it('says it is getting the map ready while the hike is pending', async () => {
    guidance.set({ kind: 'day', id: 'd2', label: 'Day 2' });
    let done!: (v: null) => void;
    const hike = vi.fn(() => new Promise<null>((resolve) => (done = resolve)));
    render(GuideStrip, { fix: null, mapBearing: 0, info: { hike } });
    const button = screen.getByRole('button', { name: 'Hiking mode' });
    expect(text()).not.toContain('Getting the map ready');
    await fireEvent.click(button);
    expect(text()).toContain('Getting the map ready…');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await fireEvent.click(button);
    expect(hike).toHaveBeenCalledTimes(1);
    done(null);
    await waitFor(() => expect(text()).not.toContain('Getting the map ready'));
    expect(button.getAttribute('aria-busy')).toBe('false');
  });

  it("asks about a track of the hiker's own first, then starts the hike; Cancel goes on guiding", async () => {
    guidance.set({ kind: 'track', id: 't1', label: 'Sunday walk', reverse: false });
    const hike = vi.fn<() => Promise<{ unsaved: true } | null>>(async () => ({ unsaved: true }));
    render(GuideStrip, { fix: null, mapBearing: 0, info: { hike } });
    await fireEvent.click(screen.getByRole('button', { name: 'Hiking mode' }));
    await screen.findByRole('dialog', { name: 'You have an unsaved recording' });
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hike).toHaveBeenCalledTimes(1);
    expect(get(guidance)).not.toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Hiking mode' }));
    await screen.findByRole('dialog');
    hike.mockResolvedValue(null);
    await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(hike).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has no Hiking mode button for Navigate here', () => {
    guidance.set({ kind: 'point', name: 'X', lon: 19.4, lat: -33.4 });
    render(GuideStrip, { fix: null, mapBearing: 0, info: { hike: vi.fn() } });
    expect(screen.queryByRole('button', { name: 'Hiking mode' })).toBeNull();
  });
});
