import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadRouteLines, resetRouteLinesForTests } from './route-lines-data';

const body = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { routeId: 'r1' }, geometry: { type: 'LineString', coordinates: [] } }] };

beforeEach(() => resetRouteLinesForTests());

describe('loadRouteLines', () => {
  it('the route page, its locator map and the map share one fetch', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(body)));
    const [a, b] = await Promise.all([loadRouteLines(f as typeof fetch), loadRouteLines(f as typeof fetch)]);
    const c = await loadRouteLines(f as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(c).toBe(a);
    expect(a.features[0].properties.routeId).toBe('r1');
  });

  it('a failed fetch is not kept: the next caller tries again', async () => {
    const f = vi.fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify(body)));
    await expect(loadRouteLines(f as unknown as typeof fetch)).rejects.toThrow();
    await expect(loadRouteLines(f as unknown as typeof fetch)).resolves.toMatchObject({ type: 'FeatureCollection' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('an HTTP error is a failure, not an empty collection', async () => {
    const f = vi.fn(async () => new Response('', { status: 404 }));
    await expect(loadRouteLines(f as typeof fetch)).rejects.toThrow(/404/);
  });
});
