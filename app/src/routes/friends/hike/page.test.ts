import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackOf } from '$lib/library/fixtures';
import { asLine } from '$lib/library/move';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({
  calls: [] as { name: string; args: unknown[] }[],
  rendered: [] as { properties: Record<string, unknown> }[],
  goto: vi.fn(async (_to: string) => {}),
  routeLine: vi.fn(async (_id: string): Promise<[number, number][] | null> => null)
}));

// The small map constructs a maplibre-gl Map: mocked as the hike page's tests do.
vi.mock('maplibre-gl', () => {
  class Map {
    addControl() { return this; }
    on(event: string, cb: () => void) { if (event === 'load') cb(); return this; }
    addSource(...args: unknown[]) { h.calls.push({ name: 'addSource', args }); return this; }
    addLayer(...args: unknown[]) { h.calls.push({ name: 'addLayer', args }); return this; }
    setFilter() { return this; }
    hasImage() { return false; }
    addImage() { return this; }
    getSource(id: string) { return { setData: (data: unknown) => h.calls.push({ name: 'setData', args: [id, data] }) }; }
    fitBounds(...args: unknown[]) { h.calls.push({ name: 'fitBounds', args }); return this; }
    queryRenderedFeatures() { return h.rendered; }
    project() { return { x: 0, y: 0 }; }
    remove() {}
  }
  class Marker {
    constructor() { h.calls.push({ name: 'marker', args: [] }); }
    setLngLat() { return this; }
    addTo() { return this; }
    remove() {}
  }
  class AttributionControl {}
  return { Map, Marker, AttributionControl, addProtocol: () => {}, removeProtocol: () => {}, setWorkerUrl: () => {} };
});
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {}; add() {} }, PMTiles: class {} }));
vi.mock('$app/navigation', () => ({ goto: (to: string) => h.goto(to) }));
vi.mock('$lib/hike/summary-view', async (real) => ({
  ...(await real<typeof import('$lib/hike/summary-view')>()),
  routeLine: (id: string) => h.routeLine(id)
}));

import Page from './+page.svelte';
import { configureSession, restoreSession, type StoredSession, type TokenStorage } from '$lib/account/session';
import { friendsHikes, loadFriendsHikes, type FriendHike, type SharedHike, type SharedPhoto } from '$lib/friends/hikes';
import { hikes, replaceAll } from '$lib/journal/store';
import type { Hike } from '$lib/data/types';
import { NETWORK_MESSAGE } from '$lib/friends/friends';
import { NOTHING_IN_BOTH } from '$lib/sync/hike-line';

const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
const sam = { id: 'p1', displayName: 'Sam van Wyk', initials: 'SV', mutualFriends: 0, relation: 'FRIEND' as const };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

const photo = (id: string, description = '', pin: [number, number] | null = null): SharedPhoto =>
  ({ id, description, takenAt: null, pin, width: 640, height: 480, thumbUrl: `https://media.test/${id}-thumb` });
const full = (over: Partial<SharedHike> = {}): SharedHike => ({
  id: 'h1', person: sam, title: 'Sunday loop', routeId: null, date: '2026-07-14', distanceM: 12400, ascentM: 860, durationS: 15000,
  description: 'Up the gorge\nand down the ravine.',
  review: { difficulty: 'HARD', enjoyment: 5, navigation: 'TRICKY_JUNCTIONS', note: 'Take water.', safety: 'NO', safetyNote: 'Loose rock near the top.' },
  line: [[[18.4, -33.95], [18.42, -33.96]], [[18.43, -33.96], [18.44, -33.97]]],
  bbox: [18.4, -33.97, 18.44, -33.95],
  photos: [photo('a', 'The saddle', [18.41, -33.955]), photo('b'), photo('c', '', [18.435, -33.965])],
  mine: false,
  endsHidden: true,
  ...over
});

interface Server {
  hike: SharedHike | null;
  online: boolean;
  status?: { status: number; detail: string };
  list: FriendHike[];
  calls: string[];
  comments?: unknown[];
  /** What was asked for with each shared hike. */
  asked: string[];
  posted: unknown[];
}
let server: Server;

function signIn() {
  const saved: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
  const storage: TokenStorage = { load: () => saved, save: () => {}, clear: () => {} };
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    if (!server.online) throw new TypeError('offline');
    const url = new URL(req.url);
    const p = url.pathname;
    server.calls.push(`${req.method} ${p}`);
    if (p === '/api/v1/friends/hikes') return json({ hikes: server.list, next: null });
    if (p === '/api/v1/friends') return json({ friends: [sam], incoming: [], outgoing: [] });
    if (/^\/api\/v1\/hikes\/[^/]+\/shared$/.test(p)) {
      server.asked.push(url.search.slice(1));
      if (server.status) return json({ detail: server.status.detail }, server.status.status);
      return server.hike ? json(server.hike) : json({ detail: "We couldn't find that hike." }, 404);
    }
    if (/\/reactions$/.test(p)) return json({ count: 1, mine: false, people: [{ ...sam, id: 'p2', displayName: 'Zola Ndlovu' }] });
    if (/\/comments$/.test(p)) return json(server.comments ?? []);
    if (/^\/api\/v1\/photos\/[^/]+\/file$/.test(p)) return json({ url: `https://media.test${p}`, headers: {}, expiresAt: '2026-12-24T12:00:00Z' });
    if (p === '/api/v1/content-reports') { server.posted.push(await req.json()); return new Response(null, { status: 204 }); }
    if (/^\/api\/v1\/blocks\//.test(p) && req.method === 'PUT') return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
  restoreSession();
}

beforeEach(() => {
  server = { hike: full(), online: true, list: [], calls: [], asked: [], posted: [] };
  h.calls.length = 0;
  h.rendered = [];
  h.goto.mockClear();
  h.routeLine.mockReset().mockResolvedValue(null);
  history.replaceState(null, '', '/friends/hike?id=h1');
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});
afterEach(() => { configureSession({ baseUrl: null }); history.replaceState(null, '', '/'); });

const sourceData = (id: string) =>
  (h.calls.find((c) => c.name === 'addSource' && c.args[0] === id)?.args[1] as { data: GeoJSON.Feature } | undefined)?.data;

describe("a friend's hike", () => {
  it('one the reader commented on is looked at once its comments are read, and any other is not', async () => {
    const said = (id: string, mine: boolean) => ({ id, person: sam, body: id, date: '2026-07-14', edited: false, mine, canDelete: mine, hidden: false });
    server.comments = [said('Theirs', false)];
    signIn();
    const { unmount } = render(Page);
    await screen.findByText('Theirs');
    expect(server.calls).not.toContain('POST /api/v1/hikes/h1/activity/seen');
    unmount();
    server.comments = [said('Mine', true), said('Theirs', false)];
    render(Page);
    await screen.findByText('Mine');
    await waitFor(() => expect(server.calls.filter((c) => c === 'POST /api/v1/hikes/h1/activity/seen')).toHaveLength(1));
  });

  it('every part present for a full hike', async () => {
    signIn();
    render(Page);
    expect(await screen.findByRole('heading', { level: 1, name: 'Sunday loop' })).toBeTruthy();
    expect(norm(document.querySelector('.by')?.textContent)).toContain('Sam van Wyk · 14 July 2026');
    expect(screen.getByRole('link', { name: 'Sam van Wyk' }).getAttribute('href')).toBe('/profile?id=p1');
    expect(server.calls).toContain('GET /api/v1/hikes/h1/shared');

    // The map: the line as it was sent, in a track's layers, and no route line.
    expect(screen.getByTestId('locator-map')).toBeTruthy();
    expect((sourceData('summary-track')!.geometry as GeoJSON.MultiLineString).coordinates).toEqual(server.hike!.line);
    expect((sourceData('summary-route')!.geometry as GeoJSON.LineString).coordinates).toEqual([]);
    expect(h.calls.find((c) => c.name === 'fitBounds')!.args[0]).toEqual([[18.4, -33.97], [18.44, -33.95]]);
    expect(screen.queryByText(/The route's line/)).toBeNull();
    // No pin for the place, and no position to copy: the line is all that is shown of where.
    expect(h.calls.some((c) => c.name === 'marker')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Copy position' })).toBeNull();

    // The figures, as chips.
    const chips = [...document.querySelectorAll('.chips li')].map((li) => norm(li.textContent));
    expect(chips).toEqual(['Distance 12.4 km', 'Climb 860 m', 'Time 4 h 10']);
    expect(screen.getByText('Where the line starts and ends is left off, and the figures are for the part shown.')).toBeTruthy();

    expect(screen.getByText(/Up the gorge/).textContent).toBe('Up the gorge\nand down the ravine.');

    const review = screen.getByRole('heading', { name: "Sam's review" }).closest('section')!;
    expect(norm(review.querySelector('.ans')?.textContent)).toContain('Enjoyed it 5/5');
    expect(norm(review.textContent)).toContain('What happened: Loose rock near the top.');
    expect(within(review).getByText('Take water.')).toBeTruthy();

    // Photos: the grid, and each pinned photo a dot on the map.
    expect(screen.getByRole('heading', { name: 'Photos' })).toBeTruthy();
    expect(document.querySelectorAll('.grid img')).toHaveLength(3);
    const pins = h.calls.filter((c) => c.name === 'setData' && c.args[0] === 'photo-pins').at(-1)!.args[1] as GeoJSON.FeatureCollection;
    expect(pins.features.map((f) => f.properties?.id)).toEqual(['a', 'c']);

    expect(screen.queryByText(/This is your hike, shown to you whole/)).toBeNull();
  });

  it('a tap on a dot opens that photo', async () => {
    signIn();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    h.rendered = [{ properties: { id: 'c' } }];
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 30, clientY: 30 });
    expect(await screen.findByText('Photo 3 of 3', { selector: '.count' })).toBeTruthy();
    expect(screen.getByText('Pinned on the line')).toBeTruthy();
  });

  it('a hike with only a date and a name shows no figures, words, review, photos or map', async () => {
    server.hike = full({ title: '', distanceM: null, ascentM: null, durationS: null, description: '', review: null, line: null, bbox: null, photos: [], endsHidden: false });
    signIn();
    render(Page);
    expect(await screen.findByRole('heading', { level: 1, name: 'A hike' })).toBeTruthy();
    expect(screen.queryByTestId('locator-map')).toBeNull();
    expect(document.querySelector('.chips')).toBeNull();
    expect(screen.queryByRole('heading', { name: "Sam's review" })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Photos' })).toBeNull();
    expect(h.routeLine).not.toHaveBeenCalled();
  });

  it("the route's line and its caption for a trackless hike", async () => {
    server.hike = full({ line: null, bbox: null, routeId: 'skeleton-gorge', photos: [photo('a', '', null)] });
    h.routeLine.mockResolvedValue([[18.43, -33.98], [18.44, -33.97], [18.45, -33.96]]);
    signIn();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    // True whether Sam recorded no track or all of it lies in the hidden ends: it does not say which.
    expect(await screen.findByText("The route's line, not Sam's own line.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/didn't record|no line|hidden/i);
    expect(h.routeLine).toHaveBeenCalledWith('skeleton-gorge');
    expect((sourceData('summary-route')!.geometry as GeoJSON.LineString).coordinates).toEqual([[18.43, -33.98], [18.44, -33.97], [18.45, -33.96]]);
    expect((sourceData('summary-track')!.geometry as GeoJSON.MultiLineString).coordinates).toEqual([]);
  });

  it("the owner's own trackless hike says the line is not their own track", async () => {
    server.hike = full({ mine: true, endsHidden: false, line: null, bbox: null, routeId: 'skeleton-gorge', photos: [] });
    h.routeLine.mockResolvedValue([[18.43, -33.98], [18.44, -33.97]]);
    signIn();
    render(Page);
    expect(await screen.findByText("The route's line, not your own line.")).toBeTruthy();
  });

  it('no map when the route has no line either', async () => {
    server.hike = full({ line: null, bbox: null, routeId: 'no-line' });
    signIn();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    await waitFor(() => expect(h.routeLine).toHaveBeenCalled());
    expect(screen.queryByTestId('locator-map')).toBeNull();
    expect(screen.queryByText(/The route's line/)).toBeNull();
  });

  const GONE = "This hike isn't available. It may have been removed, or it isn't shared with you.";

  it('a hike that is not shared with the reader: not available', async () => {
    server.hike = null;
    signIn();
    render(Page);
    expect(await screen.findByText(GONE)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Hike' })).toBeTruthy();
    expect(screen.queryByTestId('locator-map')).toBeNull();
  });

  it('signed out: not available, and nothing is asked for', async () => {
    const asked = vi.fn();
    configureSession({ baseUrl: 'http://srv', fetch: (async () => { asked(); return json({}, 401); }) as typeof fetch });
    render(Page);
    expect(await screen.findByText(GONE)).toBeTruthy();
    expect(asked).not.toHaveBeenCalled();
  });

  it('no id in the address: not available', async () => {
    history.replaceState(null, '', '/friends/hike');
    signIn();
    render(Page);
    expect(await screen.findByText(GONE)).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it('no signal: says so, and Try again asks again', async () => {
    server.online = false;
    signIn();
    render(Page);
    expect(await screen.findByText("Friends' hikes need signal.")).toBeTruthy();
    expect(screen.queryByText(NETWORK_MESSAGE)).toBeNull();
    server.online = true;
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Sunday loop' })).toBeTruthy();
  });

  it('an account whose address is not confirmed is told so, in the server\u2019s words', async () => {
    server.status = { status: 403, detail: 'Confirm your email address first.' };
    signIn();
    render(Page);
    expect((await screen.findByRole('alert')).textContent).toBe('Confirm your email address first.');
  });

  describe('your own', () => {
    const me = { ...sam, id: 'u1', displayName: 'Thandi', initials: 'T', relation: 'NONE' as const };
    const own = (over: Partial<Hike> = {}) => {
      const hk = { id: 'h1', owner: 'u1', routeId: null, title: 'Sunday loop', date: '2026-07-14', notes: '', notesVisibility: 'PRIVATE', description: '',
        visibility: 'FRIENDS', hideEnds: true, ...asLine(trackOf({ id: 't1', owner: 'u1', uploaded: true })), plan: null, review: null, startedAt: '2026-07-14T05:00:00Z', finishedAt: '2026-07-14T09:00:00Z',
        updatedAt: '2026-07-14T09:00:00Z', deleted: false, pending: false, syncError: null, ...over } as unknown as Hike;
      hikes.set(new Map([[hk.id, hk]]));
    };
    afterEach(() => hikes.set(new Map()));

    it('says that its line is held back, with the button that shares it, where who sees the hike is changed', async () => {
      const { line } = asLine(trackOf({ id: 't1', owner: 'u1', uploaded: true }));
      own({ syncError: undefined, notTaken: 'line', line: { ...line!, untaken: true, held: 'shared' } });
      server.hike = full({ mine: true, person: me, line: null });
      signIn();
      render(Page);
      const panel = await screen.findByRole('region', { name: 'Your hike' });
      expect(await within(panel).findByText("This hike's line wasn't sent, because the hike has been shared from another of your devices since: sharing it again shows its line too.")).toBeTruthy();
      expect(within(panel).getByRole('button', { name: 'Share its line' })).toBeTruthy();
      expect(within(panel).getByRole('button', { name: 'Change who sees it' })).toBeTruthy();
    });

    it('says that its line could not be sent, and why, in words for a hiker; that the hike was refused comes first', async () => {
      const { line } = asLine(trackOf({ id: 't1', owner: 'u1', uploaded: false }));
      own({ syncError: undefined, line: { ...line!, refused: 'Another hike has that line.' } });
      server.hike = full({ mine: true, person: me });
      signIn();
      render(Page);
      expect(await screen.findByText("Its line couldn't be sent: Another hike already has this line.")).toBeTruthy();
      expect(screen.queryByText(/Couldn't send it/)).toBeNull();
      own({ syncError: undefined, line: { ...line!, held: 'unverified' } });
      expect(await screen.findByText("Its line couldn't be sent: Verify your email address to keep lines on your account.")).toBeTruthy();
      own({ syncError: undefined, line: { ...line!, refused: NOTHING_IN_BOTH } });
      expect(await screen.findByText("This hike's line wasn't sent, because the part you kept on this device and the part kept on another of your devices don't overlap: move its start or end so that they do.")).toBeTruthy();
      expect(screen.queryByText(/couldn't be sent/)).toBeNull();
      own({ syncError: 'Too long', line: { ...line!, refused: 'Another hike has that line.' } });
      expect(await screen.findByText("Couldn't send it: Too long")).toBeTruthy();
      expect(screen.queryByText(/Its line/)).toBeNull();
    });

    it('a hike that waits, with a line that is held, says both: that it may still be shared, and why its line is not there', async () => {
      const { line } = asLine(trackOf({ id: 't1', owner: 'u1', uploaded: false }));
      own({ syncError: undefined, visibility: 'PRIVATE', pending: true, line: { ...line!, held: 'unverified' } });
      server.hike = full({ mine: true, person: me });
      signIn();
      render(Page);
      expect(await screen.findByText("Its line couldn't be sent: Verify your email address to keep lines on your account.")).toBeTruthy();
      expect(screen.getByText('Not sent yet. If the hike was shared before, it still is until then.')).toBeTruthy();
    });

    it('is deleted from here, and the page then says so', async () => {
      await replaceAll({ hikes: [], routeNotes: [] });
      own({ line: null });
      server.hike = full({ mine: true, person: me });
      signIn();
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: 'Delete this hike' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(await screen.findByRole('heading', { name: 'Hike deleted' }, { timeout: 5000 })).toBeTruthy();
      expect(get(hikes).get('h1')).toMatchObject({ deleted: true, pending: true });
    });

    it('is deleted from here with its line, and the question says so', async () => {
      await replaceAll({ hikes: [], routeNotes: [] });
      own();
      server.hike = full({ mine: true, person: me });
      signIn();
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: 'Delete this hike' }));
      expect(await screen.findByRole('alertdialog', { name: 'Delete this hike? Its line is deleted too.' })).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(await screen.findByRole('heading', { name: 'Hike deleted' }, { timeout: 5000 })).toBeTruthy();
      expect(get(hikes).get('h1')).toMatchObject({ deleted: true, pending: true, line: null });
    });

    it('as friends see it: asked for that way, said to be yours, with who it is shared with, and seen from then on', async () => {
      own();
      server.hike = full({ mine: true, person: me });
      signIn();
      render(Page);
      await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
      expect(server.asked).toContain('asFriends=true');
      expect(screen.getByText('Your hike, as your friends see it.')).toBeTruthy();
      expect(screen.getByText('Shared with Friends.')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Your own page' }).getAttribute('href')).toBe('/hike?id=h1');
      expect(screen.getByText('Where the line starts and ends is left off, and the figures are for the part shown.')).toBeTruthy();
      expect(await screen.findByText('Zola said well done')).toBeTruthy();
      expect(await screen.findByRole('textbox', { name: 'Write a comment' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Well done' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^More about/ })).toBeNull();
      expect(screen.getByRole('heading', { name: 'Your review' })).toBeTruthy();
      await waitFor(() => expect(server.calls.filter((c) => c === 'POST /api/v1/hikes/h1/activity/seen')).toHaveLength(1));
      await fireEvent.click(screen.getByRole('button', { name: 'The saddle' }));
      expect(screen.queryByRole('button', { name: 'Report photo' })).toBeNull();
    });

    it('who sees it can be changed there; set to Just me, nothing of it is shown', async () => {
      own();
      server.hike = full({ mine: true, person: me });
      signIn();
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: 'Change who sees it' }));
      expect((screen.getByRole('radio', { name: 'Friends' }) as HTMLInputElement).checked).toBe(true);
      await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
      expect(screen.getByText(/^Nobody else will see this hike or what was said on it\./)).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText(/^Only you can see this hike\./)).toBeTruthy();
      expect(get(hikes).get('h1')).toMatchObject({ visibility: 'PRIVATE', pending: true });
      expect(screen.queryByRole('heading', { name: 'Comments' })).toBeNull();
      expect(screen.getByText('Not sent yet. If the hike was shared before, it still is until then.')).toBeTruthy();
    });

    it('a Just me hike says so and offers to share it; once that has been sent, it shows as friends see it', async () => {
      own({ visibility: 'PRIVATE', hideEnds: false });
      server.hike = null;
      signIn();
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: 'Share this hike' }));
      expect(screen.getByText(/^Others see exactly where your line starts and ends/)).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Your friends can see this hike once it has been sent.')).toBeTruthy();
      server.hike = full({ mine: true, person: me });
      own({ hideEnds: false });
      expect(await screen.findByText('Your hike, as your friends see it.')).toBeTruthy();
    });

    it('one still under way says friends see it once it ends', async () => {
      own({ finishedAt: null });
      server.hike = null;
      signIn();
      render(Page);
      expect(await screen.findByText('You are still on this hike. Friends can see it once you end it.')).toBeTruthy();
    });

    it('one logged by hand before those were shown is theirs alone until they choose there, Everyone or not', async () => {
      own({ startedAt: null, finishedAt: null, date: '2026-07-14', visibility: 'PUBLIC' });
      server.hike = null;
      signIn();
      render(Page);
      expect(await screen.findByText('Only you can see this hike until you share it. When you logged it by hand, friends were not shown hikes like it.')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Share this hike' }));
      expect((screen.getByRole('radio', { name: 'Friends' }) as HTMLInputElement).checked).toBe(true);
      expect(screen.getByText(/^Your friends can see this hike, marked as logged by hand, and say something on it\./)).toBeTruthy();
      // The choice it had before can be confirmed as it was: that is a change too.
      await fireEvent.click(screen.getByRole('radio', { name: 'Everyone' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Your friends can see this hike once it has been sent.')).toBeTruthy();
      expect(get(hikes).get('h1')).toMatchObject({ visibility: 'PUBLIC', shareConfirmed: true, pending: true });
    });

    it('one for a day to come says nobody else sees it before then', async () => {
      own({ startedAt: null, finishedAt: null, date: '2999-01-02', shareConfirmed: true });
      server.hike = null;
      signIn();
      render(Page);
      expect(await screen.findByText('Nobody else can see this hike before its day.')).toBeTruthy();
      expect(screen.getByText('Shared with Friends from 2 January 2999.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Change who sees it' })).toBeTruthy();
    });
  });

  it('says a hike was logged by hand, with its day or without', async () => {
    server.hike = full({ loggedByHand: true, line: null, bbox: null, distanceM: null, ascentM: null, durationS: null, endsHidden: false });
    signIn();
    const { unmount } = render(Page);
    expect((await screen.findByText(/Logged by hand/)).textContent).toMatch(/Sam van Wyk · 14 July 2026 · Logged by hand$/);
    unmount();
    server.hike = full({ loggedByHand: true, date: null, line: null, bbox: null, distanceM: null, ascentM: null, durationS: null, endsHidden: false });
    render(Page);
    expect((await screen.findByText(/Logged by hand/)).textContent).toMatch(/Sam van Wyk · Date not recorded · Logged by hand$/);
  });

  it('the menu offers to report this hike and to block its owner', async () => {
    signIn();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    await fireEvent.click(screen.getByRole('button', { name: 'More about Sam van Wyk' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Block Sam', 'Report this hike']);
  });

  it('reporting the hike goes back to the list without it', async () => {
    server.list = [
      { id: 'h1', person: sam, title: 'Sunday loop', routeId: null, date: '2026-07-14', distanceM: null, ascentM: null, durationS: null, photoCount: 0, firstPhotos: [] },
      { id: 'h2', person: sam, title: 'Kasteelspoort', routeId: null, date: '2026-07-10', distanceM: null, ascentM: null, durationS: null, photoCount: 0, firstPhotos: [] }
    ];
    signIn();
    await loadFriendsHikes();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    await fireEvent.click(screen.getByRole('button', { name: 'More about Sam van Wyk' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Report this hike' }));
    expect(screen.getByRole('heading', { name: "Report Sam van Wyk's hike" })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Also block this person' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('radio', { name: "Reveals someone's location" }));
    await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(server.posted).toEqual([{ targetType: 'HIKE', targetId: 'h1', reason: 'LOCATION' }]));
    await waitFor(() => expect(get(friendsHikes).hikes.map((x) => x.id)).toEqual(['h2']));
    await fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/friends?tab=hikes'));
  });

  it('Block asks first, in the words of the Friends page, then goes back to the list without their hikes', async () => {
    server.list = [
      { id: 'h1', person: sam, title: 'Sunday loop', routeId: null, date: '2026-07-14', distanceM: null, ascentM: null, durationS: null, photoCount: 0, firstPhotos: [] }
    ];
    signIn();
    await loadFriendsHikes();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    await fireEvent.click(screen.getByRole('button', { name: 'More about Sam van Wyk' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Block Sam' }));
    const ask = screen.getByRole('group', { name: 'Block Sam van Wyk' });
    expect(within(ask).getByText("Block Sam van Wyk? You'll stop being friends. Neither of you can find the other, and you stop seeing their reviews. What each of you said on the other's hikes is removed for good. They won't be told.")).toBeTruthy();
    expect(server.calls.some((c) => c.startsWith('PUT /api/v1/blocks/'))).toBe(false);
    await fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: 'Block Sam van Wyk' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: 'More about Sam van Wyk' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Block Sam' }));
    await fireEvent.click(within(screen.getByRole('group', { name: 'Block Sam van Wyk' })).getByRole('button', { name: 'Block' }));
    await waitFor(() => expect(server.calls).toContain('PUT /api/v1/blocks/p1'));
    await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/friends?tab=hikes'));
    expect(get(friendsHikes).hikes).toEqual([]);
  });

  it('a reported photo leaves the grid and the map', async () => {
    signIn();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    await fireEvent.click(screen.getByRole('button', { name: 'The saddle' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Report photo' }));
    await fireEvent.click(screen.getByRole('radio', { name: 'Inappropriate photo' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(server.posted).toEqual([{ targetType: 'PHOTO', targetId: 'a', reason: 'PHOTO' }]));
    await waitFor(() => expect(document.querySelectorAll('.grid img')).toHaveLength(2));
    await waitFor(() => {
      const pins = h.calls.filter((c) => c.name === 'setData' && c.args[0] === 'photo-pins').at(-1)!.args[1] as GeoJSON.FeatureCollection;
      expect(pins.features.map((f) => f.properties?.id)).toEqual(['c']);
    });
  });

  it('writes nothing of the hike to the device', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    signIn();
    render(Page);
    await screen.findByRole('heading', { level: 1, name: 'Sunday loop' });
    expect(setItem.mock.calls.filter(([, v]) => String(v).includes('Sunday loop') || String(v).includes('18.4'))).toEqual([]);
    setItem.mockRestore();
  });
});

describe('well done and comments', () => {
  const stranger = { ...sam, relation: 'NONE' as const };

  it('a friend can do both', async () => {
    signIn();
    render(Page);
    expect(await screen.findByText('Zola said well done')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Well done' })).toBeTruthy();
    expect(await screen.findByRole('textbox', { name: 'Write a comment' })).toBeTruthy();
  });

  it('a stranger on an Everyone hike sees nothing of it, and nothing is asked', async () => {
    server.hike = full({ person: stranger });
    signIn();
    render(Page);
    await screen.findByRole('heading', { level: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(document.body.textContent).not.toMatch(/well done|comment/i);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(server.calls.some((c) => /reaction|comments/.test(c))).toBe(false);
  });

  it('on your own you can comment, and not say well done', async () => {
    server.hike = full({ person: { ...stranger, id: 'u1' }, mine: true });
    signIn();
    render(Page);
    expect(await screen.findByRole('textbox', { name: 'Write a comment' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Well done' })).toBeNull();
  });
});
