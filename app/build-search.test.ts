import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GONE_ROUTES } from './src/lib/data/former-ids';
import { SITE } from './src/lib/seo/seo';

/**
 * Walks the built site as a search engine does and reads every page's own word on whether it may be
 * listed, and at which address. Like build-output.test.ts it runs on a machine that has run
 * `npm run build`, and stays quiet on a clean checkout. A build under a path (BASE_PATH) is not read.
 */
const build = resolve(process.cwd(), 'build');
const built = existsSync(resolve(build, 'sitemap.xml'));

interface Page { path: string; html: string; noindex: boolean; canonicals: string[]; refresh: string | null }

function read(file: string): Page {
  const html = readFileSync(resolve(build, file), 'utf-8');
  return {
    path: `/${file.replace(/\\/g, '/').replace(/\.html$/, '').replace(/^index$/, '')}`,
    html,
    noindex: /<meta name="robots" content="noindex"\s*\/?>/.test(html),
    canonicals: [...html.matchAll(/<link rel="canonical" href="([^"]*)"/g)].map((m) => m[1]),
    refresh: /<meta http-equiv="refresh" content="0;url=([^"]*)"/.exec(html)?.[1] ?? null
  };
}

// The game is built apart and put beside the site by deploy.yml; maps and data are not pages.
const pages = built
  ? readdirSync(build, { recursive: true, encoding: 'utf-8' })
      .filter((f) => f.endsWith('.html') && !/^(games|tiles|data)[\\/]/.test(f))
      .map(read)
  : [];
const byPath = new Map(pages.map((p) => [p.path, p]));
const locs = built ? [...readFileSync(resolve(build, 'sitemap.xml'), 'utf-8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]) : [];
// The parts of a trail whose longest part is another page (scripts/same-trail.ts).
const partOf = new Map(
  built
    ? (JSON.parse(readFileSync(resolve(build, 'data', 'routes-index.json'), 'utf-8')) as { id: string; slug?: string; sameTrailAs?: string }[])
        .filter((r) => r.sameTrailAs).map((r) => [`/route/${r.slug ?? r.id}`, `/route/${r.sameTrailAs}`])
    : []
);

describe.runIf(built)('the built site, as a search engine reads it', () => {
  it('has pages to read', () => {
    expect(pages.length).toBeGreaterThan(500);
  });

  it('lets a search engine list the map, the routes, the areas, the privacy page and the terms of use, and marks every other page noindex', () => {
    const open = pages.filter((p) => !p.noindex && p.refresh === null).map((p) => p.path).filter((p) => !/^\/(route|area)\//.test(p));
    expect(open.sort()).toEqual(['/', '/privacy', '/terms']);
    // A page robots.txt keeps a search engine from reading is one whose noindex it never sees.
    expect(readFileSync(resolve(build, 'robots.txt'), 'utf-8')).not.toContain('Disallow');
  });

  it('gives every page that may be listed exactly one address to list, whole and as it is served: its own, or the longest part of the same trail', () => {
    for (const to of partOf.values()) expect(locs).toContain(SITE + to);
    const wrong = pages
      .filter((p) => p.refresh === null)
      .filter((p) => (p.noindex ? p.canonicals.length > 0 : p.canonicals.length !== 1 || p.canonicals[0] !== SITE + (partOf.get(p.path) ?? p.path)))
      .map((p) => `${p.path}: ${p.canonicals.join(' ')}`);
    expect(wrong).toEqual([]);
  });

  it('forwards every old address, by either kind of OpenStreetMap number, to a page that may be listed, and says that page is the one', () => {
    const forwards = pages.filter((p) => p.refresh !== null);
    expect(forwards.filter((p) => p.path.startsWith('/route/osm-way-')).length).toBeGreaterThan(400);
    expect(forwards.filter((p) => /^\/route\/osm-\d/.test(p.path)).length).toBeGreaterThan(80);
    const wrong = forwards.filter((p) => {
      const to = byPath.get(p.refresh!);
      const said = p.refresh!.startsWith('/route/') ? !p.noindex && p.canonicals.join() === SITE + p.refresh : p.noindex && p.canonicals.length === 0;
      return !said || !to || to.noindex || to.refresh !== null || !p.html.includes(`<a href="${p.refresh}">`);
    });
    expect(wrong.map((p) => `${p.path} -> ${p.refresh}`)).toEqual([]);
    // No route's own page is at a number.
    expect(pages.filter((p) => p.refresh === null && p.path.startsWith('/route/osm-')).map((p) => p.path)).toEqual([]);
  });

  it('lists no parkrun and no warning as a trail, and leaves their old addresses out of search, each opening its area', () => {
    expect(pages.filter((p) => p.refresh === null && /^\/route\/.*(park-?run|caution)/.test(p.path)).map((p) => p.path)).toEqual([]);
    for (const [address, area] of Object.entries(GONE_ROUTES)) {
      expect(byPath.get(`/route/${address}`)).toMatchObject({ refresh: `/area/${area}`, noindex: true });
      expect(locs).not.toContain(`${SITE}/route/${address}`);
    }
  });

  it("says on every route's page, in its title and its description, the route's name and that it is a hike", () => {
    const said = (html: string, of: RegExp) => (of.exec(html)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    const routes = pages.filter((p) => p.refresh === null && p.path.startsWith('/route/'));
    const wrong = routes.filter(({ html }) => {
      const name = said(html, /<h1[^>]*>([^<]*)<\/h1>/);
      return !name || [said(html, /<title>([^<]*)<\/title>/), said(html, /<meta name="description" content="([^"]*)"/)]
        .some((text) => !text.startsWith(name) || !/\b(hike|hiking trail)\b/.test(text.slice(name.length)));
    });
    expect(wrong.map((p) => p.path)).toEqual([]);
  });

  it('links to no old address from any page', () => {
    const old = new Set(pages.filter((p) => p.refresh !== null).map((p) => p.path));
    const wrong = pages.flatMap((p) => [...p.html.matchAll(/<a\b[^>]*\bhref="([^"#?]+)/g)]
      .map((m) => new URL(m[1], SITE + p.path).pathname)
      .filter((to) => old.has(to)).map((to) => `${p.path} links to ${to}`));
    expect(wrong).toEqual([]);
  });

  it('lists in the sitemap only pages that are in the build and may be listed, each once', () => {
    expect(new Set(locs).size).toBe(locs.length);
    const wrong = locs.filter((l) => {
      const page = byPath.get(l.slice(SITE.length));
      return !l.startsWith(`${SITE}/`) || !page || page.noindex || page.refresh !== null || page.canonicals[0] !== l;
    });
    expect(wrong).toEqual([]);
  });
});
