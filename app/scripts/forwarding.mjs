import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The page left at an old address: /route/osm-way-350361558, whose route is now at
 * /route/shipwreck-trail. GitHub Pages cannot answer with a real redirect, and what SvelteKit leaves
 * there is a bare refresh, so search engines went on listing both. This says it every way a page can:
 * the new address is the one to list (canonical), the reader is sent on at once, and there is a link.
 *
 * A forward to an area is a route that is gone (GONE_ROUTES in src/lib/data/former-ids.ts): the area
 * is not that route's new page, so the old address asks to be dropped from search instead.
 */
const SITE = 'https://spoorsny.app';

/** @param {string} location where it forwards to, with the path the site is served under */
export function forwardingPage(location, base = '') {
  const to = location.slice(base.length);
  const moved = to.startsWith('/route/');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${moved ? 'This page has moved' : 'This page is gone'} | Spoorsny</title>
${moved ? `<link rel="canonical" href="${SITE}${to}">` : '<meta name="robots" content="noindex">'}
<meta http-equiv="refresh" content="0;url=${location}">
<script>location.replace(${JSON.stringify(location)});</script>
</head>
<body>
<p>${moved ? 'This page has moved' : 'This page is gone. The hikes near it are here'}: <a href="${location}">${SITE.slice(8)}${to}</a></p>
</body>
</html>
`;
}

/**
 * Writes that page over each forward the build prerendered into `pagesDir`; says how many.
 * @param {string} pagesDir
 * @param {Map<string, { location: string }>} redirects the build's own list: old path to new
 */
export function writeForwardingPages(pagesDir, redirects, base = '') {
  for (const [path, { location }] of redirects) {
    // Every address is a route's id or name: letters, digits and hyphens. Anything else would need escaping.
    if (!/^[\w/-]+$/.test(location)) throw new Error(`${path} forwards to an address this cannot write: ${location}`);
    writeFileSync(join(pagesDir, `${path.slice(base.length + 1)}.html`), forwardingPage(location, base));
  }
  return redirects.size;
}
