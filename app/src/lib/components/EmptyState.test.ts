import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import EmptyState from './EmptyState.svelte';

describe('EmptyState', () => {
  it('shows the sentence', () => {
    render(EmptyState, { text: 'No hikes yet.' });
    expect(screen.getByText('No hikes yet.').tagName).toBe('P');
  });

  it('renders an href action as a primary link', () => {
    render(EmptyState, { text: 'No hikes yet.', action: { label: 'Find a route', href: '/routes' } });
    const link = screen.getByRole('link', { name: 'Find a route' });
    expect(link.getAttribute('href')).toBe('/routes');
    expect(link.classList.contains('ks-btn')).toBe(true);
    expect(link.classList.contains('ks-btn-primary')).toBe(true);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders a run action as a primary button that calls it', async () => {
    const run = vi.fn();
    render(EmptyState, { text: 'Filters hide every route.', action: { label: 'Clear filters', run } });
    const button = screen.getByRole('button', { name: 'Clear filters' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.classList.contains('ks-btn')).toBe(true);
    expect(button.classList.contains('ks-btn-primary')).toBe(true);
    await fireEvent.click(button);
    expect(run).toHaveBeenCalledOnce();
  });

  it('renders no button or link without an action', () => {
    render(EmptyState, { text: 'Nothing here.' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
