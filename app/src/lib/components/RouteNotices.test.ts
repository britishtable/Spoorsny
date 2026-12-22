import { render, screen } from '@testing-library/svelte';
import { describe, it, expect, beforeEach } from 'vitest';
import RouteNotices from './RouteNotices.svelte';
import { refreshNotices } from '../data/notices';

const notices = {
  version: 1, updatedAt: '2099-01-01T00:00:00Z',
  notices: [
    { id: 'a', kind: 'closed', routeIds: ['r1'], text: 'Closed above the waterfall after storm damage.',
      source: 'SANParks', sourceUrl: 'https://www.sanparks.org/', from: '2020-01-01', until: null, checked: '2026-12-22' },
    { id: 'b', kind: 'advice', routeIds: ['r2'], text: 'Elsewhere.', source: 'City', from: '2020-01-01', until: null, checked: '2026-12-22' },
    { id: 'c', kind: 'guide', routeIds: ['r4'], text: "'The path to Wally's Cave is CLOSED.'", source: 'Mountain Meanders',
      sourceTitle: "Lion's Head B - Mountain Meanders", sourceUrl: 'https://sites.google.com/site/mountainmeanderswiki/x',
      date: '2020-11', from: '2020-11-01', until: null, checked: '2026-12-22' },
    { id: 'd', kind: 'closed', routeIds: ['r4'], text: 'The Jeep Track is closed.', source: 'SANParks',
      date: '2026-04-16', from: '2026-04-20', until: null, expectedUntil: '2026-06-20', mayHaveChanged: true, checked: '2026-12-22' }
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

  it('names each notice by its own date, closures first, and says when it may have changed', () => {
    render(RouteNotices, { routeId: 'r4' });
    const [first, second] = screen.getAllByRole('note');
    expect(first.getAttribute('aria-label')).toBe('Closure notice of 16 April 2026 (may have changed)');
    expect(first.textContent).toContain('expected to end 20 Jun 2026');
    expect(second.getAttribute('aria-label')).toBe("Guide's note of November 2020 (may have changed)");
    expect(screen.getByRole('link', { name: "Lion's Head B - Mountain Meanders" })).toBeTruthy();
    expect(second.classList.contains('closed')).toBe(false);
  });

  it('shows nothing for a route with no notice', () => {
    const { container } = render(RouteNotices, { routeId: 'r3' });
    expect(container.textContent?.trim()).toBe('');
  });
});
