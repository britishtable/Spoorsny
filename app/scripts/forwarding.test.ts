import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { forwardingPage, writeForwardingPages } from './forwarding.mjs';

describe('the page left at an old address', () => {
  it('names the new address as the one to list, sends the reader on at once, and links there', () => {
    const html = forwardingPage('/route/shipwreck-trail');
    expect(html).toContain('<link rel="canonical" href="https://spoorsny.app/route/shipwreck-trail">');
    expect(html).toContain('<meta http-equiv="refresh" content="0;url=/route/shipwreck-trail">');
    expect(html).toContain('<a href="/route/shipwreck-trail">');
    expect(html).not.toContain('noindex');
  });

  it('is kept out of search, with no address to list, where the route is gone and only its area is left', () => {
    const html = forwardingPage('/area/overberg');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toContain('canonical');
    expect(html).toContain('<meta http-equiv="refresh" content="0;url=/area/overberg">');
    expect(html).toContain('<a href="/area/overberg">');
  });

  it('leaves the path the site is served under out of the address to list', () => {
    const html = forwardingPage('/KaapSpoor/route/a', '/KaapSpoor');
    expect(html).toContain('href="https://spoorsny.app/route/a"');
    expect(html).toContain('url=/KaapSpoor/route/a"');
  });

  it('is written over the one the build made, for every forward and nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forward-'));
    mkdirSync(join(dir, 'route'));
    writeFileSync(join(dir, 'route/osm-way-1.html'), 'made by the build');
    writeFileSync(join(dir, 'route/b.html'), 'a page');
    expect(writeForwardingPages(dir, new Map([['/KaapSpoor/route/osm-way-1', { location: '/KaapSpoor/route/b' }]]), '/KaapSpoor')).toBe(1);
    expect(readFileSync(join(dir, 'route/osm-way-1.html'), 'utf-8')).toBe(forwardingPage('/KaapSpoor/route/b', '/KaapSpoor'));
    expect(readFileSync(join(dir, 'route/b.html'), 'utf-8')).toBe('a page');
    rmSync(dir, { recursive: true });
  });
});
