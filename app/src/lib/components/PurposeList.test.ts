import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import PurposeList from './PurposeList.svelte';
import { entry, def } from './area-fixtures.test-helpers';

const rows = [
  entry('a', ['x'], { title: 'Alpha', grade: '1 *' }),
  entry('b', ['x'], { title: 'Beta', grade: '2 **' }),
  entry('c', ['x'], { title: 'Gamma', grade: '3' })
];

const mount = (over: Record<string, unknown> = {}) => {
  const onback = vi.fn();
  const onclear = vi.fn();
  render(PurposeList, {
    props: { label: 'Scrambles', rows, doneIds: new Set<string>(), area: null, regionName: 'Cape Town', onback, onclear, ...over }
  });
  return { onback, onclear };
};

describe('PurposeList', () => {
  it('lists the rows in the order given under a region heading', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Scrambles in Cape Town · 3' })).toBeTruthy();
    const links = screen.getAllByTestId('route-link');
    expect(links.map((l) => l.textContent)).toEqual([
      expect.stringContaining('Alpha'),
      expect.stringContaining('Beta'),
      expect.stringContaining('Gamma')
    ]);
    expect(links[0].firstElementChild).toBe(screen.getAllByTestId('row-grade')[0]);
    expect(screen.getAllByTestId('row-grade').map((c) => c.textContent)).toEqual(['1 ★, one star', '2 ★★, two stars', '3']);
    expect(screen.queryByRole('button', { name: /All of/ })).toBeNull();
  });

  it("names the area entered, with a way back to the region", async () => {
    const { onback } = mount({ area: def('lh', "Lion's Head", null) });
    expect(screen.getByRole('heading', { name: "Scrambles in Lion's Head · 3" })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: '← All of Cape Town' }));
    expect(onback).toHaveBeenCalledTimes(1);
  });

  it('with no rows and no area, says so and offers to show everything', async () => {
    const { onclear } = mount({ rows: [] });
    expect(screen.getByText('No scrambles at this grade in Cape Town.')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(onclear).toHaveBeenCalledTimes(1);
  });

  it('with no rows in an area, says so and offers the way back, not Show everything', async () => {
    const { onback } = mount({ rows: [], area: def('lh', "Lion's Head", null) });
    expect(screen.getByText("No scrambles at this grade in Lion's Head.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show everything' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: '← All of Cape Town' }));
    expect(onback).toHaveBeenCalledTimes(1);
  });
  it('offers "the one" when the other region has a single route', () => {
    mount({ rows: [], elsewhere: { regionId: 'hex-river', regionName: 'Hex River', count: 1 }, onregion: vi.fn() });
    expect(screen.getByRole('button', { name: 'See the one in Hex River' })).toBeTruthy();
  });

  const primaries = () => [...document.querySelectorAll('.ks-btn-primary')].map((b) => b.textContent?.replace(/\s+/g, ' ').trim());

  it('with none here but some in another region, the one action is that region', async () => {
    const onregion = vi.fn();
    mount({ rows: [], elsewhere: { regionId: 'hex-river', regionName: 'Hex River', count: 2 }, onregion });
    expect(screen.getByText('No scrambles at this grade in Cape Town.').tagName).toBe('P');
    expect(primaries()).toEqual(['See the 2 in Hex River']);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await fireEvent.click(screen.getByRole('button', { name: 'See the 2 in Hex River' }));
    expect(onregion).toHaveBeenCalledWith('hex-river');
  });

  it('with none in any region, the one action is Show everything', () => {
    mount({ rows: [] });
    expect(primaries()).toEqual(['Show everything']);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
