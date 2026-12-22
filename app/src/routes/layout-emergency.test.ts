import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The pages' Emergency button (+layout.svelte, .sos): one tap from every page.
const layout = readFileSync(resolve(__dirname, '+layout.svelte'), 'utf8');
const sos = /\.sos\s*\{([^}]*)\}/.exec(layout)?.[1] ?? '';

describe("the pages' Emergency button", () => {
  it('is styled', () => {
    expect(sos).not.toBe('');
  });

  it('is at least 44 px tall', () => {
    const h = /min-height:\s*(\d+)px/.exec(sos);
    expect(Number(h?.[1])).toBeGreaterThanOrEqual(44);
  });
});
