import { get } from 'svelte/store';
import { describe, expect, it, afterEach } from 'vitest';
import { LARGE_SCALE, largerText, initialLargerText, textScale, followTextScale } from './text-scale';

describe('initialLargerText', () => {
  it('is what the hiker chose, whatever the phone says', () => {
    expect(initialLargerText('1', 1)).toBe(true);
    expect(initialLargerText('0', 1.5)).toBe(false);
  });
  it("is off when nothing is stored: the WebView already follows the phone's own size", () => {
    expect(initialLargerText(null, 1)).toBe(false);
    expect(initialLargerText(null, 1.3)).toBe(false);
    expect(initialLargerText(null, null)).toBe(false);
  });
});

describe('larger text', () => {
  afterEach(() => largerText.set(false));

  it('is 1 when off and LARGE_SCALE when on, and is remembered', () => {
    largerText.set(false);
    expect(get(textScale)).toBe(1);
    expect(localStorage.getItem('ks-larger-text')).toBe('0');
    largerText.set(true);
    expect(get(textScale)).toBe(LARGE_SCALE);
    expect(LARGE_SCALE).toBe(1.25);
    expect(localStorage.getItem('ks-larger-text')).toBe('1');
  });

  it('sets --ks-text-scale on the document element as it is toggled', () => {
    const stop = followTextScale();
    const root = document.documentElement;
    largerText.set(true);
    expect(root.style.getPropertyValue('--ks-text-scale')).toBe('1.25');
    largerText.set(false);
    expect(root.style.getPropertyValue('--ks-text-scale')).toBe('1');
    stop();
  });
});
