import { render, screen, fireEvent } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import HikeBar from './HikeBar.svelte';

const props = (peeking = false) => ({
  onfinish: vi.fn(), onmark: vi.fn(), onwholemap: vi.fn(), onemergency: vi.fn(), onback: vi.fn(), peeking
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('HikeBar', () => {
  it('has End hike, Mark this spot, Whole map and Emergency, each doing its own job', async () => {
    const p = props();
    render(HikeBar, p);
    expect(screen.getAllByRole('button')).toHaveLength(4);
    await click('End hike');
    await click('Mark this spot');
    await click('Whole map');
    await click('Emergency');
    for (const fn of [p.onfinish, p.onmark, p.onwholemap, p.onemergency]) expect(fn).toHaveBeenCalledOnce();
    expect(p.onback).not.toHaveBeenCalled();
  });
  it('reads Back to hike while peeking', async () => {
    const p = props(true);
    render(HikeBar, p);
    expect(screen.queryByRole('button', { name: 'Whole map' })).toBeNull();
    await click('Back to hike');
    expect(p.onback).toHaveBeenCalledOnce();
    expect(p.onwholemap).not.toHaveBeenCalled();
  });
  it('has buttons at least 44 px tall', () => {
    const src = readFileSync('src/lib/components/HikeBar.svelte', 'utf8');
    expect(src).toMatch(/button\s*\{[^}]*min-height:\s*(4[4-9]|[5-9]\d)px/);
  });
});
