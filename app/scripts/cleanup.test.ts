// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { cleanBody, cleanSections, cleanTitle } from './cleanup';
import { transform, type RawDataset } from './transform';

describe('cleanTitle', () => {
  it("drops the guide's page suffix", () => {
    expect(cleanTitle('Platteklip Gorge - Table Mountain Hiking Guide')).toBe('Platteklip Gorge');
    expect(cleanTitle('Springs - Table Mountain Climbing Guide')).toBe('Springs');
    expect(cleanTitle('Wemmershoek Observation Point - Franschhoek Hiking Guide')).toBe('Wemmershoek Observation Point');
    expect(cleanTitle('Bloupunt - Montagu Hiking Guide')).toBe('Bloupunt');
  });
  it('parts words the scrape ran together, and collapses odd spacing', () => {
    expect(cleanTitle('CorridorFace - Table Mountain Scrambling Guide')).toBe('Corridor Face');
    expect(cleanTitle('ConstantiaNek & Bridle Path - Table Mountain Hiking Guide')).toBe('Constantia Nek & Bridle Path');
    expect(cleanTitle('ElsRavine')).toBe('Els Ravine');
    expect(cleanTitle('Blind Gully\u00a0 &\u00a0 Porcupine traverse')).toBe('Blind Gully & Porcupine traverse');
    expect(cleanTitle('Hangklip\u00a0 @ Pringle Bay')).toBe('Hangklip @ Pringle Bay');
    expect(cleanTitle('Llandudno Buttress (Llandudno Ravine Right Hand )')).toBe('Llandudno Buttress (Llandudno Ravine Right Hand)');
  });
  it('leaves a name with a capital inside it that is meant, and a plain title, alone', () => {
    expect(cleanTitle('McGregor Peak')).toBe('McGregor Peak');
    expect(cleanTitle("Lion's Head B (Twirly-Whirly route)")).toBe("Lion's Head B (Twirly-Whirly route)");
  });
});

describe('cleanBody', () => {
  it('drops the slideshow caption lines and the instructions for the slideshow', () => {
    expect(cleanBody('Wood Ravine is the closest.\nMM 7 Buttresses Traverse 1 \u200e(text)\u200e', 'x'))
      .toBe('Wood Ravine is the closest.');
    expect(cleanBody('Down the path.\nMM-Hole in the Wall route', 'x')).toBe('Down the path.');
    expect(cleanBody("Off we go.\nMM Spring - Wood Traverse 'D'\nIf the slideshow does not start automatically then click on the dots\nThen up the gully.", 'x'))
      .toBe('Off we go.\nThen up the gully.');
  });
  it('drops photo captions that sit beside a slideshow, before or after it', () => {
    expect(cleanBody('Over the falls.\nIn the main watercourse of Cairn\nR\navine\nThe head of the ravine above\nMM Cairn Ravine', 'Cairn Ravine'))
      .toBe('Over the falls.');
    expect(cleanBody("Descend to the ravine.\nHout Bay Corner 'C'\nIf the slideshow does not play automatically, use the arrows\nPanorama from top of Hout Bay Corner", 'Hout Bay Corner'))
      .toBe('Descend to the ravine.');
  });
  it("drops a caption that is only the page's own title, after a finished sentence", () => {
    expect(cleanBody('Return via Swartboskloof.\nSwartboskam', 'Swartboskam')).toBe('Return via Swartboskloof.');
    expect(cleanBody('Climb the chimney.\nLlandundo Ravine', 'Llandudno Ravine')).toBe('Climb the chimney.');
    expect(cleanBody('Up and over.\nKrom River at du Toits', "Krom River (du Toit's to Waterfalls)")).toBe('Up and over.');
    expect(cleanBody('Corridor\nFace - Table Mountain Scrambling Guide', 'CorridorFace - Table Mountain Scrambling Guide', true)).toBe('');
    expect(cleanBody('An easy walk.\nKey Statistics', 'Hangklip')).toBe('An easy walk.');
  });
  it("keeps the guide's figures that sit above a slideshow", () => {
    expect(cleanBody('70m to 920m\nTime\n: 5 to 6 hours up\nConstantiaberg West Ridge\nIf the slideshow does not start automatically click on the dots', 'Constantiaberg West Ridge'))
      .toBe('70m to 920m\nTime\n: 5 to 6 hours up');
  });
  it('keeps a real sentence without a full stop, and a list of names', () => {
    expect(cleanBody('Approached along the Pipe Track.\nThe route itself is not marked', 'Corridor Face')).toBe('Approached along the Pipe Track.\nThe route itself is not marked');
    expect(cleanBody('Refer to the description for\nLlandudno Ravine', 'Llandudno Buttress (Llandudno Ravine Right Hand )'))
      .toBe('Refer to the description for\nLlandudno Ravine');
    expect(cleanBody('Corridor Ravine\nOudekraal Ravine\nTranquillity Cracks', 'Corridor Face')).toBe('Corridor Ravine\nOudekraal Ravine\nTranquillity Cracks');
    expect(cleanBody('Newlands Forest', 'Newlands Forest')).toBe('Newlands Forest');
  });
});

describe('cleanSections', () => {
  it('drops a section left empty, keeping the order of the rest', () => {
    const out = cleanSections({ '': 'Saddle Face - Table Mountain Scrambling Guide', Location: 'Front of Table Mountain', Overview: 'Steep.\nMM Saddle Face' }, 'Saddle Face - Table Mountain Scrambling Guide');
    expect(Object.entries(out)).toEqual([['Location', 'Front of Table Mountain'], ['Overview', 'Steep.']]);
  });
});

describe('the scraped guide, cleaned', () => {
  const raw = (JSON.parse(readFileSync(new URL('../../data/routes.json', import.meta.url), 'utf-8')) as RawDataset).routes;
  const cleaned = raw.map((r) => ({ slug: r.slug, title: cleanTitle(r.title), sections: cleanSections(r.sections, r.title) }));
  it('has no slideshow caption line and no page suffix left', () => {
    for (const r of cleaned) {
      expect(r.title).not.toMatch(/ - .*Guide$/);
      for (const body of Object.values(r.sections)) {
        expect(body).not.toMatch(/(^|\n)\s*MM[\s-]/);
        expect(body).not.toMatch(/If the slide ?show does not/i);
      }
    }
  });
  it("keeps where India Venster's warning signs stand: a titled section is never emptied of its own words", () => {
    const iv = cleaned.find((r) => r.slug === 'india-venster-path-b')!;
    expect(iv.sections['Warning signs on this route']).toBe('On the Contour Path\nAt the staples and chains\nNear top of Platteklip');
  });
  it("keeps Constantia Corner's views: a line listing places is prose, not a caption", () => {
    const cc = cleaned.find((r) => r.slug === 'constantia-corner')!;
    expect(cc.sections.Overview).toContain('Fabulous views over Karbonkelberg, Hout Bay, Judas Peak, Grootkop and Orange Kloof');
  });
  it('keeps the write-up itself: every line that ends a sentence is still there', () => {
    for (const [i, r] of cleaned.entries()) {
      const text = Object.values(r.sections).join('\n');
      for (const body of Object.values(raw[i].sections)) {
        for (const line of body.split('\n')) {
          if (/[.!?]\s*$/.test(line) && !/^\s*(MM[\s-]|If the slide ?show)/i.test(line)) expect(text, r.slug).toContain(line.trim());
        }
      }
    }
  });
});

describe('transform, with the cleanup', () => {
  it("shows the guide's page cleaned, under the same id", () => {
    const raw = (JSON.parse(readFileSync(new URL('../../data/routes.json', import.meta.url), 'utf-8')) as RawDataset).routes;
    const page = raw.find((r) => r.slug === 'cairn-ravine')!;
    const { index, content } = transform({ routes: [page] });
    expect(index[0].id).toBe('table-mountain--atlantic-west--cairn-ravine');
    expect(content[0].sections['Route Description']).not.toContain('MM Cairn Ravine');
    const corridor = transform({ routes: [raw.find((r) => r.slug === 'corridor-face')!] });
    expect(corridor.index[0].title).toBe('Corridor Face');
    expect(Object.keys(corridor.content[0].sections)).not.toContain('');
  }, 30_000);
});
