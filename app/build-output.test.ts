import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Guarded like transform.test.ts's anti-drift check: CI runs the unit tests
// before anything is built, so this asserts on a developer machine that has
// run `npm run build` and stays quiet on a clean checkout.
const build = resolve(process.cwd(), 'build');

describe('the built site', () => {
  it('ships no source maps', () => {
    if (!existsSync(build)) return;
    const maps = readdirSync(build, { recursive: true, encoding: 'utf-8' }).filter((f) => f.endsWith('.map'));
    expect(maps).toEqual([]);
  });

  it('does not ship the route editor', () => {
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, 'draw'))).toBe(false);
    expect(existsSync(resolve(build, 'draw.html'))).toBe(false);
  });

  it("sells nothing: no page to buy on, and none of the plugin the app buys with", () => {
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, 'premium.html'))).toBe(false);
    expect(existsSync(resolve(build, 'premium'))).toBe(false);
    const code = readdirSync(resolve(build, '_app'), { recursive: true, encoding: 'utf-8' }).filter((f) => f.endsWith('.js'))
      .map((f) => readFileSync(resolve(build, '_app', f), 'utf-8')).join('\n');
    expect(code).not.toMatch(/purchaseSubscriptionOption|goog_|WITHOUT_PRORATION/);
  });

  it('still ships the pages that matter', () => {
    // strict: false removes the adapter's own guarantee that every route was
    // prerendered, so the pages we DO want are asserted here instead.
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, 'index.html'))).toBe(true);
    expect(existsSync(resolve(build, 'route'))).toBe(true);
    expect(existsSync(resolve(build, 'data', 'routes-index.json'))).toBe(true);
  });

  it('ships the admin page: it holds no secrets, the server decides who may read the list', () => {
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, 'admin.html'))).toBe(true);
  });

  it('ships the friends pages, including the one an invite link opens', () => {
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, 'f.html'))).toBe(true);
    expect(existsSync(resolve(build, 'friends.html'))).toBe(true);
    expect(existsSync(resolve(build, 'friends', 'hike.html'))).toBe(true);
    expect(existsSync(resolve(build, 'profile.html'))).toBe(true);
  });

  it("ships the page of places you've been, and the list of places the server reads", () => {
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, 'been.html'))).toBe(true);
    expect(existsSync(resolve(build, 'data', 'landmark-index.json'))).toBe(true);
  });

  it('ships what a search engine asks for first, and a page for every hiking area', () => {
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, 'sitemap.xml'))).toBe(true);
    expect(existsSync(resolve(build, 'robots.txt'))).toBe(true);
    expect(existsSync(resolve(build, 'area', 'table-mountain.html'))).toBe(true);
  });

  it('ships assetlinks.json, which lets Android open invite links in the app', () => {
    if (!existsSync(build)) return;
    expect(existsSync(resolve(build, '.well-known', 'assetlinks.json'))).toBe(true);
  });
});
