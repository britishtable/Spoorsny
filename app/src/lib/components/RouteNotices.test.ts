import { render, screen } from '@testing-library/svelte';
import { describe, it, expect, beforeEach } from 'vitest';
import RouteNotices from './RouteNotices.svelte';
import { refreshNotices } from '../data/notices';

const notices = {
  version: 1, updatedAt: '2026-12-22T06:00:00Z',
  notices: [
    { id: 'a', kind: 'closed', routeIds: ['r1'], text: 'Closed above the waterfall after storm damage.',
      source: 'SANParks', sourceUrl: 'https://www.sanparks.org/', from: '2020-01-01', until: null, checked: '2026-12-22' },
    { id: 'b', kind: 'advice', routeIds: ['r2'], text: 'Elsewhere.', source: 'City', from: '2020-01-01', until: null, checked: '2026-12-22' }
  ]
};

beforeEach(async () => {
  localStorage.clear();
  await refreshNotices((async () => new Response(JSON.stringify(notices), { status: 200 })) as typeof fetch, new Date());
});

describe('RouteNotices', () => {
  it("shows the route's notice in its source's words, with the source and when it was checked", () => {
    render(RouteNotices, { routeId: 'r1' });
    const box = screen.getByRole('note');
    expect(box.textContent).toContain('Closed');
    expect(box.textContent).toContain('Closed above the waterfall after storm damage.');
    expect(box.textContent).toContain('SANParks');
    expect(box.textContent).toContain('checked 22 Dec 2026');
    expect(screen.getByRole('link', { name: 'SANParks' }).getAttribute('href')).toBe('https://www.sanparks.org/');
    expect(box.textContent).not.toContain('Elsewhere.');
  });

  it('shows nothing for a route with no notice', () => {
    const { container } = render(RouteNotices, { routeId: 'r3' });
    expect(container.textContent?.trim()).toBe('');
  });
});
