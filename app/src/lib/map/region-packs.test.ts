import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { PackFs } from './packs';
import { tileFileUrl, type TileManifest } from './tile-manifest';

const registerArchive = vi.fn();
const unregisterArchive = vi.fn();
vi.mock('./tiles', () => ({ registerArchive, unregisterArchive }));

const NAMES = ['trails', 'contours', 'hillshade', 'terrain'] as const;
const manifestOf = (version: string, sizes = [10, 20, 30, 40]): TileManifest => ({
  regions: [
    {
      id: 'hex-river',
      bytes: sizes.reduce((a, b) => a + b, 0),
      version,
      files: NAMES.map((name, i) => ({ name, bytes: sizes[i], sha256: 'a'.repeat(64) }))
    }
  ]
});
const V1 = manifestOf('1111111111111111');
const V2 = manifestOf('2222222222222222', [11, 21, 31, 41]);
const KEY = (n: string) => tileFileUrl(n, 'hex-river');

/** An in-memory phone: path → size (files) or text. */
function fakeFs(opts: { failOn?: string; short?: string; failMoveFrom?: string; failMovesFrom?: string[] } = {}) {
  const files = new Map<string, number | string>();
  const fs: PackFs = {
    exists: async (p) => (files.has(p) ? `file://${p}` : null),
    size: async (p) => {
      const v = files.get(p);
      return v === undefined ? null : typeof v === 'number' ? v : v.length;
    },
    download: async (url, path, onProgress) => {
      if (opts.failOn && url.includes(opts.failOn)) throw new Error('connection lost');
      const m = /\/([a-z]+)-hex-river/.exec(url)!;
      const site = (fs as unknown as { site: TileManifest }).site;
      const bytes = site.regions[0].files.find((f) => f.name === m[1])!.bytes;
      onProgress(0.5);
      files.set(path, opts.short && url.includes(opts.short) ? bytes - 1 : bytes);
      onProgress(1);
      return `file://${path}`;
    },
    remove: async (p) => void files.delete(p),
    toUrl: (uri) => uri.replace('file://', 'https://localhost/_f/'),
    readText: async (p) => {
      const v = files.get(p);
      return typeof v === 'string' ? v : null;
    },
    writeText: async (p, text) => void files.set(p, text),
    removeDir: async (dir) => {
      for (const k of [...files.keys()]) if (k.startsWith(`${dir}/`)) files.delete(k);
    },
    listDir: async (dir) => [
      ...new Set([...files.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1).split('/')[0]))
    ],
    moveDir: async (from, to) => {
      if (opts.failMoveFrom === from || opts.failMovesFrom?.includes(from)) throw new Error(from.endsWith('.old') ? 'could not be put back' : 'storage full');
      for (const k of [...files.keys()]) {
        if (k.startsWith(`${from}/`)) {
          files.set(`${to}/${k.slice(from.length + 1)}`, files.get(k)!);
          files.delete(k);
        }
      }
    }
  };
  (fs as unknown as { site: TileManifest }).site = V1;
  return { fs, files, serve: (m: TileManifest) => ((fs as unknown as { site: TileManifest }).site = m) };
}

let mod: typeof import('./region-packs');
beforeEach(async () => {
  vi.resetModules();
  registerArchive.mockClear();
  unregisterArchive.mockClear();
  mod = await import('./region-packs');
});
const state = () => get(mod.regionPacks)['hex-river'];

describe('region packs', () => {
  it('is unavailable until the app gives it a filesystem', () => {
    expect(mod.regionPacksAvailable()).toBe(false);
    mod.configureRegionPacks(fakeFs().fs, V1);
    expect(mod.regionPacksAvailable()).toBe(true);
  });

  it('finds nothing on a fresh phone, and registers nothing', async () => {
    mod.configureRegionPacks(fakeFs().fs, V1);
    await mod.checkRegionPack('hex-river');
    expect(state().status).toBe('absent');
    expect(registerArchive).not.toHaveBeenCalled();
  });

  it('says which terrain a downloaded region holds: by its note, else by the list of its version, else not at all', async () => {
    const terrain = () => registerArchive.mock.calls.filter((c) => c[0] === KEY('terrain')).at(-1)![2];
    const { fs, files } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    expect(terrain()).toBe('a'.repeat(64));
    // A newer list, with other terrain: the copy on the phone is still what it was.
    const newer = { regions: [{ ...V2.regions[0], files: V2.regions[0].files.map((f) => ({ ...f, sha256: 'b'.repeat(64) })) }] };
    mod.configureRegionPacks(fs, newer);
    await mod.checkRegionPack('hex-river');
    expect(terrain()).toBe('a'.repeat(64));
    // Notes of an older app say the version only.
    const note = 'packs/map-hex-river/pack.json';
    files.set(note, JSON.stringify({ version: V2.regions[0].version, bytes: 100 }));
    await mod.checkRegionPack('hex-river');
    expect(terrain()).toBe('b'.repeat(64));
    files.set(note, JSON.stringify({ version: V1.regions[0].version, bytes: 100 }));
    await mod.checkRegionPack('hex-river');
    expect(terrain()).toBeUndefined();
  });

  it('treats four files without the finishing note as absent', async () => {
    const { fs, files } = fakeFs();
    for (const n of NAMES) files.set(`packs/map-hex-river/${n}.pmtiles`, 10);
    mod.configureRegionPacks(fs, V1);
    await mod.checkRegionPack('hex-river');
    expect(state().status).toBe('absent');
    expect(registerArchive).not.toHaveBeenCalled();
  });

  it('treats a finishing note with a file missing as absent', async () => {
    const { fs, files } = fakeFs();
    for (const n of NAMES.slice(0, 3)) files.set(`packs/map-hex-river/${n}.pmtiles`, 10);
    files.set('packs/map-hex-river/pack.json', JSON.stringify({ version: 'x', bytes: 100 }));
    mod.configureRegionPacks(fs, V1);
    await mod.checkRegionPack('hex-river');
    expect(state().status).toBe('absent');
  });

  it('downloads a region: four files, then ready and served under the public addresses', async () => {
    const { fs, files } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    const seen: number[] = [];
    const stop = mod.regionPacks.subscribe((all) => {
      const s = all['hex-river'];
      if (s?.status === 'downloading') seen.push(s.progress);
    });
    await mod.downloadRegionPack('hex-river');
    stop();
    expect(state()).toMatchObject({ status: 'ready', progress: 1, version: '1111111111111111' });
    expect(registerArchive.mock.calls.map((c) => c[0])).toEqual(NAMES.map(KEY));
    expect(registerArchive.mock.calls[0][1]).toBe('https://localhost/_f/packs/map-hex-river/trails.pmtiles');
    expect(JSON.parse(files.get('packs/map-hex-river/pack.json') as string)).toEqual({ version: '1111111111111111', bytes: 100, terrain: 'a'.repeat(64) });
    expect([...files.keys()].some((k) => k.includes('.new'))).toBe(false);
    // By bytes across the four files, never going backwards, ending just under 1 until ready.
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen).toContain(0.05);
    expect(Math.max(...seen)).toBe(1);
  });

  it("downloads the version the site lists, and serves it where the app's own style looks", async () => {
    const { fs } = fakeFs();
    const asked: string[] = [];
    const download = fs.download;
    fs.download = (url, path, p) => (asked.push(url), download(url, path, p));
    const newer = manifestOf('3333333333333333');
    newer.regions[0].files.forEach((f) => (f.sha256 = 'c'.repeat(64)));
    mod.configureRegionPacks(fs, V1, async () => newer);
    await mod.downloadRegionPack('hex-river');
    expect(asked).toEqual(NAMES.map((n) => `https://tiles.spoorsny.app/${n}-hex-river.cccccccc.pmtiles`));
    expect(registerArchive.mock.calls.map((c) => c[0])).toEqual(NAMES.map(KEY));
    expect(KEY('trails')).not.toBe(asked[0]);
  });

  it('is found ready on the next start', async () => {
    const { fs } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    vi.resetModules();
    registerArchive.mockClear();
    mod = await import('./region-packs');
    mod.configureRegionPacks(fs, V1);
    await mod.checkRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111' });
    expect(registerArchive).toHaveBeenCalledTimes(4);
  });

  it('leaves the region absent when a download dies part-way', async () => {
    const { fs, files } = fakeFs({ failOn: 'hillshade' });
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'error', error: 'connection lost' });
    expect(registerArchive).not.toHaveBeenCalled();
    expect(files.size).toBe(0);
    await mod.checkRegionPack('hex-river');
    expect(state().status).toBe('absent');
  });

  it('refuses a file that is not the size the manifest gives', async () => {
    const { fs, files } = fakeFs({ short: 'contours' });
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    expect(state().status).toBe('error');
    expect(state().error).toMatch(/contours/);
    expect(files.size).toBe(0);
    expect(registerArchive).not.toHaveBeenCalled();
  });

  it('says when the site has a newer map, and ignores a manifest that is not one', async () => {
    const { fs } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest({ rubbish: true });
    expect(state().updateTo).toBeUndefined();
    expect(mod.manifest()).toEqual(V1);
    mod.useSiteManifest(V2);
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111', updateTo: '2222222222222222' });
    expect(mod.manifest()).toEqual(V2);
  });

  it('updates: the new copy replaces the old only when complete', async () => {
    const { fs, files, serve } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest(V2);
    serve(V2);
    await mod.downloadRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '2222222222222222' });
    expect(state().updateTo).toBeUndefined();
    expect(files.get('packs/map-hex-river/trails.pmtiles')).toBe(11);
    expect([...files.keys()].some((k) => k.includes('.new'))).toBe(false);
  });

  it('keeps the old copy, still served, when an update fails', async () => {
    const good = fakeFs();
    mod.configureRegionPacks(good.fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest(V2);
    good.serve(V2);
    const failing = good.fs.download;
    good.fs.download = async (url, path, p) => {
      if (url.includes('terrain')) throw new Error('connection lost');
      return failing(url, path, p);
    };
    unregisterArchive.mockClear();
    await mod.downloadRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111', updateTo: '2222222222222222', error: 'connection lost' });
    expect(good.files.get('packs/map-hex-river/trails.pmtiles')).toBe(10);
    expect([...good.files.keys()].some((k) => k.includes('.new'))).toBe(false);
    expect(unregisterArchive).not.toHaveBeenCalled();
  });

  it('asks the site for its manifest before downloading, and carries on without it', async () => {
    const { fs, serve } = fakeFs();
    serve(V2);
    const fetchSite = vi.fn(async () => V2);
    mod.configureRegionPacks(fs, V1, fetchSite);
    await mod.downloadRegionPack('hex-river');
    expect(fetchSite).toHaveBeenCalledOnce();
    expect(state()).toMatchObject({ status: 'ready', version: '2222222222222222' });

    vi.resetModules();
    mod = await import('./region-packs');
    const second = fakeFs();
    mod.configureRegionPacks(second.fs, V1, async () => { throw new Error('offline'); });
    await mod.downloadRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111' });
  });

  it('does nothing when asked to download a region already downloading', async () => {
    const { fs } = fakeFs();
    const download = vi.spyOn(fs, 'download');
    mod.configureRegionPacks(fs, V1);
    await Promise.all([mod.downloadRegionPack('hex-river'), mod.downloadRegionPack('hex-river')]);
    expect(download).toHaveBeenCalledTimes(4);
  });

  it('deletes: the files go, and the map goes back to the site', async () => {
    const { fs, files } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    await mod.deleteRegionPack('hex-river');
    expect(state().status).toBe('absent');
    expect(unregisterArchive.mock.calls.map((c) => c[0])).toEqual(NAMES.map(KEY));
    expect(files.size).toBe(0);
  });

  it('adds up the space the downloaded regions use', async () => {
    const { fs } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    expect(get(mod.usedBytes)).toBe(0);
    await mod.downloadRegionPack('hex-river');
    expect(get(mod.usedBytes)).toBe(100);
    await mod.deleteRegionPack('hex-river');
    expect(get(mod.usedBytes)).toBe(0);
  });

  it('puts the old copy back, still served, when the new one cannot take its place', async () => {
    const opts: { failMoveFrom?: string } = {};
    const { fs, files, serve } = fakeFs(opts);
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest(V2);
    serve(V2);
    opts.failMoveFrom = 'packs/map-hex-river.new';
    registerArchive.mockClear();
    await mod.downloadRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111', updateTo: '2222222222222222', error: 'storage full' });
    expect(files.get('packs/map-hex-river/trails.pmtiles')).toBe(10);
    expect([...files.keys()].some((k) => k.includes('.new') || k.includes('.old'))).toBe(false);
    // The old copy was let go of for the swap, so it is taken up again.
    expect(registerArchive).toHaveBeenCalledWith(KEY('trails'), 'https://localhost/_f/packs/map-hex-river/trails.pmtiles');
  });

  it('keeps the old copy through a swap that could not be undone and a second try that fails too', async () => {
    // Found in review: with the old copy stuck aside, the next try deleted it before it had
    // a new one in place, and a second failure left the phone with no map of the region.
    const opts: { failMovesFrom?: string[] } = {};
    const { fs, files, serve } = fakeFs(opts);
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest(V2);
    serve(V2);
    // Neither the new copy can take its place nor the old one go back.
    opts.failMovesFrom = ['packs/map-hex-river.new', 'packs/map-hex-river.old'];
    await mod.downloadRegionPack('hex-river');
    expect(files.get('packs/map-hex-river.old/trails.pmtiles')).toBe(10);
    // The old copy can move again; the new one still cannot take its place.
    opts.failMovesFrom = ['packs/map-hex-river.new'];
    registerArchive.mockClear();
    await mod.downloadRegionPack('hex-river');
    expect(files.get('packs/map-hex-river/trails.pmtiles')).toBe(10);
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111', error: 'storage full' });
    expect(registerArchive).toHaveBeenCalledWith(KEY('trails'), 'https://localhost/_f/packs/map-hex-river/trails.pmtiles');
    expect([...files.keys()].some((k) => k.includes('.new') || k.includes('.old'))).toBe(false);
  });

  it('says what went wrong with the new copy, not with putting the old one back', async () => {
    const opts: { failMovesFrom?: string[] } = {};
    const { fs, serve } = fakeFs(opts);
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest(V2);
    serve(V2);
    opts.failMovesFrom = ['packs/map-hex-river.new', 'packs/map-hex-river.old'];
    await mod.downloadRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'error', error: 'storage full' });
  });

  it('does not trade a whole copy set aside for a broken one in its place', async () => {
    // Found in review: the note alone was taken as proof that the copy in place is whole.
    const { fs, files } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    await fs.moveDir('packs/map-hex-river', 'packs/map-hex-river.old');
    // In place: a note, and three of the four files.
    files.set('packs/map-hex-river/pack.json', files.get('packs/map-hex-river.old/pack.json')!);
    for (const n of ['trails', 'contours', 'hillshade']) files.set(`packs/map-hex-river/${n}.pmtiles`, 1);
    registerArchive.mockClear();
    await mod.checkRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111' });
    expect(files.get('packs/map-hex-river/terrain.pmtiles')).toBeDefined();
    expect(files.get('packs/map-hex-river/trails.pmtiles')).toBe(10);
    expect(registerArchive).toHaveBeenCalledTimes(4);
  });

  it('leaves nothing behind once an update is in place', async () => {
    const { fs, files, serve } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest(V2);
    serve(V2);
    await mod.downloadRegionPack('hex-river');
    expect([...files.keys()].some((k) => k.includes('.old'))).toBe(false);
  });

  it('finds the old copy again when the app was closed in the middle of a swap', async () => {
    const { fs, files } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    // Closed between the two moves: the old copy set aside, the new one not yet in its place.
    await fs.moveDir('packs/map-hex-river', 'packs/map-hex-river.old');
    files.set('packs/map-hex-river.new/trails.pmtiles', 11);
    registerArchive.mockClear();
    await mod.checkRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111' });
    expect(registerArchive).toHaveBeenCalledTimes(4);
    expect([...files.keys()].some((k) => k.includes('.new') || k.includes('.old'))).toBe(false);
  });

  it('clears away a set-aside copy when the new one did take its place', async () => {
    const { fs, files } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    files.set('packs/map-hex-river.old/trails.pmtiles', 9);
    await mod.checkRegionPack('hex-river');
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111' });
    expect([...files.keys()].some((k) => k.includes('.old'))).toBe(false);
  });

  it('keeps a downloaded region listed, and deletable, when the site stops offering it', async () => {
    const { fs, files } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('hex-river');
    mod.useSiteManifest({ regions: [] });
    expect(get(mod.offeredRegions)).toEqual([]);
    expect(state()).toMatchObject({ status: 'ready', version: '1111111111111111', bytes: 100 });
    expect(get(mod.usedBytes)).toBe(100);
    await mod.deleteRegionPack('hex-river');
    expect(state().status).toBe('absent');
    expect(files.size).toBe(0);
    expect(unregisterArchive).toHaveBeenCalledWith(KEY('trails'));
  });

  it('finds a map left on the phone by an older app, for a region no list names', async () => {
    const { fs, files } = fakeFs();
    files.set('packs/map-old-place/trails.pmtiles', 70);
    files.set('packs/map-old-place/pack.json', JSON.stringify({ version: '0000000000000000', bytes: 70 }));
    files.set('packs/map-broken/trails.pmtiles', 5);
    files.set('packs/satellite-hex-river.pmtiles', 500);
    mod.configureRegionPacks(fs, V1);
    await mod.findLeftoverPacks();
    const all = get(mod.regionPacks);
    expect(all['old-place']).toMatchObject({ status: 'ready', version: '0000000000000000', bytes: 70 });
    // A folder with no finishing note is counted by what is in it, so it can still be cleared.
    expect(all['broken']).toMatchObject({ status: 'ready', bytes: 5 });
    expect(all['hex-river']).toBeUndefined();
    expect(get(mod.usedBytes)).toBe(75);
    await mod.deleteRegionPack('old-place');
    expect([...files.keys()].some((k) => k.startsWith('packs/map-old-place'))).toBe(false);
    expect(files.has('packs/satellite-hex-river.pmtiles')).toBe(true);
  });

  it('ignores a region the manifest does not list', async () => {
    const { fs } = fakeFs();
    mod.configureRegionPacks(fs, V1);
    await mod.downloadRegionPack('cederberg');
    expect(get(mod.regionPacks)['cederberg']).toBeUndefined();
  });
});
