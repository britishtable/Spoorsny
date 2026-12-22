import { describe, expect, it } from 'vitest';
import { aheadCard } from './ahead-card';
import type { Landmark } from '../map/landmarks';

const item = { id: 'v', name: 'Breakfast Rock', kind: 'viewpoint', own: false, lon: 18.4, lat: -34, alongM: 100, offM: 5, side: 'left' as const };

describe('aheadCard', () => {
  it("is the landmark's own card where there is a write-up", () => {
    const written = { name: 'Breakfast Rock', kind: 'viewpoint', lon: 18.4, lat: -34, text: 'A flat rock with a view. Hikers eat here. More words.' } as unknown as Landmark;
    const card = aheadCard(item, [written]);
    expect(card.title).toBe('Breakfast Rock');
    expect(card.sub).toBe('Viewpoint');
    expect(card.summary).toMatch(/^A flat rock with a view/);
    expect(card.at).toEqual([18.4, -34]);
  });

  it('is its name and kind with none; a junction says what it is', () => {
    const card = aheadCard({ ...item, name: 'Contour Path', kind: 'junction' }, []);
    expect(card.title).toBe('Contour Path');
    expect(card.sub).toBe('Path junction');
  });
});
