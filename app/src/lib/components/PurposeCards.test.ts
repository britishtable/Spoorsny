import { render, screen, fireEvent } from '@testing-library/svelte';
import { expect, it, vi } from 'vitest';
import PurposeCards from './PurposeCards.svelte';

it('names each choice with its count, says when there are none, and still lets it be chosen', async () => {
  const onchoose = vi.fn();
  render(PurposeCards, { props: { counts: { 'multi-day': 1, scrambles: 0 }, onchoose } });
  expect(screen.getByRole('button', { name: 'Multi-day hikes, 1 hike' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Explore' })).toBeTruthy(); // still loading: no count
  await fireEvent.click(screen.getByRole('button', { name: 'Scrambles, None here yet' }));
  expect(onchoose).toHaveBeenCalledWith('scrambles');
});
