import { describe, expect, it, vi } from 'vitest';
import { buildStyle, terrainSource } from './style';
import { regionById } from './region';

// The published website: built with VITE_REMOTE_TILES=1 (.github/workflows/deploy.yml).
vi.mock('./remote-tiles', () => ({ REMOTE_TILES: true }));

describe('the published website', () => {
  it('reads every map archive from tiles.spoorsny.app', () => {
    const region = regionById('hex-river');
    const sources = [...Object.values(buildStyle('selfhosted', '', region).sources), terrainSource('', region)];
    const urls = sources.map((s) => ('url' in s ? String(s.url) : '')).filter((u) => u.startsWith('pmtiles://'));
    expect(urls).toHaveLength(6);
    for (const u of urls) {
      expect(u).toMatch(/^pmtiles:\/\/https:\/\/tiles\.spoorsny\.app\/[a-z-]+-(hex-river|za)\.[0-9a-f]{8}\.pmtiles$/);
    }
  });
});
