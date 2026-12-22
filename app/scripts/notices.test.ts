// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateNotices } from './notices';
import type { Notice, NoticesFile } from '../src/lib/data/notices';

const entry: Notice = {
  id: 'n', kind: 'closed', routeIds: ['a'], text: "'CLOSED'", source: 'CapeNature',
  sourceTitle: 'Cederberg visitor update - CapeNature', sourceUrl: 'https://www.capenature.co.za/u.pdf',
  date: '2026-12', from: '2026-12-01', until: null, checked: '2026-12-22'
};
const file = (notices: Notice[]): NoticesFile => ({ version: 1, updatedAt: '2026-12-22T12:00:00Z', notices });

describe('validateNotices', () => {
  const ids = new Set(['a', 'b']);
  it('accepts a well-formed file', () => {
    expect(validateNotices(file([entry]), ids)).toEqual([]);
  });
  it('refuses a notice the app would drop, an unknown route, a repeated id, an end before its start and a barred source', () => {
    const wrong = validateNotices(file([
      { ...entry, id: 'a1', routeIds: ['zz'] },
      { ...entry, id: 'a2', date: 'May 2026' },
      { ...entry, id: 'a3', kind: 'rumour' as never },
      { ...entry, id: 'a4', checked: '2026-12' },
      { ...entry, id: 'a5', text: ' ' },
      { ...entry, id: 'a6', sourceUrl: 'https://www.darklife.co.za/x' },
      { ...entry, id: 'a7', sourceUrl: 'https://www.alltrails.com/x' },
      { ...entry, id: 'a8', routeIds: [] },
      { ...entry, id: 'a9', until: '2026-11-01' },
      { ...entry, id: 'a9' }
    ]), ids);
    expect(wrong).toHaveLength(10);
    expect(wrong[0]).toContain('zz');
  });
});

describe('app/static/notices.json', () => {
  const real = JSON.parse(readFileSync(new URL('../static/notices.json', import.meta.url), 'utf-8')) as NoticesFile;
  it("quotes the managing body in every closure, restriction and advice, from a page it publishes", () => {
    for (const n of real.notices.filter((x) => ['closed', 'restricted', 'advice'].includes(x.kind))) {
      expect(n.text).toMatch(/'/);
      expect(n.sourceUrl).toMatch(/^https:\/\//);
    }
  });
  it("carries CapeNature's December 2026 Cederberg update on the Maltese Cross and the Wolfberg Cracks, and no May closure", () => {
    const on = (id: string) => real.notices.filter((n) => n.routeIds.includes(id));
    for (const id of ['cape-country--cederberg--maltese-cross-hike', 'cape-country--cederberg--wolfberg-cracks']) {
      const ns = on(id);
      expect(ns.map((n) => [n.kind, n.date])).toEqual([['advice', '2026-12']]);
      expect(ns[0].text).toContain('Hiking trails in Areas A, B and C are open');
    }
    expect(on('osm-way-222776883').map((n) => n.kind)).toEqual(['closed']);
  });
});
