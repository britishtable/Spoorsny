import { expect, it } from 'vitest';
import { BUILT_IN } from './tile-manifest';
import editions from './terrain-editions.json';
import { isPublishedTerrain, terrainEdition } from './terrain-editions';

const listed = BUILT_IN.regions.map((r) => ({ id: r.id, sha256: r.files.find((f) => f.name === 'terrain')!.sha256 }));

it('knows the terrain of every region listed: add a region made again to terrain-editions.json, in a new edition', () => {
  for (const { id, sha256 } of listed) expect(terrainEdition(sha256), id).toBeGreaterThan(0);
});

it('has each archive in one edition', () => {
  const all = editions.flat();
  expect(new Set(all).size).toBe(all.length);
  expect(all.every((h) => /^[0-9a-f]{8}$/.test(h))).toBe(true);
});

it('tells the archive this build lists from any other', () => {
  const [a, b] = listed;
  expect(isPublishedTerrain(a.sha256, a.id)).toBe(true);
  expect(isPublishedTerrain(b.sha256, a.id)).toBe(false);
  expect(isPublishedTerrain(undefined, a.id)).toBe(false);
  expect(terrainEdition('f'.repeat(64))).toBeUndefined();
});
