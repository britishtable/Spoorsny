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

/** A `font:` shorthand, which can carry a size of its own; only `inherit` cannot. */
const SHORTHAND = /(?<![-\w])font\s*:\s*([^;"'{}<>]*)/g;

/** Every size in `text` that does not come from the scale, as `line: what`. */
function offendersIn(text: string): string[] {
  return text.split('\n').flatMap((line, i) => [
    ...[...line.matchAll(DECLARATION)]
      .filter(([, value]) => !ALLOWED.test(value.trim()))
      .map(([, value]) => `${i + 1}: ${value.trim()}`),
    ...[...line.matchAll(SHORTHAND)]
      .filter(([, value]) => value.trim() !== 'inherit')
      .map(([, value]) => `${i + 1}: font: ${value.trim()}`)
  ]);
}

describe('the type scale', () => {
  it('sets every font size from a token', () => {
    const offenders = files.flatMap((path) =>
      offendersIn(readFileSync(path, 'utf8')).map((o) => `${relative(src, path)}:${o}`)
    );
    expect(offenders).toEqual([]);
  });

  it('sees a size inside the font shorthand', () => {
    expect(offendersIn('p { font: 600 12px/1.2 sans-serif; }\nb { font: inherit; font-weight: 600 }')).toEqual([
      '1: font: 600 12px/1.2 sans-serif'
    ]);
  });

  it('scales text that sets no size of its own, controls included', () => {
    const css = readFileSync(join(src, 'app.css'), 'utf8');
    expect(css.match(/^body \{[^}]*\}/m)?.[0]).toContain('font-size: var(--ks-text-md);');
    expect(css).toMatch(/^button, input, select, textarea \{ font: inherit; \}/m);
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
