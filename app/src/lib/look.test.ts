import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The lighter look, as app.css states it: a page's lists are open, without a box around them, on a
// near-white page. What it comes to on a screen is in e2e/lighter-look.spec.ts.
const css = readFileSync(join(__dirname, '../app.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const manifest = readFileSync(join(__dirname, '../../static/manifest.webmanifest'), 'utf-8');
const light = css.slice(0, css.indexOf('@media (prefers-color-scheme: dark)'));
const dark = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'));

/** The declarations of the rule with exactly this selector. */
function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, `${selector} is in app.css`).toBeGreaterThan(-1);
  return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
}
const token = (block: string, name: string) => block.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6});`))?.[1] ?? '';

function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('the lighter look', () => {
  it('has a near-white page by day, the same in the web manifest, and the dark page as it was', () => {
    expect(token(light, '--ks-page')).toBe('#fcfcfa');
    expect(token(dark, '--ks-page')).toBe('#1c211f');
    expect(manifest).toContain('#fcfcfa');
    expect(manifest).not.toContain('#f6f6f2');
  });

  it('keeps the surface of what is drawn over the map', () => {
    expect(token(light, '--ks-sheet')).toBe('#f6f6f2');
    expect(token(dark, '--ks-sheet')).toBe('#1c211f');
  });

  // The rule that draws each surface takes the sheet's colour for its page, and is painted with it.
  it.each([['BottomSheet', '.sheet'], ['EndHikeSheet', '.end'], ['UnsavedTrack', '.unsaved'], ['FirstRun', '.card']])(
    'draws %s over the map on that surface', (component, selector) => {
      const style = readFileSync(join(__dirname, `components/${component}.svelte`), 'utf-8').split('<style>')[1];
      const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, of]) => of.trim().split('\n').at(-1)!.trim() === selector);
      const drawn = rules.map(([, , said]) => said).filter((said) => said.includes('--ks-page: var(--ks-sheet)'));
      expect(drawn, `${selector} in ${component}.svelte`).toHaveLength(1);
      expect(drawn[0]).toContain('background: var(--ks-page)');
    }
  );

  it('lists rows on the page itself, with a line between them and no box', () => {
    const group = rule('.ks-group');
    expect(group).not.toMatch(/background|border-radius|overflow/);
    expect(rule('.ks-group > *')).toContain('padding: 0.85rem 0');
    expect(rule('.ks-group > * + *')).toContain('border-top: 1px solid var(--ks-page-line)');
  });

  it('heads a list in small capitals', () => {
    const title = rule('.ks-group-title');
    for (const said of ['margin: 1.75rem 0 0.25rem', 'font-size: var(--ks-text-xs)', 'text-transform: uppercase', 'letter-spacing: 0.05em', 'font-weight: 600', 'color: var(--ks-page-muted)']) {
      expect(title).toContain(said);
    }
  });

  it('parts posts by space, with no line and no box', () => {
    const posts = rule('.ks-posts');
    expect(posts).toContain('gap: 1.75rem');
    expect(posts).not.toMatch(/border|background/);
  });

  // The Friends page's tabs: white on the chosen pill, which stands out from the page in either scheme.
  it('fills the chosen pill with a colour that its words and the page both stand out from', () => {
    const page = readFileSync(join(__dirname, '../routes/friends/+page.svelte'), 'utf-8').split('<style>')[1];
    const fills = [...page.matchAll(/\[aria-selected='true'\] \{[^}]*background: var\((--ks-[a-z-]+)\)/g)].map((m) => m[1]);
    expect(fills).toHaveLength(2);
    for (const [fill, block] of [[fills[0], light], [fills[1], dark]]) {
      const colour = token(block, fill) || token(light, fill);
      expect(contrast(colour, '#ffffff'), fill).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour, token(block, '--ks-page')), fill).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps an outline around a question', () => {
    const ask = rule('.ks-ask-box');
    expect(ask).toContain('border: 1px solid var(--ks-page-outline)');
    expect(ask).toContain('border-radius: var(--ks-radius-card)');
  });

  it.each([['light', () => light], ['dark', () => dark]] as const)('keeps small text readable on the page: %s', (_, block) => {
    for (const ink of ['--ks-page-muted', '--ks-accent-text', '--ks-error']) {
      expect(contrast(token(block(), ink), token(block(), '--ks-page')), ink).toBeGreaterThanOrEqual(4.5);
    }
  });
});
