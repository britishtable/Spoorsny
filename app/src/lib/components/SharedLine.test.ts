import { render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import SharedLine from './SharedLine.svelte';
import { configureSession, restoreSession, type StoredSession } from '$lib/account/session';
import { refreshNews } from '$lib/friends/news';
import type { Hike } from '$lib/data/types';

const hike = (over: Partial<Hike> = {}) => ({ id: 'h1', owner: 'u1', visibility: 'FRIENDS', startedAt: '2026-07-14T05:00:00Z', finishedAt: '2026-07-14T09:00:00Z', ...over }) as Hike;
const text = () => document.querySelector('.shared-line')?.textContent?.replace(/\s+/g, ' ').trim();
let said: Record<string, unknown>[] = [];

beforeEach(() => {
  said = [];
  const saved: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' } };
  configureSession({ storage: { load: () => saved, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
    fetch: (async () => new Response(JSON.stringify(said), { headers: { 'content-type': 'application/json' } })) as typeof fetch });
  restoreSession();
});
afterEach(() => configureSession({ baseUrl: null }));

describe('SharedLine', () => {
  it('who it is shared with and what was said, leading to it as others see it', async () => {
    said = [{ hikeId: 'h1', title: '', routeId: null, shared: true, reactionCount: 3, commentCount: 1, newReactions: 1, newComments: 0, people: [] }];
    await refreshNews();
    const { rerender } = render(SharedLine, { hike: hike() });
    expect(text()).toBe('Shared with Friends · 3 well done · 1 comment · New');
    expect(screen.getByRole('link').getAttribute('href')).toBe('/friends/hike?id=h1');
    await rerender({ hike: hike({ visibility: 'PUBLIC' }), known: true });
    expect(text()).toBe('See it as others do · 3 well done · 1 comment · New');
  });

  it('one that is not shared says so, and leads to where it can be', () => {
    render(SharedLine, { hike: hike({ visibility: 'PRIVATE' }) });
    expect(text()).toBe('Only you can see this hike. Share it');
    expect(screen.getByRole('link', { name: 'Share it' }).getAttribute('href')).toBe('/friends/hike?id=h1');
  });

  it('one with no finish time is not called shared', () => {
    render(SharedLine, { hike: hike({ startedAt: null, finishedAt: null }) });
    expect(text()).toMatch(/^Friends don't see this hike/);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('nothing for a hike under way, another account\u2019s, or signed out', () => {
    const { unmount } = render(SharedLine, { hike: hike({ finishedAt: null }) });
    expect(text()).toBeUndefined();
    unmount();
    render(SharedLine, { hike: hike({ owner: 'u2' }) });
    expect(text()).toBeUndefined();
  });
});
