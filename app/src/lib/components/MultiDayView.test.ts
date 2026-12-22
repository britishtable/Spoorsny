import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import MultiDayView from './MultiDayView.svelte';
import { entry } from './area-fixtures.test-helpers';
import { FULL_RANGE } from '../data/purposes';
import type { MultiDaySummary } from '../data/multi-day';

const summary = (over: Partial<MultiDaySummary> = {}): MultiDaySummary => ({
  hike: 'h', days: 4, distanceM: 26064, ascentM: 2462, sleeps: 3, basis: 'walked', walked: '2026-12', publishedDistancesM: null, sleepKind: 'hut', closure: null, ...over
});
const at = { coords: { lat: -33.5, lon: 19.4, zoom: 12 }, coordsSource: 'line' as const };
const hikes = [
  entry('osm-14139322', ['hex-river'], { ...at, title: 'Arangieskop Trail', multiDay: summary({ days: 2, sleeps: 1, distanceM: 17174, publishedDistancesM: [9500, 11400] }) }),
  entry('hex-river--hex-traverse', ['hex-river'], { ...at, title: 'Hex traverse: Fairy Glen to Waaihoek', multiDay: summary() })
];

const mount = (over: Record<string, unknown> = {}) => {
  const props = {
    purpose: { id: 'multi-day' as const, grades: FULL_RANGE }, routes: hikes, places: [], centre: [0, 0] as [number, number],
    area: null, regionName: 'Hex River', doneIds: new Set<string>(), stepUp: null, elsewhere: null,
    onchange: vi.fn(), onback: vi.fn(), onclear: vi.fn(), onplace: vi.fn(), onregion: vi.fn(), ...over
  };
  render(MultiDayView, { props });
  return props;
};

describe('MultiDayView', () => {
  it("lists the region's hikes under its heading, each with its days, distance and nights", () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Multi-day hikes in Hex River · 2' })).toBeTruthy();
    const rows = screen.getAllByTestId('route-link');
    expect(rows.map((r) => r.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Arangieskop Trail2 days · 9.5 + 11.4 km published · 1 hut',
      'Hex traverse: Fairy Glen to Waaihoek4 days · 26.1 km · 3 huts'
    ]);
    expect(rows[1].getAttribute('href')).toBe('/route/hex-river--hex-traverse');
  });

  it('says there are none here yet, and offers only the region that has some', async () => {
    const p = mount({ routes: [], regionName: 'Cape Town', elsewhere: { regionId: 'hex-river', regionName: 'Hex River', count: 2 } });
    expect(screen.getByText('No multi-day hikes in Cape Town yet.')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'See the 2 in Hex River' }));
    expect(p.onregion).toHaveBeenCalledWith('hex-river');
    // One action: the region that has some. Everything is the purpose control's.
    expect(screen.queryByRole('button', { name: 'Show everything' })).toBeNull();
  });

  it('offers no region when none has any', () => {
    mount({ routes: [], regionName: 'Cape Town' });
    expect(screen.queryByRole('button', { name: /^\d+ in / })).toBeNull();
  });

  it("marks a hike under a closure notice on its row, by the notice's date", () => {
    const closure = { text: 'Closed.', date: '2026-05-27', source: { title: 'Notice', url: 'https://example.org/n.pdf' } };
    const closed = entry('cederberg--c', ['cederberg'], { ...at, title: 'Circuit', multiDay: summary({ days: 5, closure }) });
    mount({ routes: [closed] });
    const row = screen.getByTestId('route-link');
    expect(row.textContent).toContain('Closure notice of 27 May 2026 (may have changed)');
    expect(row.querySelector('.caveat')?.textContent).toBe('Closure notice of 27 May 2026 (may have changed)');
  });

  it('marks no row whose hike has no closure', () => {
    mount();
    expect(screen.queryByText(/Closure notice/)).toBeNull();
  });
});
