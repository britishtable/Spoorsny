import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { describe, it, expect, afterEach } from 'vitest';
import RouteReviews from './RouteReviews.svelte';
import { configureSession, restoreSession, signOut } from '../account/session';
import 'fake-indexeddb/auto';
import { replaceAll } from '../journal/store';
import type { PublicReview } from '../reviews/reviews';

afterEach(() => configureSession());

const ok = (body: unknown) =>
  configureSession({ baseUrl: 'https://api.test', fetch: (async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch });
const rev = (i: number, over: Partial<PublicReview> = {}): PublicReview =>
  ({ reviewId: `review-${i}`, displayName: `Walker ${i}`, month: '2026-03', dateRecorded: true, enjoyment: 4, ...over });
const empty = { difficulty: null, enjoyment: null, safety: null, navigation: null, water: null };

describe('RouteReviews', () => {
  it('renders nothing when unavailable', async () => {
    configureSession({ baseUrl: null });
    const { container } = render(RouteReviews, { routeId: 'r1' });
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector('section')).toBeNull();
    expect(container.textContent?.trim()).toBe('');
  });
  it('shows the offline line', async () => {
    configureSession({ baseUrl: 'https://api.test', fetch: (() => Promise.reject(new TypeError('x'))) as typeof fetch });
    render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('Reviews need a connection.');
  });
  it('offline with an earlier read: the reviews show, with when they were read', async () => {
    ok({ graded: true, people: 1, summary: empty, reviews: [rev(1)] });
    const first = render(RouteReviews, { routeId: 'cached-route' });
    await screen.findByText('Walker 1');
    first.unmount();
    configureSession({ baseUrl: 'https://api.test', fetch: (() => Promise.reject(new TypeError('x'))) as typeof fetch });
    render(RouteReviews, { routeId: 'cached-route' });
    await screen.findByText(/No signal: reviews as of \d\d:\d\d today/);
    expect(screen.getByText('Walker 1')).toBeTruthy();
  });
  it('says No reviews yet', async () => {
    ok({ graded: true, people: 0, summary: empty, reviews: [] });
    render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('No reviews yet.');
  });
  it('hidden summary says Not enough reviews yet', async () => {
    ok({ graded: true, people: 2, summary: { ...empty, difficulty: { answered: 3, counts: { HARDER: 2, AS_GRADED: 1 } } }, reviews: [rev(1), rev(2)] });
    render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('2 of 3 said harder than graded');
    expect(screen.getAllByText('Not enough reviews yet')).toHaveLength(4);
  });
  it('a review note with <b> renders as literal text', async () => {
    ok({ graded: false, people: 1, summary: empty, reviews: [rev(1, { note: '<b>bold</b> steep', displayName: '<i>Sam</i>' })] });
    const { container } = render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('<b>bold</b> steep');
    expect(screen.getByText('<i>Sam</i>')).toBeTruthy();
    expect(container.querySelector('b, i')).toBeNull();
  });
  it('shows month and Date not recorded', async () => {
    ok({ graded: false, people: 2, summary: empty, reviews: [rev(1), rev(2, { month: null, dateRecorded: false }), rev(3, { month: null, dateRecorded: true })] });
    render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('March 2026');
    expect(screen.getByText('Date not recorded')).toBeTruthy();
  });
  // Svelte 5 trims whitespace at the edge of an element or block, so a space written
  // inside a <span> vanishes at compile time. Only a browser showed "BongiOctober 2026";
  // per-piece text queries pass either way, so assert the whole line's textContent.
  it('separates the name from the month, and the safety label from its note', async () => {
    ok({ graded: false, people: 1, summary: empty, reviews: [rev(1, { safety: 'MOSTLY', safetyNote: 'One exposed step' })] });
    const { container } = render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('Walker 1');
    expect(container.querySelector('.who')!.textContent).toBe('Walker 1 March 2026');
    expect([...container.querySelectorAll('.text')].map((p) => p.textContent)).toContain('What happened: One exposed step');
  });
  it('Show more reveals the rest and counts only what is listed', async () => {
    ok({ graded: false, people: 9, summary: empty, reviews: Array.from({ length: 7 }, (_, i) => rev(i + 1)) });
    render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('Walker 1');
    expect(screen.queryByText('Walker 6')).toBeNull();
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(screen.getByText('Walker 7')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull();
  });

  it('signing in or out reads the reviews again, as the new reader', async () => {
    const sent: (string | null)[] = [];
    const saved = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const } };
    let stored: typeof saved | null = saved;
    configureSession({
      baseUrl: 'https://api.test',
      storage: { load: () => stored, save: () => {}, clear: () => { stored = null; } },
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input, init);
        if (new URL(req.url).pathname.startsWith('/api/v1/auth/')) return new Response(null, { status: 204 });
        sent.push(req.headers.get('Authorization'));
        return new Response(JSON.stringify({ graded: false, people: 1, summary: empty, reviews: [rev(1)] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch
    });
    render(RouteReviews, { routeId: 'r1' });
    await screen.findByText('Walker 1');
    expect(sent).toEqual([null]);
    restoreSession();
    await waitFor(() => expect(sent).toEqual([null, 'Bearer a']));
    await signOut();
    await waitFor(() => expect(sent).toEqual([null, 'Bearer a', null]));
  });

  describe('Report', () => {
    const empty2 = { difficulty: null, enjoyment: null, safety: null, navigation: null, water: null };
    let posted: unknown[];
    function signedIn(reviews: PublicReview[]) {
      posted = [];
      const saved = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const } };
      const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input, init);
        if (req.method === 'POST') { posted.push(await req.json()); return new Response(null, { status: 204 }); }
        return new Response(JSON.stringify({ graded: false, people: reviews.length, summary: empty2, reviews }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch;
      configureSession({ baseUrl: 'https://api.test', storage: { load: () => saved, save: () => {}, clear: () => {} }, fetch: f });
      restoreSession();
    }
    const own = { id: 'review-2', routeId: 'r1', owner: 'u1', title: '', description: '', hideEnds: false, trackId: null, date: null, notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null, updatedAt: '2026-01-01T00:00:00.000Z', deleted: false, pending: false } as const;

    it('is not offered when signed out', async () => {
      ok({ graded: false, people: 1, summary: empty2, reviews: [rev(1)] });
      render(RouteReviews, { routeId: 'r1' });
      await screen.findByText('Walker 1');
      expect(screen.queryByRole('button', { name: /^Report/ })).toBeNull();
    });

    it('is offered on other people\'s reviews but not on your own', async () => {
      await replaceAll({ hikes: [own], routeNotes: [] });
      signedIn([rev(1), rev(2)]);
      render(RouteReviews, { routeId: 'r1' });
      await screen.findByText('Walker 1');
      expect(screen.getByRole('button', { name: "Report Walker 1's review" })).toBeTruthy();
      expect(screen.queryByRole('button', { name: "Report Walker 2's review" })).toBeNull();
      await replaceAll({ hikes: [], routeNotes: [] });
    });

    it('reporting a review sends it as a hike, with no block option, and the review leaves the list at once', async () => {
      await replaceAll({ hikes: [], routeNotes: [] });
      signedIn([rev(1), rev(2)]);
      render(RouteReviews, { routeId: 'r1' });
      await screen.findByText('Walker 1');
      await fireEvent.click(screen.getByRole('button', { name: "Report Walker 1's review" }));
      expect(screen.getByRole('heading', { name: "Report Walker 1's review" })).toBeTruthy();
      expect(screen.queryByRole('checkbox')).toBeNull();
      await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
      await waitFor(() => expect(screen.queryByText('Walker 1')).toBeNull());
      expect(posted).toEqual([{ targetType: 'HIKE', targetId: 'review-1', reason: 'SPAM' }]);
      expect(screen.getByText('Walker 2')).toBeTruthy();
      expect(within(screen.getByRole('dialog')).getByText(/Thanks/)).toBeTruthy();
    });

    it('Escape while the report is sending keeps the dialog, and the review still leaves the list', async () => {
      await replaceAll({ hikes: [], routeNotes: [] });
      let release: () => void = () => {};
      const held = new Promise<void>((r) => { release = r; });
      const saved = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const } };
      const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input, init);
        if (req.method === 'POST') { await held; return new Response(null, { status: 204 }); }
        return new Response(JSON.stringify({ graded: false, people: 2, summary: empty2, reviews: [rev(1), rev(2)] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch;
      configureSession({ baseUrl: 'https://api.test', storage: { load: () => saved, save: () => {}, clear: () => {} }, fetch: f });
      restoreSession();
      render(RouteReviews, { routeId: 'r1' });
      await screen.findByText('Walker 1');
      await fireEvent.click(screen.getByRole('button', { name: "Report Walker 1's review" }));
      await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
      await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(screen.getByRole('dialog')).toBeTruthy();
      release();
      await waitFor(() => expect(screen.queryByText('Walker 1')).toBeNull());
      expect(screen.getByText('Walker 2')).toBeTruthy();
    });
  });

  it("a reviewer's name opens their profile for a signed-in reader, when the review says who they are", async () => {
    const body = { graded: true, people: 2, summary: empty, reviews: [rev(1, { userId: 'p 1' }), rev(2, { displayName: 'Former member' })] };
    const s = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'T', initials: 'T', role: 'USER' as const } };
    configureSession({ baseUrl: 'https://api.test', storage: { load: () => s, save: () => {}, clear: () => {} },
      fetch: (async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch });
    restoreSession();
    render(RouteReviews, { routeId: 'r1' });
    expect((await screen.findByRole('link', { name: 'Walker 1' })).getAttribute('href')).toBe('/profile?id=p%201');
    expect(screen.queryByRole('link', { name: 'Former member' })).toBeNull();
  });
});
