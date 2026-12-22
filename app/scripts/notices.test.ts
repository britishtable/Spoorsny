// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateNotices, withNotices, type NoticesFile } from './notices';

const src = { title: 'Cederberg visitor update - CapeNature', url: 'https://www.capenature.co.za/u.pdf' };
const file = (notices: NoticesFile['notices']): NoticesFile => ({ notices });
const entry = { kind: 'closure' as const, text: "'CLOSED'", source: src, date: '2026-12', checked: '2026-12-22' };

describe('validateNotices', () => {
  const ids = new Set(['a', 'b']);
  it('accepts a well-formed notice', () => {
    expect(validateNotices(file([{ ...entry, routes: ['a'] }]), ids)).toEqual([]);
  });
  it('refuses an unknown route, a bad date, kind or checked date, an empty text and a barred source', () => {
    const wrong = validateNotices(file([
      { ...entry, routes: ['zz'] },
      { ...entry, routes: ['a'], date: 'May 2026' },
      { ...entry, routes: ['a'], kind: 'rumour' as never },
      { ...entry, routes: ['a'], checked: '2026-12' },
      { ...entry, routes: ['a'], text: ' ' },
      { ...entry, routes: ['a'], source: { title: 'x', url: 'https://www.darklife.co.za/x' } },
      { ...entry, routes: ['b'], source: { title: 'x', url: 'https://www.alltrails.com/x' } },
      { ...entry, routes: [] }
    ]), ids);
    expect(wrong).toHaveLength(8);
    expect(wrong[0]).toContain('zz');
  });
});

describe('withNotices', () => {
  it("puts each route's notices on its index entry and its content, closures first", () => {
    type R = { id: string; notices?: { kind: string }[] };
    const index: R[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const content: R[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    withNotices(index, content, file([
      { ...entry, kind: 'guide', routes: ['a'], date: '2018-05' },
      { ...entry, routes: ['a', 'b'] }
    ]));
    expect(index[0]).toEqual(content[0]);
    expect(index[0].notices!.map((x) => x.kind)).toEqual(['closure', 'guide']);
    expect(index[1].notices).toHaveLength(1);
    expect('notices' in index[2]).toBe(false);
    // The list of routes is the file's, not the reader's: it is not copied onto the route.
    expect('routes' in index[1].notices![0]).toBe(false);
  });
});

describe('data/route-notices.json', () => {
  const real = JSON.parse(readFileSync(new URL('../../data/route-notices.json', import.meta.url), 'utf-8')) as NoticesFile;
  it('quotes the managing body for every closure and update, from a page it publishes', () => {
    for (const n of real.notices.filter((x) => x.kind === 'closure' || x.kind === 'update')) {
      expect(n.text).toMatch(/'/);
      expect(n.source.url).toMatch(/^https:\/\//);
    }
  });
  it("carries CapeNature's December 2026 Cederberg update on the Maltese Cross and the Wolfberg Cracks, and no May closure", () => {
    const on = (id: string) => real.notices.filter((n) => n.routes.includes(id));
    for (const id of ['cape-country--cederberg--maltese-cross-hike', 'cape-country--cederberg--wolfberg-cracks']) {
      const ns = on(id);
      expect(ns.map((n) => [n.kind, n.date])).toEqual([['update', '2026-12']]);
      expect(ns[0].text).toContain('Hiking trails in Areas A, B and C are open');
    }
    expect(on('osm-way-222776883').map((n) => n.kind)).toEqual(['closure']);
  });
  it("dates the guide's old Wally's Cave closures, so they never read as current", () => {
    const g = real.notices.filter((n) => n.routes.includes('table-mountain--lions-head--lions-head-b'));
    expect(g.map((n) => [n.kind, n.date])).toEqual([['guide', '2020-11']]);
  });
});
