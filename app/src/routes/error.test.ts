import { render, screen } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  page: { status: 404, url: new URL('http://localhost/nope'), error: { message: 'Not Found' } as { message: string } | null }
}));
vi.mock('$app/state', () => state);

import ErrorPage from './+error.svelte';

describe('the error page', () => {
  beforeEach(() => {
    state.page.status = 404;
    state.page.error = { message: 'Not Found' };
  });

  it('says a removed route is not in Spoorsny any more, and offers the way back to the map', () => {
    state.page.url = new URL('http://localhost/route/gone-route');
    render(ErrorPage);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("That route isn't in Spoorsny any more");
    expect(screen.getByRole('link', { name: 'Back to the map' }).getAttribute('href')).toBe('/');
    expect(screen.getByText(/search the map/i)).toBeTruthy();
    expect(screen.queryByText('Not Found')).toBeNull();
  });

  it('says an unknown page is not here', () => {
    state.page.url = new URL('http://localhost/no-such-page');
    render(ErrorPage);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("There's no page here");
  });

  it('owns up to anything else without the bare status code', () => {
    state.page.status = 500;
    state.page.url = new URL('http://localhost/route/x');
    render(ErrorPage);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Something went wrong on this page");
  });
});
