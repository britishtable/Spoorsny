import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { SvelteURL } from 'svelte/reactivity';
import { get } from 'svelte/store';
import { emergencyOpen } from '../map/emergency';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';

// The real hike session, with the recorder and live position faked: it is what a restart leaves.
const h = vi.hoisted(() => ({
  stopTrack: vi.fn(async () => {}), goto: vi.fn(async () => {}),
  page: { url: new URL('http://localhost/') },
  track: null as unknown as import('svelte/store').Writable<{ recording: boolean; points: unknown[]; problem: null }>
}));
vi.mock('../track/recorder', async () => {
  const { writable } = await import('svelte/store');
  h.track = writable({ recording: true, points: [], problem: null });
  return { TrackNotReadError: class extends Error {}, trackReady: async () => {}, trackState: h.track, startTrack: vi.fn(async () => {}), stopTrack: h.stopTrack, clearTrack: vi.fn(async () => {}), flushTrack: vi.fn(async () => {}) };
});
vi.mock('../position/live', async () => ({ startLive: () => Symbol('live'), stopLive: () => {}, livePosition: (await import('svelte/store')).readable({ on: false, fix: null, problem: null }) }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('$app/state', () => ({ page: h.page }));

import ActiveHikeBanner from './ActiveHikeBanner.svelte';
import { replaceAll, startHike, setClockForTests, hikes, activeHike, FORGOTTEN_AFTER_MS } from '../journal/store';
import type { Hike } from '../data/types';
import { HIKE_SESSION_KEY, finishAnyHike, hikeSession, restoreHike } from '../hike/session.svelte';
import { pocketAlerts } from '../hike/pocket';
import { RECORDING_KEY, claimRecording, releaseRecording } from '../hike/recording';

/** A hike session saved on the phone, as hiking mode leaves it when Android kills the page. */
const storeSession = (hikeId: string) =>
  localStorage.setItem(HIKE_SESSION_KEY, JSON.stringify({
    hikeId, plan: { source: 'route', routeIds: ['r9'], label: 'R9', shape: 'one-way', coords: [[18.4, -34, 0], [18.4, -33.9, 0]], regionId: 'cape-town' },
    record: true, startedAt: Date.now(), progress: null, items: [], crumbs: [], peek: false, notice: null,
    notices: { shownIds: [], lastNoticeAtWalkedM: null, passed: [] }, lastFixAt: null, startedRecording: true
  }));

const offRoute = (title: string): Hike => ({
  id: 'h1', routeId: null, title, description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false,
  date: '2026-12-21', notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE',
  startedAt: '2026-12-21T08:00:00.000Z', finishedAt: null, updatedAt: '2026-12-21T08:00:00.000Z',
  deleted: false, owner: null, pending: true
});

beforeEach(async () => { const live = get(hikeSession); if (live) await finishAnyHike(live.hikeId, { visibility: 'FRIENDS' }); h.stopTrack.mockClear(); h.page.url = new URL('http://localhost/'); setClockForTests(null); localStorage.clear(); await replaceAll({ hikes: [], routeNotes: [] }); });

describe('ActiveHikeBanner', () => {
  it('going to another page, as by Sign in, closes the sheet over it; the same page moving on does not', async () => {
    const url = new SvelteURL('http://localhost/settings');
    h.page.url = url;
    render(ActiveHikeBanner);
    await startHike('r9');
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    url.search = '?tab=2';
    await new Promise((r) => setTimeout(r));
    expect(screen.getByRole('dialog', { name: 'End this hike?' })).toBeTruthy();
    url.pathname = '/account';
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(get(activeHike)).not.toBeNull();
  });

  it('hidden with no active hike; links to the route when active', async () => {
    render(ActiveHikeBanner);
    expect(screen.queryByText('Hike in progress')).toBeNull();
    await startHike('r9');
    await screen.findByText('Hike in progress');
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toMatch(/\/route\/r9$/);
  });

  it("says the hike's recording is paused, and nothing of one that records or is not the hike's", async () => {
    render(ActiveHikeBanner);
    const hike = await startHike('r9');
    h.track.update((s) => ({ ...s, recording: false }));
    await screen.findByText('Hike in progress');
    expect(screen.queryByText('Recording paused')).toBeNull();
    claimRecording(hike.id);
    expect(await screen.findByText('Recording paused')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End hike' })).toBeTruthy();
    h.track.update((s) => ({ ...s, recording: true }));
    await waitFor(() => expect(screen.queryByText('Recording paused')).toBeNull());
    await releaseRecording(hike.id);
  });

  it("says a hiking mode hike's pocket alerts are paused with its recording", async () => {
    pocketAlerts.set(true);
    const hike = await startHike('r9');
    storeSession(hike.id);
    claimRecording(hike.id);
    h.track.update((s) => ({ ...s, recording: false }));
    render(ActiveHikeBanner);
    expect(await screen.findByRole('link', { name: 'Back to your hike Recording and pocket alerts paused' })).toBeTruthy();
    pocketAlerts.set(false);
    expect(await screen.findByRole('link', { name: 'Back to your hike Recording paused' })).toBeTruthy();
    h.track.update((s) => ({ ...s, recording: true }));
    await releaseRecording(hike.id);
  });

  it('a hike with no route shows its title, or "Untitled hike", and no route link', async () => {
    await replaceAll({ hikes: [offRoute('Kloof walk')], routeNotes: [] });
    const { unmount } = render(ActiveHikeBanner);
    expect(screen.getByText('Hike in progress: Kloof walk')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: 'Emergency' })).toBeTruthy();
    unmount();
    await replaceAll({ hikes: [offRoute('  ')], routeNotes: [] });
    render(ActiveHikeBanner);
    expect(screen.getByText('Hike in progress: Untitled hike')).toBeTruthy();
  });

  it('Finish asks who sees it, then leads to what the hike came to', async () => {
    const hike = await startHike('r9');
    render(ActiveHikeBanner);
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    expect(get(activeHike)).not.toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await vi.waitFor(() => expect(h.goto).toHaveBeenCalledWith(`/hike?id=${hike.id}`));
    expect(get(hikes).get(hike.id)!.visibility).toBe('PRIVATE');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a hike started by mistake is discarded from the banner', async () => {
    const hike = await startHike('r9');
    render(ActiveHikeBanner);
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Discard this hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Discard hike' }));
    await vi.waitFor(() => expect(screen.queryByText('Hike in progress')).toBeNull());
    expect(get(hikes).get(hike.id)!.deleted).toBe(true);
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens the Emergency sheet from the banner', async () => {
    emergencyOpen.set(false);
    await startHike('r9');
    render(ActiveHikeBanner);
    await fireEvent.click(await screen.findByRole('button', { name: 'Emergency' }));
    expect(get(emergencyOpen)).toBe(true);
    emergencyOpen.set(false);
  });

  it('a fresh hike is not asked about', async () => {
    await startHike('r9');
    render(ActiveHikeBanner);
    await screen.findByText('Hike in progress');
    expect(screen.queryByText(/Still on this hike\?/)).toBeNull();
  });

  it('a forgotten hike is asked about, and finishes at the time the hiker gives, never by itself', async () => {
    const started = Date.parse('2026-12-20T06:00:00.000Z');
    setClockForTests(() => new Date(started).toISOString());
    const h = await startHike('r9');
    setClockForTests(() => new Date(started + FORGOTTEN_AFTER_MS + 3600_000).toISOString());
    render(ActiveHikeBanner);
    await screen.findByText(/Still on this hike\?/);
    // Nothing is finished until the hiker says so.
    expect(get(hikes).get(h.id)!.finishedAt).toBeNull();
    const when = screen.getByLabelText('It ended at') as HTMLInputElement;
    const end = new Date(started + 5 * 3600_000);
    const p = (n: number) => String(n).padStart(2, '0');
    when.value = `${end.getFullYear()}-${p(end.getMonth() + 1)}-${p(end.getDate())}T${p(end.getHours())}:${p(end.getMinutes())}`;
    await fireEvent.input(when);
    await fireEvent.click(screen.getByRole('button', { name: 'End the hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await vi.waitFor(() => expect(get(activeHike)).toBeNull());
    expect(get(hikes).get(h.id)!.finishedAt).toBe(end.toISOString());
    await vi.waitFor(() => expect(get(hikes).get(h.id)!.summary).toBeTruthy());
  });

  it("\"I'm still on it\" puts the question away until the same time has passed again", async () => {
    const started = Date.parse('2026-12-20T06:00:00.000Z');
    setClockForTests(() => new Date(started).toISOString());
    await startHike('r9');
    setClockForTests(() => new Date(started + FORGOTTEN_AFTER_MS + 3600_000).toISOString());
    render(ActiveHikeBanner);
    await fireEvent.click(await screen.findByRole('button', { name: "I'm still on it" }));
    expect(screen.queryByText(/Still on this hike\?/)).toBeNull();
    expect(get(activeHike)).not.toBeNull();
  });

  it('the end time the hiker sets stays while the clock moves on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const started = Date.parse('2026-12-20T06:00:00.000Z');
      setClockForTests(() => new Date(started).toISOString());
      const h = await startHike('r9');
      let t = started + FORGOTTEN_AFTER_MS + 3600_000;
      setClockForTests(() => new Date(t).toISOString());
      render(ActiveHikeBanner);
      const when = (await screen.findByLabelText('It ended at')) as HTMLInputElement;
      const end = new Date(started + 2 * 3600_000);
      const p = (n: number) => String(n).padStart(2, '0');
      const value = `${end.getFullYear()}-${p(end.getMonth() + 1)}-${p(end.getDate())}T${p(end.getHours())}:${p(end.getMinutes())}`;
      when.value = value;
      await fireEvent.input(when);
      t += 5 * 60_000;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(when.value).toBe(value);
      await fireEvent.click(screen.getByRole('button', { name: 'End the hike' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      await vi.waitFor(() => expect(get(hikes).get(h.id)!.finishedAt).toBe(end.toISOString()));
      await vi.waitFor(() => expect(get(hikes).get(h.id)!.summary).toBeTruthy());
    } finally {
      vi.useRealTimers();
    }
  });

  it('with a hike session live, it is the way back to the hike', async () => {
    const hike = await startHike('r9');
    storeSession(hike.id);
    expect(restoreHike(hike.id)).toBe(true);
    render(ActiveHikeBanner);
    const back = await screen.findByRole('link', { name: 'Back to your hike' });
    expect(back.getAttribute('href')).toBe(`/?hike=${hike.id}`);
    expect(screen.queryByText('Hike in progress')).toBeNull();
    expect(screen.getByRole('button', { name: 'Emergency' })).toBeTruthy();
  });

  it('after a restart, a session only saved on the phone still leads back into hiking mode', async () => {
    const hike = await startHike('r9');
    storeSession(hike.id);
    render(ActiveHikeBanner);
    const back = await screen.findByRole('link', { name: 'Back to your hike' });
    expect(back.getAttribute('href')).toBe(`/?hike=${hike.id}`);
    expect(get(hikeSession)).toBeNull();
  });

  it("a saved session for some other hike is not this one's way back", async () => {
    await startHike('r9');
    storeSession('another');
    render(ActiveHikeBanner);
    await screen.findByText('Hike in progress');
    expect(screen.queryByRole('link', { name: 'Back to your hike' })).toBeNull();
  });

  it('is not shown on the hike it leads back to', async () => {
    const hike = await startHike('r9');
    storeSession(hike.id);
    restoreHike(hike.id);
    h.page.url = new URL(`http://localhost/?hike=${hike.id}`);
    render(ActiveHikeBanner);
    await Promise.resolve();
    expect(screen.queryByRole('link', { name: 'Back to your hike' })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('finishing a forgotten hike ends its saved session and the recording it started', async () => {
    const started = Date.parse('2026-12-20T06:00:00.000Z');
    setClockForTests(() => new Date(started).toISOString());
    const hike = await startHike('r9');
    storeSession(hike.id);
    localStorage.setItem(RECORDING_KEY, hike.id);
    setClockForTests(() => new Date(started + FORGOTTEN_AFTER_MS + 3600_000).toISOString());
    render(ActiveHikeBanner);
    await fireEvent.click(await screen.findByRole('button', { name: 'End the hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await vi.waitFor(() => expect(localStorage.getItem(HIKE_SESSION_KEY)).toBeNull());
    await vi.waitFor(() => expect(h.stopTrack).toHaveBeenCalled());
    expect(get(hikes).get(hike.id)!.finishedAt).not.toBeNull();
    expect(get(hikeSession)).toBeNull();
    // Summarised from the saved session's plan.
    await vi.waitFor(() => expect(get(hikes).get(hike.id)!.summary?.planned).toBeTruthy());
  });
});
