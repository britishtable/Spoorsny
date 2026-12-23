import { render, screen, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HikeNotice from './HikeNotice.svelte';

const h = vi.hoisted(() => ({
  session: null as unknown as import('svelte/store').Writable<unknown>,
  dismiss: vi.fn()
}));
vi.mock('$lib/hike/session.svelte', async () => {
  const { writable } = await import('svelte/store');
  h.session = writable(null);
  return { hikeSession: h.session, dismissNotice: h.dismiss };
});

const item = { id: 'b', name: 'Breakfast Rock' };
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const root = () => screen.queryByTestId('hike-notice');
const show = (notice: unknown, onread = vi.fn()) => {
  h.session.set({ notice });
  return render(HikeNotice, { onread });
};

beforeEach(() => {
  h.dismiss.mockReset();
  h.session.set(null);
});
afterEach(() => vi.useRealTimers());

describe('HikeNotice', () => {
  it('is empty with no notice', () => {
    show(null);
    expect(root()).toBeNull();
  });
  it('says what is close', () => {
    show({ kind: 'close', item, inM: 52, text: 'Breakfast Rock, 50 m ahead, on your left' });
    expect(text(root()!.querySelector('span')!)).toBe('Breakfast Rock, 50 m ahead, on your left');
    expect(screen.queryByRole('button', { name: 'Read about it' })).toBeNull();
  });
  it('names what was passed while off', () => {
    show({ kind: 'passed-while-off', items: [item], text: 'Passed while your screen was off: Breakfast Rock' });
    expect(text(root()!.querySelector('span')!)).toBe('Passed while your screen was off: Breakfast Rock');
  });
  it('offers to read about a passed one, until its time is up', async () => {
    vi.useFakeTimers();
    const onread = vi.fn();
    show({ kind: 'passed', item, text: 'Passed Breakfast Rock · Read about it', until: Date.now() + 30_000 }, onread);
    expect(text(root()!.querySelector('span')!)).toBe('Passed Breakfast Rock');
    await fireEvent.click(screen.getByRole('button', { name: 'Read about it' }));
    expect(onread).toHaveBeenCalledWith(item);
    vi.advanceTimersByTime(29_999);
    await tick();
    expect(root()).not.toBeNull();
    vi.advanceTimersByTime(1);
    await tick();
    expect(root()).toBeNull();
  });
  it('does not show a passed notice that is already over', () => {
    show({ kind: 'passed', item, text: 'Passed Breakfast Rock · Read about it', until: Date.now() - 1 });
    expect(root()).toBeNull();
  });
  it('shows the next notice after one has expired', async () => {
    show({ kind: 'passed', item, text: 'Passed Breakfast Rock · Read about it', until: Date.now() - 1 });
    h.session.set({ notice: { kind: 'close', item, inM: 80, text: 'Top, 80 m ahead, on your right' } });
    await tick();
    expect(text(root()!.querySelector('span')!)).toBe('Top, 80 m ahead, on your right');
  });
  it.each([
    { kind: 'close', item, inM: 52, text: 'Breakfast Rock, 50 m ahead, on your left' },
    { kind: 'passed-while-off', items: [item], text: 'Passed while your screen was off: Breakfast Rock' },
    { kind: 'passed', item, text: 'Passed Breakfast Rock · Read about it', until: Date.now() + 30_000 }
  ])('can dismiss a $kind notice', async (notice) => {
    show(notice);
    await fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(h.dismiss).toHaveBeenCalledOnce();
  });
  it('has 44 px buttons', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/lib/components/HikeNotice.svelte', 'utf8');
    expect(src).toMatch(/button\s*\{[^}]*min-height:\s*44px/);
    expect(src).toMatch(/\.dismiss\s*\{[^}]*width:\s*44px/);
  });
});
