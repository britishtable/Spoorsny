import { describe, expect, it, vi } from 'vitest';
import { loadOverviews } from './overviews';

describe('loadOverviews', () => {
  it("reads the region's file", async () => {
    const f = vi.fn(async () => new Response('{"overviews":{"explore":{"intro":"Two waterfalls."}}}'));
    const got = await loadOverviews(f as unknown as typeof fetch, '/base', 'overberg');
    expect(f).toHaveBeenCalledWith('/base/data/overviews-overberg.json');
    expect(got.explore?.intro).toBe('Two waterfalls.');
  });
  it('is empty when the file is missing or cannot be read', async () => {
    expect(await loadOverviews((async () => new Response('', { status: 404 })) as typeof fetch, '', 'x')).toEqual({});
    expect(await loadOverviews((async () => { throw new Error('offline'); }) as typeof fetch, '', 'x')).toEqual({});
  });
});
