import { render, screen, fireEvent } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { emergencyOpen } from '../map/emergency';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({
  session: null as unknown as import('svelte/store').Writable<{ hikeId: string } | null>,
  finishAnyHike: vi.fn(async (_id: string) => ({ passed: [] })),
  page: { url: new URL('http://localhost/') }
}));
vi.mock('../hike/session.svelte', async () => {
  const { writable } = await import('svelte/store');
  h.session = writable(null);
  return { hikeSession: h.session, finishAnyHike: h.finishAnyHike };
});
vi.mock('$app/state', () => ({ page: h.page }));

import ActiveHikeBanner from './ActiveHikeBanner.svelte';
import { replaceAll, startHike, setClockForTests, hikes, activeHike, FORGOTTEN_AFTER_MS } from '../journal/store';
import type { Hike } from '../data/types';

const offRoute = (title: string): Hike => ({
  id: 'h1', routeId: null, title, description: '', hideEnds: false, trackId: 't1',
  date: '2026-12-21', notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE',
  startedAt: '2026-12-21T08:00:00.000Z', finishedAt: null, updatedAt: '2026-12-21T08:00:00.000Z',
  deleted: false, owner: null, pending: true
});

beforeEach(async () => { h.session.set(null); h.finishAnyHike.mockClear(); h.page.url = new URL('http://localhost/'); setClockForTests(null); localStorage.clear(); await replaceAll({ hikes: [], routeNotes: [] }); });

describe('ActiveHikeBanner', () => {
  it('hidden with no active hike; links to the route when active', async () => {
    render(ActiveHikeBanner);
    expect(screen.queryByText('Hike in progress')).toBeNull();
    await startHike('r9');
    await screen.findByText('Hike in progress');
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toMatch(/\/route\/r9$/);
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
    await fireEvent.click(screen.getByRole('button', { name: 'Finish the hike' }));
    await vi.waitFor(() => expect(get(activeHike)).toBeNull());
    expect(get(hikes).get(h.id)!.finishedAt).toBe(end.toISOString());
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
      await fireEvent.click(screen.getByRole('button', { name: 'Finish the hike' }));
      await vi.waitFor(() => expect(get(hikes).get(h.id)!.finishedAt).toBe(end.toISOString()));
    } finally {
      vi.useRealTimers();
    }
  });

  it('with a hike session live, it is the way back to the hike', async () => {
    const hike = await startHike('r9');
    h.session.set({ hikeId: hike.id });
    render(ActiveHikeBanner);
    const back = await screen.findByRole('link', { name: 'Back to your hike' });
    expect(back.getAttribute('href')).toBe(`/?hike=${hike.id}`);
    expect(screen.queryByText('Hike in progress')).toBeNull();
    expect(screen.getByRole('button', { name: 'Emergency' })).toBeTruthy();
  });

  it('is not shown on the hike it leads back to', async () => {
    const hike = await startHike('r9');
    h.session.set({ hikeId: hike.id });
    h.page.url = new URL(`http://localhost/?hike=${hike.id}`);
    render(ActiveHikeBanner);
    await Promise.resolve();
    expect(screen.queryByRole('link', { name: 'Back to your hike' })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('finishing a forgotten hike that has a session ends the session too', async () => {
    const started = Date.parse('2026-12-20T06:00:00.000Z');
    setClockForTests(() => new Date(started).toISOString());
    const hike = await startHike('r9');
    h.session.set({ hikeId: hike.id });
    setClockForTests(() => new Date(started + FORGOTTEN_AFTER_MS + 3600_000).toISOString());
    render(ActiveHikeBanner);
    await fireEvent.click(await screen.findByRole('button', { name: 'Finish the hike' }));
    await vi.waitFor(() => expect(h.finishAnyHike).toHaveBeenCalledWith(hike.id));
    expect(get(hikes).get(hike.id)!.finishedAt).not.toBeNull();
  });

  it('finishing one with no session leaves sessions alone', async () => {
    const started = Date.parse('2026-12-20T06:00:00.000Z');
    setClockForTests(() => new Date(started).toISOString());
    const hike = await startHike('r9');
    h.session.set({ hikeId: 'another' });
    setClockForTests(() => new Date(started + FORGOTTEN_AFTER_MS + 3600_000).toISOString());
    render(ActiveHikeBanner);
    await fireEvent.click(await screen.findByRole('button', { name: 'Finish the hike' }));
    await vi.waitFor(() => expect(get(hikes).get(hike.id)!.finishedAt).not.toBeNull());
    expect(h.finishAnyHike).not.toHaveBeenCalled();
  });
});
