import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import RouteRow from './RouteRow.svelte';
import type { RouteIndexEntry } from '../data/types';
import { selection, clearSelection } from '../map/selection';
import { refreshNotices } from '../data/notices';

const located: RouteIndexEntry = { id: 'a', title: 'Blind Gully', area: ['x'],
  coords: { lat: 0, lon: 0, zoom: 1 }, coordsSource: 'crawl', coordsAccuracyM: null, coordsOsm: null,
  mentionedPaths: [],
  hasLine: false,
  grade: '3 ***', gradeSource: 'label', graded: true, time: null, heightGain: null, isFullEntry: true, source: 'mountain-meanders', difficulty: null };

describe('RouteRow', () => {
  it('shows OSM difficulty, shortened, for a route the guide does not grade', () => {
    render(RouteRow, { route: { ...located, grade: null, graded: false, source: 'openstreetmap', difficulty: 'Mountain hiking (SAC T2)' }, done: false });
    const d = screen.getByTitle('Mountain hiking (SAC T2)');
    expect(d.textContent).toBe('T2');
  });
  it('keeps the guide grade where there is one', () => {
    render(RouteRow, { route: { ...located, difficulty: 'Mountain hiking (SAC T2)' }, done: false });
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.queryByText('T2')).toBeNull();
  });
  it('leads with the grade and stars, and none of the prose, when asked to', () => {
    render(RouteRow, {
      route: { ...located, grade: '3 *** Mainly Grade 2 with a few Grade 3 moves' }, done: false, lead: 'grade'
    });
    expect(screen.queryByText(/Mainly/)).toBeNull();
    const row = screen.getByTestId('route-link');
    const cell = screen.getByTestId('row-grade');
    expect(row.firstElementChild).toBe(cell);
    // Seen as "3 ★★★", never the guide's raw asterisks; heard as "3, three stars".
    expect(cell.textContent).toBe('3 ★★★, three stars');
    const glyphs = cell.querySelector('[aria-hidden="true"]');
    expect(glyphs?.textContent).toBe('★★★');
    // No second grade at the end of the row: the one "3" in it is the leading cell's.
    expect(within(row).getAllByText('3')).toEqual([cell]);
  });
  it('says one star in the singular, and a grade without stars as itself', () => {
    const { unmount } = render(RouteRow, { route: { ...located, grade: '1 *' }, done: false, lead: 'grade' });
    expect(screen.getByTestId('row-grade').textContent).toBe('1 ★, one star');
    unmount();
    render(RouteRow, { route: { ...located, grade: '4/5' }, done: false, lead: 'grade' });
    expect(screen.getByTestId('row-grade').textContent).toBe('4/5');
    expect(screen.getByTestId('row-grade').querySelector('[aria-hidden="true"]')).toBeNull();
  });
  it('links to the route page and shows the title', () => {
    render(RouteRow, { route: located, done: false });
    const link = screen.getByRole('link', { name: /Blind Gully/ });
    expect(link.getAttribute('href')).toContain('/route/a');
  });
  it('marks done routes', () => {
    render(RouteRow, { route: located, done: true });
    expect(screen.getByLabelText('done')).toBeTruthy();
  });
  it('flags routes with no location', () => {
    render(RouteRow, { route: { ...located, coords: null, coordsSource: null }, done: false });
    expect(screen.getByLabelText('no location')).toBeTruthy();
  });

  it('flags an approximate location distinctly from an absent one', () => {
    // Three states, three appearances: approximate is not the same as absent,
    // and both differ from a surveyed position. Before Phase 4c an area-approx
    // route was gated out of the data entirely and so wore the "no location"
    // glyph, which is now the wrong claim -- it has a location, just a loose one.
    render(RouteRow, {
      route: { ...located, coordsSource: 'area-approx', coordsAccuracyM: 3911 },
      done: false
    });
    expect(screen.getByLabelText('approximate location')).toBeTruthy();
    expect(screen.queryByLabelText('no location')).toBeNull();
  });

  it('gives a surveyed route no location glyph at all', () => {
    render(RouteRow, { route: located, done: false });
    expect(screen.queryByLabelText('no location')).toBeNull();
    expect(screen.queryByLabelText('approximate location')).toBeNull();
  });
});

beforeEach(() => clearSelection());

describe('RouteRow selection wiring', () => {
  it('reports a hover to the selection store', async () => {
    render(RouteRow, { route: located, done: false });
    await fireEvent.mouseEnter(screen.getByTestId('route-link'));
    expect(get(selection).hoveredId).toBe('a');
  });

  it('clears the hover on mouse leave', async () => {
    render(RouteRow, { route: located, done: false });
    const row = screen.getByTestId('route-link');
    await fireEvent.mouseEnter(row);
    await fireEvent.mouseLeave(row);
    expect(get(selection).hoveredId).toBeNull();
  });

  it('reports a click as a selection', async () => {
    render(RouteRow, { route: located, done: false });
    await fireEvent.click(screen.getByTestId('route-link'));
    expect(get(selection).selectedId).toBe('a');
  });

  it('marks itself current when it is the selected row', async () => {
    render(RouteRow, { route: located, done: false });
    await fireEvent.click(screen.getByTestId('route-link'));
    expect(screen.getByTestId('route-link').getAttribute('aria-current')).toBe('true');
  });

  it('does not claim to be current merely because it is hovered', async () => {
    // aria-current marks a single current item; a transient hover is not that.
    render(RouteRow, { route: located, done: false });
    const row = screen.getByTestId('route-link');
    await fireEvent.mouseEnter(row);
    expect(row.getAttribute('aria-current')).toBeNull();
    expect(row.className).toContain('hovered');
  });

  it('shows hover and selection as different states', async () => {
    render(RouteRow, { route: located, done: false });
    const row = screen.getByTestId('route-link');
    await fireEvent.click(row);
    // Selecting clears the hover, so only the selected class remains.
    expect(row.className).toContain('selected');
    expect(row.className).not.toContain('hovered');
  });

  it('still links to the route page', () => {
    render(RouteRow, { route: located, done: false });
    expect(screen.getByTestId('route-link').getAttribute('href')).toContain('/route/a');
  });
});

describe('RouteRow click behaviour with a preview panel', () => {
  function clickWith(init: MouseEventInit): MouseEvent {
    render(RouteRow, { route: located, done: false });
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    screen.getByTestId('route-link').dispatchEvent(ev);
    return ev;
  }

  it('suppresses navigation on a plain click, so the preview can open in place', () => {
    // The panel now previews the route without leaving the map; navigating on
    // every click would replace that preview before it could be read.
    const ev = clickWith({});
    expect(ev.defaultPrevented).toBe(true);
    expect(get(selection).selectedId).toBe('a');
  });

  it.each([
    ['ctrlKey', { ctrlKey: true }],
    ['metaKey', { metaKey: true }],
    ['shiftKey', { shiftKey: true }],
    ['altKey', { altKey: true }]
  ])('lets a %s click navigate as an ordinary link', (_name, init) => {
    // This is why the row stays an <a href> rather than becoming a <button>:
    // open-in-new-tab/window and "copy link address" keep working.
    const ev = clickWith(init);
    expect(ev.defaultPrevented).toBe(false);
  });

  it("says a hike's closure notice on its row wherever the row is listed, with no list passing it in", () => {
    const closure = { text: 'Closed.', date: '2026-05-27', source: { title: 'Notice', url: 'https://example.org/n.pdf' } };
    const multiDay = { hike: 'c', days: 5, distanceM: 71124, ascentM: 3165, sleeps: 4, basis: 'osm' as const, walked: null,
      publishedDistancesM: null, sleepKind: null, closure };
    render(RouteRow, { route: { ...located, multiDay }, done: false });
    expect(screen.getByTestId('route-link').querySelector('.caveat')?.textContent).toBe('Closure notice of 27 May 2026 (may have changed)');
  });
  it("says a route's own closure from the published notices on its row, and nothing for an update or a guide's note", async () => {
    const n = { text: "'CLOSED'", source: 'CapeNature', date: '2025', from: '2025-01-01', until: null, checked: '2026-12-22' };
    const file = { version: 1, updatedAt: '2099-01-01T00:00:00Z', notices: [
      { ...n, id: 'c', kind: 'closed', routeIds: ['a'] },
      { ...n, id: 'g', kind: 'guide', routeIds: ['b'] },
      { ...n, id: 'u', kind: 'advice', routeIds: ['b'] }
    ] };
    localStorage.clear();
    await refreshNotices((async () => new Response(JSON.stringify(file), { status: 200 })) as typeof fetch);
    render(RouteRow, { route: located, done: false });
    expect(screen.getByTestId('route-link').querySelector('.caveat')?.textContent).toBe('Closure notice of 2025 (may have changed)');
    render(RouteRow, { route: { ...located, id: 'b' }, done: false });
    expect(screen.getAllByText(/Closure notice/)).toHaveLength(1);
    localStorage.clear();
    await refreshNotices((async () => { throw new TypeError('offline'); }) as typeof fetch);
  });
  it('says no closure on a route without one', () => {
    render(RouteRow, { route: located, done: false });
    expect(screen.queryByText(/Closure notice/)).toBeNull();
  });
});

