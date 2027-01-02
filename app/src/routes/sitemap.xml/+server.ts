import { readFileSync } from 'node:fs';
import { NATIVE } from '$lib/native/flag';
import { SITE, type AreaLink } from '$lib/seo/seo';
import type { RouteIndexEntry } from '$lib/data/types';

// Written once, at build time, from the same generated files the pages are prerendered from
// (cwd is app/): the map, every area page and every route in the catalogue, each trail once: of the
// parts of one trail, only the one the others name as the page to list.
export const prerender = !NATIVE;

export function GET(): Response {
  const read = <T>(file: string) => JSON.parse(readFileSync(`static/data/${file}`, 'utf-8')) as T;
  const paths = [
    '/',
    ...read<AreaLink[]>('area-pages.json').map((a) => `/area/${a.id}`),
    ...read<RouteIndexEntry[]>('routes-index.json').filter((r) => !r.sameTrailAs).map((r) => `/route/${r.slug ?? r.id}`),
    '/privacy',
    '/terms'
  ];
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    paths.map((p) => `  <url><loc>${SITE}${p}</loc></url>\n`).join('') +
    '</urlset>\n';
  return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
}
