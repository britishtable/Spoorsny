import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignIds, checkIds, landmarkSlug, withIds } from './landmark-ids';

const dataDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../data');

describe('landmarkSlug', () => {
  it('lower-cases, strips accents, drops apostrophes and hyphenates the rest', () => {
    expect(landmarkSlug("King's Blockhouse")).toBe('kings-blockhouse');
    expect(landmarkSlug('Arête Peak')).toBe('arete-peak');
    expect(landmarkSlug("Bain's Kloof Pass")).toBe('bains-kloof-pass');
    expect(landmarkSlug('  Hut (old) ')).toBe('hut-old');
  });
  it('drops a curly apostrophe as it does a straight one', () => {
    expect(landmarkSlug('Devil’s Peak')).toBe('devils-peak');
  });
});

describe('assignIds', () => {
  it('existingIdsAreNeverChanged: an entry renamed after it got its id keeps the id', () => {
    const got = assignIds('cape-town', [{ id: 'cape-town/old-name', name: 'New Name', kind: 'hut' }], new Set(['cape-town/old-name']));
    expect(got).toEqual(['cape-town/old-name']);
  });

  it('gives the plain slug to the first entry in file order', () => {
    expect(assignIds('hex-river', [{ name: 'Thomas Hut', kind: 'hut' }], new Set())).toEqual(['hex-river/thomas-hut']);
  });

  it('clashTakesTheKindThenANumber', () => {
    const got = assignIds('cape-town', [
      { name: 'Grootkop', kind: 'peak' },
      { name: 'Grootkop', kind: 'beacon' },
      { name: 'Grootkop', kind: 'beacon' },
      { name: 'Grootkop', kind: 'beacon' }
    ], new Set());
    expect(got).toEqual(['cape-town/grootkop', 'cape-town/grootkop-beacon', 'cape-town/grootkop-2', 'cape-town/grootkop-3']);
  });

  it('aRetiredIdIsNeverReissued', () => {
    const got = assignIds('cape-town', [{ name: 'Old Hut', kind: 'hut' }], new Set(['cape-town/old-hut']));
    expect(got).toEqual(['cape-town/old-hut-hut']);
  });

  it('never gives a new entry the id a later entry already has', () => {
    const got = assignIds('cape-town', [
      { name: 'Old Hut', kind: 'hut' },
      { id: 'cape-town/old-hut', name: 'Old Hut', kind: 'hut' }
    ], new Set());
    expect(got).toEqual(['cape-town/old-hut-hut', 'cape-town/old-hut']);
  });

  it('adds what it issues to the taken set, so the next region cannot repeat it', () => {
    const taken = new Set<string>();
    assignIds('cape-town', [{ name: 'Hut', kind: 'hut' }], taken);
    expect(taken.has('cape-town/hut')).toBe(true);
  });
});

describe('checkIds', () => {
  const file = (region: string, ids: (string | undefined)[]) => ({ region, landmarks: ids.map((id) => ({ id, kind: 'hut' })) });

  it('is silent when the files and the lock agree', () => {
    expect(checkIds([file('a', ['a/x', 'a/y'])], { ids: ['a/x', 'a/y', 'a/gone'], retired: ['a/gone'] })).toEqual([]);
  });
  it('names an entry with no id', () => {
    expect(checkIds([file('a', ['a/x', undefined])], { ids: ['a/x'], retired: [] })).toEqual(['a: entry 2 has no id']);
  });
  it('names an id used twice', () => {
    expect(checkIds([file('a', ['a/x', 'a/x'])], { ids: ['a/x'], retired: [] })).toEqual(['a/x is used twice']);
  });
  it('names an id filed under the wrong region', () => {
    expect(checkIds([file('a', ['b/x'])], { ids: ['b/x'], retired: [] })).toEqual(['a: b/x does not start with a/']);
  });
  it('names a locked id that left the data without being retired', () => {
    expect(checkIds([file('a', ['a/x'])], { ids: ['a/x', 'a/y'], retired: [] })).toEqual(['a/y was issued and is gone from the data: list it under retired']);
  });
  it('names an id that is both live and retired', () => {
    expect(checkIds([file('a', ['a/x'])], { ids: ['a/x'], retired: ['a/x'] })).toEqual(['a/x is in the data and under retired']);
  });
  it('names an id the lock has never heard of', () => {
    expect(checkIds([file('a', ['a/x'])], { ids: [], retired: [] })).toEqual(['a/x is not in the lock: run scripts/landmark-ids.ts']);
  });
  it('names a retired id that was never issued', () => {
    expect(checkIds([file('a', ['a/x'])], { ids: ['a/x'], retired: ['a/y'] })).toEqual(['a/y is under retired but not under ids']);
  });
});

describe('withIds', () => {
  const text = ['{', ' "region": "a",', ' "landmarks": [', '  {', '   "name": "One",', '   "kind": "hut"', '  },', '  {', '   "id": "a/two",', '   "name": "Two",', '   "kind": "hut",', '   "sources": [', '    {', '     "title": "t"', '    }', '   ]', '  }', ' ]', '}', ''];

  it('adds only the missing id lines, as the first key, and keeps every other byte', () => {
    for (const eol of ['\n', '\r\n']) {
      const out = withIds(text.join(eol), ['a/one', 'a/two']);
      const want = [...text.slice(0, 4), '   "id": "a/one",', ...text.slice(4)];
      expect(out).toBe(want.join(eol));
      expect(Object.keys(JSON.parse(out).landmarks[0])[0]).toBe('id');
    }
  });
});

describe('the landmark files', () => {
  const files = readdirSync(dataDir)
    .filter((f) => /^landmarks-.+\.json$/.test(f))
    .map((f) => ({ file: f, ...(JSON.parse(readFileSync(resolve(dataDir, f), 'utf-8')) as { region: string; landmarks: { id?: string; name: string; kind: string }[] }) }));
  const lock = JSON.parse(readFileSync(resolve(dataDir, 'landmark-ids.lock.json'), 'utf-8')) as { ids: string[]; retired: string[] };
  const ids = files.flatMap((f) => f.landmarks.map((l) => l.id));

  it('everyLandmarkInDataHasAnId', () => {
    expect(files.flatMap((f) => f.landmarks.filter((l) => !l.id).map((l) => `${f.region}: ${l.name}`))).toEqual([]);
  });
  it('idsAreUniqueAcrossAllFiles', () => {
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('everyIdStartsWithItsFilesRegion', () => {
    for (const f of files) {
      expect(f.file).toBe(`landmarks-${f.region}.json`);
      for (const l of f.landmarks) expect(l.id).toMatch(new RegExp(`^${f.region}/[a-z0-9]+(-[a-z0-9]+)*$`));
    }
  });
  it('everyLockedIdIsInDataOrRetired', () => {
    const live = new Set(ids);
    expect(lock.ids.filter((id) => !live.has(id) && !lock.retired.includes(id))).toEqual([]);
  });
  it('noIdIsBothLiveAndRetired', () => {
    expect(ids.filter((id) => lock.retired.includes(id!))).toEqual([]);
  });
  it('agree with the lock in every other way too', () => {
    expect(checkIds(files, lock)).toEqual([]);
  });
  it('each has its id as its first key', () => {
    for (const f of files) for (const l of f.landmarks) expect(Object.keys(l)[0]).toBe('id');
  });
});
