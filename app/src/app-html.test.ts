import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('app.html', () => {
  it('lets a reader pinch a page larger: only the map page holds the zoom (lib/page-zoom.ts)', () => {
    const html = readFileSync('src/app.html', 'utf-8');
    const vp = html.match(/name="viewport" content="([^"]+)"/)![1];
    expect(vp).toBe('width=device-width, initial-scale=1');
  });
});
