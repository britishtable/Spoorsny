import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// The chrome and the pages draw from app.css's tokens. The map's own drawing (pins, warning lines)
// is cartography with its own colours, so those files are left out.
const MAP_DRAWING = new Set(['lib/map/pins.ts', 'lib/map/multi-day-layer.ts', 'lib/map/style.ts']);
// Where the tokens are defined.
const DEFINITIONS = new Set(['app.css']);
const OFF_TOKEN = [
  '#c62828', // recorder red: --ks-record
  '#b3261e', // emergency red: --ks-danger-fill
  '#8f1d17', // its pressed shade: --ks-danger-ink
  '#c1663f', // the old terracotta
  '#fff6e5', // cream: --ks-ask
  '#2f6f9f' // the old link blue: --ks-link / --ks-accent-text
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(svelte|ts|css)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

describe('the palette', () => {
  const root = join(__dirname);
  it('keeps the off-token reds, the terracotta, cream and link blue out of the chrome and the pages', () => {
    const found = files(root)
      .map((p) => ({ p: relative(root, p).replace(/\\/g, '/'), text: readFileSync(p, 'utf-8') }))
      .filter(({ p }) => !MAP_DRAWING.has(p) && !DEFINITIONS.has(p))
      .flatMap(({ p, text }) => OFF_TOKEN.filter((c) => text.toLowerCase().includes(c)).map((c) => `${p}: ${c}`));
    expect(found).toEqual([]);
  });
  it('draws the chrome\'s question box on the stone, not a yellow (cream) wash', () => {
    const css = readFileSync(join(root, 'app.css'), 'utf-8');
    const ask = css.match(/--ks-ask:([^;]+);/)?.[1] ?? '';
    expect(ask).not.toBe('');
    expect(ask).not.toMatch(/--ks-mark|#f2c230/);
  });
});
