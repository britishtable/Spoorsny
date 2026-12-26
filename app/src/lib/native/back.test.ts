import { describe, expect, it, vi } from 'vitest';
import { closeOnBack } from './back';

const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));

describe('closeOnBack', () => {
  it('gives each press to what was opened last, and to nothing beneath it', () => {
    const beneath = vi.fn();
    window.addEventListener('kaapspoor:back', beneath);
    try {
      const order: string[] = [];
      const offFirst = closeOnBack(() => { order.push('first'); offFirst(); });
      const offLast = closeOnBack(() => { order.push('last'); offLast(); });
      expect(back()).toBe(false);
      expect(order).toEqual(['last']);
      expect(back()).toBe(false);
      expect(order).toEqual(['last', 'first']);
      expect(beneath).not.toHaveBeenCalled();
      expect(back()).toBe(true);
      expect(beneath).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('kaapspoor:back', beneath);
    }
  });

  it('leaves out what was closed another way', () => {
    const [a, b] = [vi.fn(), vi.fn()];
    const offA = closeOnBack(a);
    const offB = closeOnBack(b);
    offA();
    back();
    expect(b).toHaveBeenCalledTimes(1);
    offB();
    expect(back()).toBe(true);
    expect(a).not.toHaveBeenCalled();
  });
});
