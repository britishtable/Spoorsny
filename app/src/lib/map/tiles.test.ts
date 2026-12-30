import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildStyle } from './style';
import { tileFileUrl } from './tile-manifest';
import { regionById } from './region';

// NATIVE is a build-time constant; the native branch is exercised here by
// forcing the flag on for this file only.
vi.mock('$lib/native/flag', () => ({ NATIVE: true }));

afterEach(() => vi.unstubAllGlobals());

describe('the version of an archive read from', () => {
  it('is the published one, unless the phone has its own copy: then that copy’s, or none where it is not known', async () => {
    vi.resetModules();
    const { archiveHash, registerArchive, unregisterArchive } = await import('./tiles');
    expect(archiveHash('k', 'site')).toBe('site');
    registerArchive('k', 'https://localhost/a', 'phone');
    expect(archiveHash('k', 'site')).toBe('phone');
    registerArchive('k', 'https://localhost/a');
    expect(archiveHash('k', 'site')).toBeUndefined();
    unregisterArchive('k');
    expect(archiveHash('k', 'site')).toBe('site');
  });
});

describe('createTileProtocol (native)', () => {
  const KEY = tileFileUrl('trails', 'cape-town');
  const LOCAL = 'https://localhost/_capacitor_file_/data/packs/map-cape-town/trails.pmtiles';

  it('names every archive by its public address', () => {
    const style = buildStyle('selfhosted', '', regionById('hex-river'));
    const urls = Object.values(style.sources)
      .map((s) => ('url' in s ? s.url : undefined))
      .filter((u): u is string => !!u && u.startsWith('pmtiles://'));
    const ofTheRegion = urls.filter((u) => u.includes('-hex-river.'));
    expect(ofTheRegion).toHaveLength(3);
    for (const u of ofTheRegion) expect(u).toMatch(/^pmtiles:\/\/https:\/\/tiles\.spoorsny\.app\/[a-z]+-hex-river\.[0-9a-f]{8}\.pmtiles$/);
    // The country backdrop is the one map the app does carry: read from inside it.
    expect(urls.filter((u) => !ofTheRegion.includes(u)).sort()).toEqual([
      'pmtiles:///tiles/backdrop-relief-za.pmtiles',
      'pmtiles:///tiles/backdrop-za.pmtiles'
    ]);
  });

  it('registers nothing up front: no map is inside the app', async () => {
    vi.resetModules();
    const { createTileProtocol } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    expect(createTileProtocol().get(KEY)).toBeUndefined();
  });

  // A minimal valid archive: a v3 header and a root directory of zero entries.
  const archive = () => {
    const b = new Uint8Array(128);
    const v = new DataView(b.buffer);
    v.setUint16(0, 0x4d50, true);
    v.setUint8(7, 3);
    v.setBigUint64(8, 127n, true);
    v.setBigUint64(16, 1n, true);
    v.setUint8(97, 1);
    v.setInt32(110, 100000000, true);
    v.setInt32(114, 100000000, true);
    return b;
  };
  const jsonRequest = (protocol: { tilev4: (...a: never[]) => Promise<unknown> }) => {
    const { url } = buildStyle('selfhosted', '').sources.trails as { url: string };
    return protocol.tilev4({ url, type: 'json' } as never, new AbortController() as never);
  };

  it('reads an archive that is not on the phone from the site, by ranges', async () => {
    const fetchMock = vi.fn(async () => new Response(archive(), { status: 206, headers: { 'Content-Length': '128' } }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    const protocol = createTileProtocol();
    await jsonRequest(protocol);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe(KEY);
    // The library's own ranged source, not the whole-file one a phone copy needs.
    expect(protocol.get(KEY)!.source.constructor.name).toBe('FetchSource');
  });

  it('reads a downloaded archive whole from the phone, never from the site', async () => {
    const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol, registerArchive } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    registerArchive(KEY, LOCAL);
    await jsonRequest(createTileProtocol());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit?];
    expect(url).toBe(LOCAL);
    expect(new Headers(init?.headers).has('range')).toBe(false);
  });

  it('shares a downloaded source, not the PMTiles, between protocols', async () => {
    vi.resetModules();
    const { createTileProtocol, registerArchive } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    registerArchive(KEY, LOCAL);
    const a = createTileProtocol().get(KEY)!;
    const b = createTileProtocol().get(KEY)!;
    expect(a).not.toBe(b);
    expect(a.source).toBe(b.source);
  });

  it('recovers on the next map after a failed first load', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation(async () => new Response(archive(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol, registerArchive } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    registerArchive(KEY, LOCAL);
    await expect(jsonRequest(createTileProtocol())).rejects.toThrow();
    await expect(jsonRequest(createTileProtocol())).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('makes no further fetch for a second protocol once a load has succeeded', async () => {
    const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol, registerArchive } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    registerArchive(KEY, LOCAL);
    await jsonRequest(createTileProtocol());
    await jsonRequest(createTileProtocol());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("releases only the left region's downloaded archives, so leaving it frees their memory", async () => {
    const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol, registerArchive, releaseRegion } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    registerArchive(KEY, LOCAL);
    await jsonRequest(createTileProtocol());
    releaseRegion('hex-river');
    await jsonRequest(createTileProtocol());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    releaseRegion('cape-town');
    await jsonRequest(createTileProtocol());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('goes back to the site once a downloaded archive is forgotten, on maps already open', async () => {
    vi.resetModules();
    const { createTileProtocol, registerArchive, unregisterArchive } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    const protocol = createTileProtocol();
    registerArchive(KEY, LOCAL);
    expect(protocol.get(KEY)!.source.constructor.name).toBe('WholeFileSource');
    unregisterArchive(KEY);
    expect(protocol.get(KEY)).toBeUndefined();
    expect(createTileProtocol().get(KEY)).toBeUndefined();
  });

  it('serves a downloaded pack under its key from its file URL, on maps already open', async () => {
    const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol, registerArchive } = await import('./tiles');
    (await import('./tiles')).archivesFound();
    const protocol = createTileProtocol();
    registerArchive('/packs/satellite-hex-river.pmtiles', 'https://localhost/_capacitor_file_/data/sat.pmtiles');
    expect(protocol.get('/packs/satellite-hex-river.pmtiles')).toBeDefined();
    await protocol.tilev4({ url: 'pmtiles:///packs/satellite-hex-river.pmtiles', type: 'json' } as never, new AbortController() as never);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('https://localhost/_capacitor_file_/data/sat.pmtiles');
  });

  it('holds every read until the phone has been searched for downloaded regions', async () => {
    const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol, registerArchive, archivesFound } = await import('./tiles');
    // The map asks at once, before start-up has registered the copy on the phone.
    const read = jsonRequest(createTileProtocol());
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    registerArchive(KEY, LOCAL);
    archivesFound();
    await read;
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(LOCAL);
  });

  describe('the country backdrop, which the app carries', () => {
    const BACKDROP = '/tiles/backdrop-za.pmtiles';
    const backdropRequest = (protocol: { tilev4: (...a: never[]) => Promise<unknown> }) =>
      protocol.tilev4({ url: `pmtiles://${BACKDROP}`, type: 'json' } as never, new AbortController() as never);

    it('is read whole, in one plain request: the phone serves files wrongly by ranges', async () => {
      const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      vi.resetModules();
      const { createTileProtocol, archivesFound } = await import('./tiles');
      archivesFound();
      const protocol = createTileProtocol();
      expect(protocol.get(BACKDROP)!.source.constructor.name).toBe('WholeFileSource');
      expect(protocol.get('/tiles/backdrop-relief-za.pmtiles')!.source.constructor.name).toBe('WholeFileSource');
      await backdropRequest(protocol);
      await backdropRequest(protocol);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit?];
      expect(url).toBe(BACKDROP);
      expect(new Headers(init?.headers).has('range')).toBe(false);
    });

    it('does not wait for the phone to be searched: it is in the app, so the map is there at once', async () => {
      // Fake clocks, or the four-second give-up on the search would let a waiting read pass.
      vi.useFakeTimers();
      const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      vi.resetModules();
      const { createTileProtocol } = await import('./tiles');
      // archivesFound() is never called, and no time passes.
      void backdropRequest(createTileProtocol());
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(BACKDROP);
      vi.useRealTimers();
    });

    it('is not let go when the map leaves a region', async () => {
      const fetchMock = vi.fn(async () => new Response(archive(), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      vi.resetModules();
      const { createTileProtocol, releaseRegion, archivesFound } = await import('./tiles');
      archivesFound();
      await backdropRequest(createTileProtocol());
      releaseRegion('cape-town');
      await backdropRequest(createTileProtocol());
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  it('stops waiting after a few seconds if the phone never answers', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response(archive(), { status: 206 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { createTileProtocol } = await import('./tiles');
    const read = jsonRequest(createTileProtocol());
    await vi.advanceTimersByTimeAsync(4000);
    await read;
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(KEY);
    vi.useRealTimers();
  });
});
