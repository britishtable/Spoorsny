import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import LengthControl from './LengthControl.svelte';
import type { GradeRange } from '../data/grade';

const NAMES = ['Under 2 km', '2–5 km', '5–10 km', 'Over 10 km'];
const mount = (value: GradeRange) => {
  const onchange = vi.fn();
  render(LengthControl, { props: { value, onchange } });
  return onchange;
};
const pressed = () => NAMES.map((n) => screen.getByRole('button', { name: n }).getAttribute('aria-pressed'));

describe('LengthControl', () => {
  it('is a group labelled Line length, every band pressed for every length', () => {
    mount({ lo: 1, hi: 4 });
    expect(screen.getByRole('group', { name: 'Line length' })).toBeTruthy();
    expect(pressed()).toEqual(['true', 'true', 'true', 'true']);
  });

  it('shows a narrower range as its pressed bands', () => {
    mount({ lo: 2, hi: 3 });
    expect(pressed()).toEqual(['false', 'true', 'true', 'false']);
  });

  it('with every length shown, a press asks for that length alone, an end one too', async () => {
    const onchange = mount({ lo: 1, hi: 4 });
    await fireEvent.click(screen.getByRole('button', { name: '2–5 km' }));
    expect(onchange).toHaveBeenLastCalledWith({ lo: 2, hi: 2 });
    await fireEvent.click(screen.getByRole('button', { name: 'Under 2 km' }));
    expect(onchange).toHaveBeenLastCalledWith({ lo: 1, hi: 1 });
  });

  it('stretches to a band outside the range', async () => {
    const onchange = mount({ lo: 2, hi: 2 });
    await fireEvent.click(screen.getByRole('button', { name: 'Over 10 km' }));
    expect(onchange).toHaveBeenLastCalledWith({ lo: 2, hi: 4 });
  });
});
