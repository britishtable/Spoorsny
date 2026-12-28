import { describe, it, expect, vi } from 'vitest';
import { load } from './[id]/+page';

const route = { id: 'r1' };

function run(fetch: typeof globalThis.fetch, id = 'r1') {
  // Only params and fetch are used by the load.
  return load({ params: { id }, fetch } as unknown as Parameters<typeof load>[0]);
}

describe('the route page load', () => {
  it('fetches the route json and returns it as { route }', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(route)));
    expect(await run(fetch)).toEqual({ route });
    expect(fetch).toHaveBeenCalledWith('/data/routes/r1.json');
  });

  it('throws a 404 when the route is not there', async () => {
    const fetch = vi.fn(async () => new Response('nope', { status: 404 }));
    await expect(run(fetch)).rejects.toMatchObject({ status: 404 });
  });

  it("sends a retired route id's link on to the route that took its place", async () => {
    const id = 'table-mountain--newlands-east--nursery-ravine';
    const fetch = vi.fn(async () => new Response(JSON.stringify({ id })));
    await expect(run(fetch, 'osm-7057849')).rejects.toMatchObject({ status: 301, location: `/route/${id}` });
    expect(fetch).toHaveBeenCalledWith(`/data/routes/${id}.json`);
  });

  it("sends a retired route id straight to its new route's readable address", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ id: 'osm-2616770', slug: 'giants-cup-trail' })));
    await expect(run(fetch, 'osm-way-101560371')).rejects.toMatchObject({ status: 301, location: '/route/giants-cup-trail' });
  });

  it('sends the address of a route that was no trail on to its area, asking for no route file', async () => {
    const fetch = vi.fn();
    for (const id of ['parkrun-parkrun', 'osm-way-468814000']) await expect(run(fetch, id)).rejects.toMatchObject({ status: 301, location: '/area/overberg' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("forwards a route's id address to its readable one", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ id: 'osm-2616770', slug: 'giants-cup-trail' })));
    await expect(run(fetch, 'osm-2616770')).rejects.toMatchObject({ status: 308, location: '/route/giants-cup-trail' });
  });
});
