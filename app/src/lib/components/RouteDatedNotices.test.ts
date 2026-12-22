import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import RouteDatedNotices from './RouteDatedNotices.svelte';
import type { RouteNotice } from '../data/route-notices';

const source = { title: 'Cederberg Visitor Update - CapeNature', url: 'https://www.capenature.co.za/u.pdf' };
const today = new Date('2026-12-22T10:00:00Z');
const closure: RouteNotice = { kind: 'closure', text: "'CLOSED'", source, date: '2026-12-10', checked: '2026-12-22' };
const guide: RouteNotice = { kind: 'guide', text: "'Currently (May 2018) the path is CLOSED'", source, date: '2018-05', checked: '2026-12-22' };

describe('RouteDatedNotices', () => {
  it('says each notice by its date, in its source\'s words, with its source and when it was checked', () => {
    render(RouteDatedNotices, { notices: [closure, guide], today });
    const box = screen.getByRole('note', { name: 'Closure notice of 10 December 2026' });
    expect(box.textContent).toContain("'CLOSED'");
    expect(box.querySelector('a')?.getAttribute('href')).toBe(source.url);
    expect(box.textContent).toContain('checked 22 December 2026');
    expect(screen.getByRole('note', { name: "Guide's note of May 2018 (may have changed)" })).toBeTruthy();
  });
  it('sets a closure apart from a note', () => {
    render(RouteDatedNotices, { notices: [closure, guide], today });
    expect(screen.getByRole('note', { name: /^Closure/ }).classList.contains('closure')).toBe(true);
    expect(screen.getByRole('note', { name: /^Guide/ }).classList.contains('closure')).toBe(false);
  });
  it('says nothing when there are none', () => {
    const { container } = render(RouteDatedNotices, { notices: [], today });
    expect(container.querySelector('[role="note"]')).toBeNull();
  });
});
