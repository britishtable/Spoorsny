import { render, screen, fireEvent } from '@testing-library/svelte';
import { expect, it, vi } from 'vitest';
import PurposeCards from './PurposeCards.svelte';
import { purposeOpen } from './purpose-cards';

it('names each choice with its count, and lets one with something to show be chosen', async () => {
  const onchoose = vi.fn();
  render(PurposeCards, { props: { counts: { 'multi-day': 1, scrambles: 0 }, regionName: 'Garden Route', onchoose } });
  expect(screen.getByRole('button', { name: 'Explore' })).toBeTruthy(); // still loading: no count
  await fireEvent.click(screen.getByRole('button', { name: 'Multi-day hikes, 1 hike' }));
  expect(onchoose).toHaveBeenCalledWith('multi-day');
});

// Review Focus 5: Scrambles where nothing is graded never opens an empty list. The owner chose to
// hide such a card (2026-12-23) rather than show it greyed out.
it('a purpose with nothing in the region and no overview is not shown', () => {
  render(PurposeCards, { props: { counts: { 'multi-day': 1, scrambles: 0 }, regionName: 'Garden Route', onchoose: vi.fn() } });
  expect(screen.queryByRole('button', { name: /^Scrambles/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Multi-day hikes, 1 hike' })).toBeTruthy();
});

it('a purpose with an overview stays choosable with an empty list: the overview is something to show', async () => {
  const onchoose = vi.fn();
  render(PurposeCards, { props: { counts: { scrambles: 0 }, overviews: { scrambles: true }, regionName: 'Garden Route', onchoose } });
  const card = screen.getByRole('button', { name: 'Scrambles, None in Garden Route yet' });
  expect(card.getAttribute('aria-disabled')).toBeNull();
  await fireEvent.click(card);
  expect(onchoose).toHaveBeenCalledWith('scrambles');
});

it('purposeOpen: open with something to list or an overview; unknown while loading', () => {
  expect(purposeOpen(3, false)).toBe(true);
  expect(purposeOpen(0, true)).toBe(true);
  expect(purposeOpen(0, false)).toBe(false);
  expect(purposeOpen(undefined, false)).toBe(null);
});

it('lists Day hikes first, with its routes counted', async () => {
  const onchoose = vi.fn();
  render(PurposeCards, { props: { counts: { 'day-hikes': 124, 'multi-day': 0, scrambles: 97, explore: 67 }, regionName: 'Cape Town', onchoose } });
  const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
  expect(names).toEqual(['Day hikes, 124 routes', 'Scrambles, 97 routes', 'Explore, 67 places']);
  await fireEvent.click(screen.getByRole('button', { name: 'Day hikes, 124 routes' }));
  expect(onchoose).toHaveBeenCalledWith('day-hikes');
});
