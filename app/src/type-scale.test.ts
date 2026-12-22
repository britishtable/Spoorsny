import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// The "Larger text" setting grows every size through --ks-text-scale, which only works if no
// screen sets its own literal size.

const src = join(process.cwd(), 'src');

const files = [
  join(src, 'app.css'),
  ...readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.svelte'))
    .map((f) => join(src, f))
];

/** A `font-size` in a style rule, a style attribute, a `style:` directive or an SVG attribute. */
const DECLARATION = /font-size\s*[:=]\s*["'{]?\s*([^;"'{}<>]*)/g;
const ALLOWED = /^(var\(--ks-text-(xs|sm|md|lg|xl|strip)\)|inherit|1em)$/;

describe('the type scale', () => {
  it('sets every font size from a token', () => {
    const offenders = files.flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          [...line.matchAll(DECLARATION)]
            .filter(([, value]) => !ALLOWED.test(value.trim()))
            .map(([, value]) => `${relative(src, path)}:${i + 1}: ${value.trim()}`)
        )
    );
    expect(offenders).toEqual([]);
  });

  it('defines the tokens, each growing with --ks-text-scale', () => {
    const css = readFileSync(join(src, 'app.css'), 'utf8');
    const value = (name: string) => css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1];

    const sizes = { xs: '0.78rem', sm: '0.88rem', md: '1rem', lg: '1.2rem', xl: '1.75rem' };
    for (const [step, rem] of Object.entries(sizes)) {
      expect(value(`--ks-text-${step}`)).toBe(`calc(${rem} * var(--ks-text-scale, 1))`);
    }
    expect(value('--ks-text-strip')).toBe(
      'calc(1.6rem * var(--ks-text-scale, 1) * var(--ks-strip-boost, 1))'
    );
  });
});
