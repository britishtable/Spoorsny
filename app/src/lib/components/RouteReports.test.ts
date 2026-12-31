import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable, type Writable } from 'svelte/store';
import type { OutboxItem, PublicReport, MyReport, ReportItem, RouteReportsView } from '$lib/reports/types';

const h = vi.hoisted(() => ({
  load: vi.fn(),
  answer: vi.fn(async (_id: string, _a: string) => {}),
  discard: vi.fn(async (_id: string) => {}),
  waits: vi.fn((_i: unknown, _m?: unknown) => false),
  outbox: null as null | Writable<OutboxItem[]>,
  user: null as null | Writable<unknown>
}));
const cfg = vi.hoisted(() => ({ url: 'http://srv' as string | null }));
vi.mock('$lib/api/config', () => ({ apiBaseUrl: () => cfg.url }));
vi.mock('$lib/reports/reports', () => ({ loadRouteReports: (id: string) => h.load(id) }));
vi.mock('$lib/reports/outbox', async () => {
  const { writable } = await import('svelte/store');
  h.outbox = writable<OutboxItem[]>([]);
  return {
    answerReport: (id: string, a: string) => h.answer(id, a),
    discardOutboxItem: (id: string) => h.discard(id),
    waitsOnHike: (i: unknown, m?: unknown) => h.waits(i, m),
    pendingOutbox: { subscribe: (fn: (v: OutboxItem[]) => void) => h.outbox!.subscribe(fn) }
  };
});
vi.mock('$lib/account/session', async () => {
  const { writable } = await import('svelte/store');
  h.user = writable({ id: 'u1', displayName: 'Thandi', initials: 'T' });
  return { session: { subscribe: (fn: (v: unknown) => void) => h.user!.subscribe(fn) } };
});

import RouteReports from './RouteReports.svelte';
import { hikes } from '$lib/journal/store';
import type { Hike } from '$lib/data/types';

const HOUR = 3600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const pub = (id: string, over: Partial<PublicReport> = {}): PublicReport => ({
  id, category: 'OBSTRUCTION', note: '', observedAt: ago(3 * HOUR), lastConfirmedAt: null,
  expiresAt: null, clearedAt: null, position: { lon: 18.4, lat: -34 }, displayName: 'Bongi', unverified: false,
  stillThereVotes: 0, goneVotes: 0, votesNeeded: 2, ...over
});
const held = (id: string, over: Partial<MyReport> = {}): MyReport => ({
  id, routeId: 'r1', category: 'FIRE', note: 'smoke on the ridge', observedAt: ago(HOUR), lastConfirmedAt: null,
  expiresAt: null, clearedAt: null, position: null, hikeId: 'h1', held: true, unverified: false,
  stillThereVotes: 0, goneVotes: 0, votesNeeded: 2, ...over
});
const queued = (id: string, over: Partial<ReportItem> = {}): ReportItem => ({
  id, owner: 'u1', createdAt: ago(0), kind: 'report',
  body: { routeId: 'r1', category: 'WATER', note: 'spring dry', observedAt: ago(0) }, ...over
});
const view = (over: Partial<RouteReportsView> = {}): RouteReportsView =>
  ({ active: [], history: [], mineHeld: [], minePending: [], mineIds: [], ...over });

beforeEach(() => {
  cfg.url = 'http://srv';
  h.load.mockReset();
  h.answer.mockReset();
  // As the real outbox does: the answer is queued (replacing an older one) before the call resolves.
  h.answer.mockImplementation(async (id, answer) => {
    h.outbox!.update((q) => [...q.filter((i) => i.id !== `${id}:u1`),
      { id: `${id}:u1`, owner: 'u1', createdAt: ago(0), kind: 'confirmation', reportId: id, answer: answer as 'GONE' }]);
  });
  h.discard.mockReset();
  h.discard.mockImplementation(async (id) => { h.outbox!.update((q) => q.filter((i) => i.id !== id)); });
  h.waits.mockReset();
  h.waits.mockReturnValue(false);
  h.outbox!.set([]);
  h.user!.set({ id: 'u1', displayName: 'Thandi', initials: 'T' });
});

describe('RouteReports', () => {
  it('renders nothing when unavailable', async () => {
    h.load.mockResolvedValue('unavailable');
    const { container } = render(RouteReports, { routeId: 'r1' });
    await waitFor(() => expect(h.load).toHaveBeenCalledWith('r1'));
    // The load has settled and the component has rendered its answer, not merely not yet.
    expect(await h.load.mock.results[0].value).toBe('unavailable');
    await tick();
    expect(container.querySelector('section')).toBeNull();
    expect(screen.queryByText('Reports need a connection.')).toBeNull();
    expect(screen.queryByText('Nothing reported recently.')).toBeNull();
  });

  it('offline with an earlier read: the reports show, with when they were read', async () => {
    const asOf = new Date(Date.now() - 2 * HOUR);
    h.load.mockResolvedValue(view({ active: [pub('fire', { category: 'FIRE' })], asOf: asOf.toISOString() }));
    render(RouteReports, { routeId: 'r1' });
    const hh = String(asOf.getHours()).padStart(2, '0');
    const mm = String(asOf.getMinutes()).padStart(2, '0');
    await screen.findByText(new RegExp(`No signal: reports as of ${hh}:${mm}`));
    expect(screen.getByText('Fire or fire damage')).toBeTruthy();
    expect(screen.queryByText('Reports need a connection.')).toBeNull();
  });

  it('offline line', async () => {
    h.load.mockResolvedValue('offline');
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Reports need a connection.');
    expect(screen.getByRole('heading', { name: 'Trail reports' })).toBeTruthy();
  });

  it('nothing reported recently', async () => {
    h.load.mockResolvedValue(view());
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Nothing reported recently.');
  });

  it('active report shows category, Seen …, name and note as text', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a', { note: '<b>big</b> tree', displayName: 'Bongi' })] }));
    const { container } = render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Obstruction (fallen tree, rockfall)');
    expect(screen.getByText('Seen 3 hours ago')).toBeTruthy();
    expect(screen.getByText('Bongi')).toBeTruthy();
    expect(screen.getByText('<b>big</b> tree')).toBeTruthy();
    expect(container.querySelector('b')).toBeNull();
  });

  it('last confirmed shows when set', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a', { lastConfirmedAt: ago(1.5 * HOUR) })] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Seen 3 hours ago · last confirmed 1 hour ago');
  });

  it('an unverified fire, closure or safety report says how many hikers have confirmed it', async () => {
    h.load.mockResolvedValue(view({ active: [
      pub('s1', { category: 'FIRE', unverified: true, stillThereVotes: 1, votesNeeded: 3 }),
      pub('s2', { category: 'SAFETY', unverified: false, stillThereVotes: 3, votesNeeded: 3 })
    ] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findAllByText('Safety incident');
    expect(screen.getAllByText(/Not yet confirmed/)).toHaveLength(1);
    expect(screen.getByText('Not yet confirmed: 1 of 3 hikers say it’s there')).toBeTruthy();
  });

  it('says how many hikers say it’s cleared, until enough do', async () => {
    h.load.mockResolvedValue(view({ active: [
      pub('f', { category: 'FIRE', goneVotes: 2, votesNeeded: 3 }),
      pub('o', { category: 'OBSTRUCTION', goneVotes: 0, votesNeeded: 2 })
    ] }));
    render(RouteReports, { routeId: 'r1' });
    expect(await screen.findByText('2 of 3 hikers say it’s cleared')).toBeTruthy();
    expect(screen.getAllByText(/say it’s cleared/)).toHaveLength(1);
  });

  it('others’ reports offer three answers that call answerReport', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Bongi');
    await fireEvent.click(screen.getByRole('button', { name: 'Still there' }));
    expect(h.answer).toHaveBeenCalledWith('a', 'STILL_THERE');
    await fireEvent.click(screen.getByRole('button', { name: 'Gone' }));
    expect(h.answer).toHaveBeenCalledWith('a', 'GONE');
    await fireEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(h.answer).toHaveBeenCalledWith('a', 'NOT_SURE');
    expect(screen.getByRole('button', { name: 'Not sure' }).getAttribute('aria-pressed')).toBe('true');
  });

  it("own report shows It's gone now instead of three answers", async () => {
    h.load.mockResolvedValue(view({ active: [pub('own', { displayName: 'Thandi' })], mineIds: ['own'] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('You reported this');
    expect(screen.queryByRole('button', { name: 'Still there' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Not sure' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: "It's gone now" }));
    expect(h.answer).toHaveBeenCalledWith('own', 'GONE');
  });

  it('signed out with no server: reports show and no sign-in line', async () => {
    cfg.url = null;
    h.user!.set(null);
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Bongi');
    expect(screen.queryByText('Sign in to report what you see.')).toBeNull();
  });

  it('signed out: reports show, offer no answers, and say how to answer', async () => {
    h.user!.set(null);
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Bongi');
    expect(screen.queryByRole('button', { name: 'Gone' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in to report what you see.' }).getAttribute('href')).toMatch(/\/account$/);
  });

  it('signed in, no sign-in line', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Bongi');
    expect(screen.queryByRole('link', { name: 'Sign in to report what you see.' })).toBeNull();
  });

  it('a report still in the outbox counts as own even when already public', async () => {
    h.load.mockResolvedValue(view({ active: [pub('q1')] }));
    h.outbox!.set([queued('q1')]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('You reported this');
    expect(screen.queryByRole('button', { name: 'Still there' })).toBeNull();
  });

  it('a change of account reloads: nothing of the previous account\u2019s own or answers stays', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')], mineIds: ['a'] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('You reported this');
    await fireEvent.click(screen.getByRole('button', { name: "It's gone now" }));
    h.outbox!.set([]); // sent
    await screen.findByText('Answer sent: Gone.');
    h.load.mockResolvedValue(view({ active: [pub('a')], mineIds: [] }));
    h.user!.set({ id: 'u2', displayName: 'Sipho', initials: 'S' });
    await screen.findByRole('button', { name: 'Still there' });
    expect(screen.queryByText('You reported this')).toBeNull();
    expect(screen.queryByText(/Answer sent/)).toBeNull();
    expect(screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')).toEqual([]);
    expect(h.load.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('held and pending own reports show their lines', async () => {
    h.load.mockResolvedValue(view({ mineHeld: [held('h1')] }));
    h.outbox!.set([queued('q1')]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Only you can see these for now. Others see them once your hike has ended, or two hours after you reported.');
    expect(screen.getByText('smoke on the ridge')).toBeTruthy();
    expect(screen.getByText('spring dry')).toBeTruthy();
    expect(screen.getByText('Will send when you have signal')).toBeTruthy();
  });

  it('pending reports come from the live outbox: a new one appears without a reload', async () => {
    h.load.mockResolvedValue(view());
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Nothing reported recently.');
    h.outbox!.set([queued('q1'), queued('other', { body: { routeId: 'r2', category: 'FIRE', observedAt: ago(0), note: 'elsewhere' } })]);
    await screen.findByText('spring dry');
    expect(screen.queryByText('elsewhere')).toBeNull();
    expect(h.load).toHaveBeenCalledTimes(1);
  });

  it('a report waiting on an unsent hike says so', async () => {
    h.load.mockResolvedValue(view());
    h.waits.mockImplementation((i) => (i as OutboxItem).id === 'q1');
    h.outbox!.set([queued('q1')]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Waiting for your hike to send');
    expect(screen.queryByText('Will send when you have signal')).toBeNull();
  });

  it('a report waiting on its hike can be discarded', async () => {
    h.load.mockResolvedValue(view());
    h.waits.mockReturnValue(true);
    h.outbox!.set([queued('q1')]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Waiting for your hike to send');
    await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(h.discard).toHaveBeenCalledWith('q1');
    await waitFor(() => expect(screen.queryByText('spring dry')).toBeNull());
  });

  it('the waiting line follows the hike: once the hike is sent, it says it will send', async () => {
    const hike: Hike = {
      id: 'h1', routeId: 'r1', title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-11-23', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
      startedAt: null, finishedAt: null, updatedAt: ago(0), deleted: false, owner: null, pending: true
    };
    hikes.set(new Map([[hike.id, hike]]));
    // As the real one: waits while the hike it names is still pending in the given hikes.
    h.waits.mockImplementation((_i, m) => (m as Map<string, Hike> | undefined)?.get('h1')?.pending === true);
    h.load.mockResolvedValue(view());
    h.outbox!.set([queued('q1', { body: { routeId: 'r1', category: 'WATER', note: 'spring dry', observedAt: ago(0), hikeId: 'h1' } })]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Waiting for your hike to send');
    hikes.set(new Map([[hike.id, { ...hike, pending: false }]]));
    await screen.findByText('Will send when you have signal');
    expect(screen.queryByText('Waiting for your hike to send')).toBeNull();
    hikes.set(new Map());
  });

  it('a refused report shows the server reason and can be discarded', async () => {
    h.load.mockResolvedValue(view());
    h.outbox!.set([queued('q1', { error: 'That route is not known.' })]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('That route is not known.');
    expect(screen.queryByText('Will send when you have signal')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(h.discard).toHaveBeenCalledWith('q1');
  });

  it('history is collapsed and labelled Expired or Cleared', async () => {
    h.load.mockResolvedValue(view({ history: [
      pub('x', { expiresAt: ago(48 * HOUR), observedAt: ago(10 * 24 * HOUR) }),
      pub('y', { clearedAt: ago(26 * HOUR), category: 'WATER' })
    ] }));
    render(RouteReports, { routeId: 'r1' });
    const summary = await screen.findByText('Earlier reports (2)');
    const details = summary.closest('details')!;
    expect(details.open).toBe(false);
    expect(within(details).getByText(/^Expired 2 days ago/)).toBeTruthy();
    expect(within(details).getByText(/^Cleared yesterday/)).toBeTruthy();
    expect(within(details).queryByRole('button')).toBeNull();
  });

  it('answering shows Will send when you have signal while queued', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Bongi');
    expect(screen.queryByText('Will send when you have signal')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Gone' }));
    await screen.findByText('Will send when you have signal');
  });

  it('a refused answer shows the server reason and can be discarded', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    h.outbox!.set([{ id: 'a:u1', owner: 'u1', createdAt: ago(0), kind: 'confirmation', reportId: 'a', answer: 'GONE', error: 'This report is no longer active.' }]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('This report is no longer active.');
    expect(screen.getByRole('button', { name: 'Gone' }).getAttribute('aria-pressed')).toBe('false');
    await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(h.discard).toHaveBeenCalledWith('a:u1');
    await waitFor(() => expect(screen.queryByText('This report is no longer active.')).toBeNull());
    expect(screen.queryByText(/Answer sent/)).toBeNull();
    expect(screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')).toEqual([]);
  });

  it('an answer queued here, then refused, then discarded never reads as sent', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Bongi');
    await fireEvent.click(screen.getByRole('button', { name: 'Gone' }));
    await screen.findByText('Will send when you have signal');
    h.outbox!.update((q) => q.map((i) => ({ ...i, error: 'This report is no longer active.' })));
    await screen.findByText('This report is no longer active.');
    expect(screen.queryByText(/Answer sent/)).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByText('This report is no longer active.')).toBeNull());
    expect(screen.queryByText(/Answer sent/)).toBeNull();
    expect(screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')).toEqual([]);
  });

  it('an answer that leaves the queue without an error reads as sent and stays pressed', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Bongi');
    await fireEvent.click(screen.getByRole('button', { name: 'Still there' }));
    h.outbox!.set([]);
    await screen.findByText('Answer sent: Still there.');
    expect(screen.getByRole('button', { name: 'Still there' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('once a queued answer sends, the list reloads', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a')] }));
    h.outbox!.set([{ id: 'a:u1', owner: 'u1', createdAt: ago(0), kind: 'confirmation', reportId: 'a', answer: 'STILL_THERE' }]);
    render(RouteReports, { routeId: 'r1' });
    await screen.findByText('Will send when you have signal');
    h.load.mockResolvedValue(view({ active: [pub('a', { lastConfirmedAt: ago(0) })] }));
    h.outbox!.set([]);
    await screen.findByText('Seen 3 hours ago · last confirmed just now');
  });

  it('hands its active reports to the page, never held or pending ones', async () => {
    const onactive = vi.fn();
    h.load.mockResolvedValue(view({ active: [pub('a')], mineIds: ['a'], mineHeld: [held('h1', { position: { lon: 18.4, lat: -34 } })] }));
    h.outbox!.set([queued('q1')]);
    render(RouteReports, { routeId: 'r1', onactive });
    await waitFor(() => expect(onactive).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'a' })], expect.any(Set)));
    // With the reader's own ids, for the near-report prompt: that must never ask about these.
    expect(onactive.mock.calls.at(-1)![1]).toEqual(new Set(['a', 'h1', 'q1']));
    expect(onactive.mock.calls.every(([list]) => (list as PublicReport[]).every((r) => r.id === 'a'))).toBe(true);
  });

  it('show(id) scrolls to that report', async () => {
    h.load.mockResolvedValue(view({ active: [pub('a'), pub('b', { displayName: 'Sipho' })] }));
    const { component } = render(RouteReports, { routeId: 'r1' });
    const name = await screen.findByText('Sipho');
    const item = name.closest('li')!;
    const scroll = vi.fn();
    item.scrollIntoView = scroll;
    await (component as unknown as { show: (id: string) => Promise<void> }).show('b');
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement).toBe(item);
  });
});
