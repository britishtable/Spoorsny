import { describe, it, expect } from 'vitest';
import { BUILT_IN, countryFileUrl, parseManifest, tileDownloadUrl, tileFileUrl, TILE_HOST, TILE_MANIFEST_URL } from './tile-manifest';
import { REGIONS } from './region';
import { BACKDROP_ARCHIVES } from './backdrop-archives';
import { archivesOf, PUBLIC_HOST, readList } from '../../../scripts/tile-files.mjs';

const file = (name: string, bytes = 5) => ({ name, bytes, sha256: 'a'.repeat(64) });
const region = (id = 'hex-river', over: object = {}) => ({
  id,
  bytes: 20,
  version: '0123456789abcdef',
  files: ['trails', 'contours', 'hillshade', 'terrain'].map((n) => file(n)),
  ...over
});

describe('parseManifest', () => {
  it('accepts a well-formed manifest', () => {
    const m = { regions: [region(), region('cape-town')] };
    expect(parseManifest(m)).toEqual(m);
  });

  it("keeps a region's group", () => {
    const m = { regions: [region('drakensberg-north', { group: 'drakensberg' }), region('drakensberg-south', { group: 'drakensberg' })] };
    expect(parseManifest(m)?.regions.map((r) => r.group)).toEqual(['drakensberg', 'drakensberg']);
  });

  it.each([
    ['null', null],
    ['an empty object', {}],
    ['regions that are not a list', { regions: 'x' }],
    ['a region with three files', { regions: [region('hex-river', { files: ['trails', 'contours', 'hillshade'].map((n) => file(n)) })] }],
    ['a file with a negative size', { regions: [region('hex-river', { files: ['trails', 'contours', 'hillshade', 'terrain'].map((n, i) => file(n, i === 2 ? -1 : 5)) })] }],
    ['a file under another name', { regions: [region('hex-river', { files: ['trails', 'contours', 'hillshade', 'roads'].map((n) => file(n)) })] }],
    ['a region the app does not know', { regions: [region('gauteng')] }],
    ['a region with no version', { regions: [region('hex-river', { version: '' })] }],
    ['the same region twice', { regions: [region(), region()] }],
    ['a group that is not a name', { regions: [region('hex-river', { group: 3 })] }]
  ])('rejects %s', (_name, value) => {
    expect(parseManifest(value)).toBeNull();
  });
});

describe('tileFileUrl', () => {
  it('is the public address of a region file', () => {
    expect(TILE_HOST).toBe('https://tiles.spoorsny.app');
    expect(tileFileUrl('trails', 'hex-river')).toMatch(/^https:\/\/tiles\.spoorsny\.app\/trails-hex-river\.[0-9a-f]{8}\.pmtiles$/);
  });

  it('is, for every archive, the address the publishing script uploads to', () => {
    expect(TILE_HOST).toBe(PUBLIC_HOST);
    const published = archivesOf(readList()).map((a) => `${PUBLIC_HOST}/${a.remote}`);
    const read = [
      ...BUILT_IN.regions.flatMap((r) => r.files.map((f) => tileFileUrl(f.name, r.id))),
      ...BACKDROP_ARCHIVES.map(countryFileUrl)
    ];
    expect(read).toEqual(published);
  });

  it('downloads the file the list offered, whichever version that is', () => {
    expect(tileDownloadUrl({ name: 'trails', bytes: 5, sha256: 'b'.repeat(64) }, 'hex-river')).toBe(
      'https://tiles.spoorsny.app/trails-hex-river.bbbbbbbb.pmtiles'
    );
  });
});

describe('the built-in list', () => {
  it('has every region this app knows, so none is a blank map', () => {
    expect(parseManifest(BUILT_IN)?.regions.map((r) => r.id).sort()).toEqual(REGIONS.map((r) => r.id).sort());
  });

  it("asks the website, not the tile host, for the newest list", () => {
    expect(TILE_MANIFEST_URL).toBe('https://spoorsny.app/data/tile-regions.json');
  });
});
