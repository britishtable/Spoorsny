import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildManifest } from './tile-manifest.mjs';

let dir: string;
const NAMES = ['trails', 'contours', 'hillshade', 'terrain'];
const put = (name: string, region: string, text: string) => writeFileSync(join(dir, `${name}-${region}.pmtiles`), text);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tile-manifest-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('buildManifest', () => {
  it('lists a region with its four files, their sizes and a version', async () => {
    NAMES.forEach((n, i) => put(n, 'a', 'x'.repeat(i + 1)));
    const m = await buildManifest(dir, ['a']);
    expect(m.regions).toHaveLength(1);
    const a = m.regions[0];
    expect(a.id).toBe('a');
    expect(a.files.map((f) => f.name)).toEqual(NAMES);
    expect(a.files.map((f) => f.bytes)).toEqual([1, 2, 3, 4]);
    expect(a.bytes).toBe(10);
    expect(a.version).toMatch(/^[0-9a-f]{16}$/);
    expect(a.files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives a new version when one file changes', async () => {
    NAMES.forEach((n) => put(n, 'a', 'same'));
    const before = (await buildManifest(dir, ['a'])).regions[0].version;
    put('terrain', 'a', 'diff');
    const after = (await buildManifest(dir, ['a'])).regions[0].version;
    expect(after).not.toBe(before);
  });

  it('leaves out a region that lacks a file, with a warning', async () => {
    NAMES.forEach((n) => put(n, 'a', 'x'));
    NAMES.slice(0, 3).forEach((n) => put(n, 'b', 'x'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const m = await buildManifest(dir, ['a', 'b']);
    expect(m.regions.map((r) => r.id)).toEqual(['a']);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("carries a region's group, and none for a region without one", async () => {
    NAMES.forEach((n) => { put(n, 'a', 'x'); put(n, 'b', 'x'); });
    const m = await buildManifest(dir, [{ id: 'a', group: 'pair' }, { id: 'b' }]);
    expect(m.regions.map((r) => [r.id, r.group])).toEqual([['a', 'pair'], ['b', undefined]]);
    expect('group' in m.regions[1]).toBe(false);
  });

  it('lists the two country files beside the regions', async () => {
    NAMES.forEach((n) => put(n, 'a', 'x'));
    put('backdrop', 'za', 'land');
    put('backdrop-relief', 'za', 'hills');
    const m = await buildManifest(dir, ['a']);
    expect(m.country.map((f) => [f.name, f.bytes])).toEqual([['backdrop', 4], ['backdrop-relief', 5]]);
    expect(m.country[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
