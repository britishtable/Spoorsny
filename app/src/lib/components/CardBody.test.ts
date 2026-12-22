import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import CardBody from './CardBody.svelte';
import source from './CardBody.svelte?raw';
import type { Card } from '$lib/map/info-card';

const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const card: Card = {
  title: 'Kirstenbosch',
  summary: 'A botanical garden on the mountain. Walk up from it.',
  chips: [
    { label: 'Fee', value: 'R110 adults' },
    { label: 'Dogs', value: 'No dogs', tone: 'warn' },
    { label: 'Gates', value: '3 gates' }
  ],
  sections: [
    { heading: 'Rules', body: { type: 'list', items: ['No bikes', 'No fires'] } },
    { heading: 'Safety', firstLine: 'Path closed (2 Dec 2026).', body: { type: 'text', paragraphs: ['Walk in groups.', 'Take water.'] } },
    { heading: 'Prices', body: { type: 'table', head: ['Who', 'Price'], rows: [['Adults', 'R110'], ['Children', 'R40']] } }
  ],
  sources: [{ title: 'SANBI', host: 'sanbi.org', url: 'https://www.sanbi.org/' }],
  checked: '2026-12-21'
};

describe('CardBody', () => {
  it('draws the summary, then the facts as chips', () => {
    const { container } = render(CardBody, { card });
    expect(words(container.querySelector('.summary'))).toBe(card.summary);
    const chips = [...container.querySelectorAll('ul.chips > li')];
    expect(chips.map(words)).toEqual(['Fee R110 adults', 'Dogs No dogs', 'Gates 3 gates']);
    expect(chips.map((c) => c.getAttribute('data-tone'))).toEqual([null, 'warn', null]);
  });

  it('draws the further blocks of a section in order, inside its fold', () => {
    const { container } = render(CardBody, {
      card: {
        title: 'P',
        sections: [{ heading: 'Getting in', body: { type: 'list', items: ['Gate 1'] }, more: [{ type: 'table', rows: [['Adults', 'R110']] }, { type: 'text', paragraphs: ['By car.'] }] }]
      } as Card
    });
    const blocks = [...container.querySelectorAll('details > :not(summary)')];
    expect(blocks.map((b) => b.tagName)).toEqual(['UL', 'TABLE', 'P']);
  });

  it('folds each section under its heading, shut, a warning said in the shut heading', () => {
    const { container } = render(CardBody, { card });
    const all = [...container.querySelectorAll('details')];
    expect(all.map((d) => d.open)).toEqual([false, false, false]);
    expect(all.map((d) => words(d.querySelector('summary h3')))).toEqual(['Rules', 'Safety', 'Prices']);
    expect(words(all[1].querySelector('summary'))).toBe('Safety Path closed (2 Dec 2026).');
    expect([...all[0].querySelectorAll('li')].map(words)).toEqual(['No bikes', 'No fires']);
    expect([...all[1].querySelectorAll('p')].map(words)).toEqual(['Walk in groups.', 'Take water.']);
    const rows = [...all[2].querySelectorAll('table tbody tr')];
    expect(rows.map((r) => [...r.querySelectorAll('td')].map(words))).toEqual([['Adults', 'R110'], ['Children', 'R40']]);
    expect([...all[2].querySelectorAll('th')].map(words)).toEqual(['Who', 'Price']);
  });

  it('ends with the sources and the date they were read', () => {
    const { container } = render(CardBody, { card });
    expect(screen.getByRole('link', { name: 'sanbi.org' }).getAttribute('href')).toBe('https://www.sanbi.org/');
    expect(words(container.lastElementChild)).toBe('Checked 21 Dec 2026');
  });

  it('short is the summary and chips only', () => {
    const { container } = render(CardBody, { card, short: true });
    expect(words(container.querySelector('.summary'))).toBe(card.summary);
    expect(container.querySelectorAll('ul.chips > li')).toHaveLength(3);
    expect(container.querySelector('details')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.textContent).not.toContain('Checked');
  });

  it('draws no empty chip row', () => {
    const { container } = render(CardBody, { card: { title: 'X', summary: 'A shelter.', chips: [] } });
    expect(container.querySelector('ul')).toBeNull();
  });

  // Large text: the chips wrap onto more rows, and no value is cut short.
  it('wraps its chips and never truncates them', () => {
    // jsdom is given no component styles, so the style source is what there is to read.
    expect(source).toMatch(/\.chips \{[^}]*flex-wrap: wrap;/);
    expect(source).not.toMatch(/text-overflow|white-space: nowrap/);
  });

  it('keys its sections by place, so two with one heading both draw', () => {
    const { container } = render(CardBody, {
      card: { title: 'P', sections: [{ heading: 'Notes', body: { type: 'text', paragraphs: ['One.'] } }, { heading: 'Notes', body: { type: 'text', paragraphs: ['Two.'] } }] } as Card
    });
    expect([...container.querySelectorAll('details p')].map(words)).toEqual(['One.', 'Two.']);
  });

  it('says why a chip is marked, where it says', () => {
    const { container } = render(CardBody, { card: { title: 'R', chips: [{ label: 'Grade', value: 'B~', title: 'Inferred from prose, not a labelled field' }] } });
    expect(container.querySelector('ul.chips > li')?.getAttribute('title')).toBe('Inferred from prose, not a labelled field');
  });

  it('says the stars are for quality when asked to', () => {
    const { container } = render(CardBody, { card: { title: 'R', chips: [{ label: 'Grade', value: 'B 2/5', stars: '***' }] }, quality: true });
    expect(words(container.querySelector('ul.chips > li'))).toContain('three stars for quality');
  });

  // A warn chip's ink on a clear ground, ringed in the same tone: 5.34:1 on the page, 4.89:1 on the
  // raised page in light; a tinted ground took the raised page under 4.5:1.
  it('draws a warn chip on a clear ground with a ring, not a tint', () => {
    const rule = /li\[data-tone='warn'\] \{([^}]*)\}/.exec(source)?.[1] ?? '';
    expect(rule).toMatch(/background: transparent/);
    expect(rule).toMatch(/border: 1px solid var\(--ks-caveat\)/);
    expect(rule).not.toMatch(/color-mix/);
  });

  it("cuts a shut section's warning at three lines", () => {
    expect(source).toMatch(/details:not\(\[open\]\) \.first \{[^}]*-webkit-line-clamp: 3;[^}]*line-clamp: 3;/);
  });

  describe('a long summary', () => {
    const size = (scroll: number, client: number) => {
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => scroll });
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => client });
    };
    afterEach(() => {
      delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    });

    it('is cut at three lines', () => {
      expect(source).toMatch(/\.summary\.clamped \{[^}]*-webkit-line-clamp: 3;[^}]*line-clamp: 3;/);
    });

    it('offers no Read all when it fits', () => {
      size(60, 60);
      const { container } = render(CardBody, { card });
      expect(container.querySelector('.summary')?.classList.contains('clamped')).toBe(true);
      expect(screen.queryByRole('button', { name: 'Read all' })).toBeNull();
    });

    it('offers Read all when cut, which lifts the cut', async () => {
      size(120, 60);
      const { container } = render(CardBody, { card });
      const read = await screen.findByRole('button', { name: 'Read all' });
      expect(read.getAttribute('aria-expanded')).toBe('false');
      await fireEvent.click(read);
      expect(read.getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelector('.summary')?.classList.contains('clamped')).toBe(false);
    });

    it('is cut again on another card', async () => {
      size(120, 60);
      const { container, rerender } = render(CardBody, { card });
      await fireEvent.click(await screen.findByRole('button', { name: 'Read all' }));
      await rerender({ card: { ...card, summary: 'Another place, with a summary as long.' } });
      expect(container.querySelector('.summary')?.classList.contains('clamped')).toBe(true);
      expect(screen.getByRole('button', { name: 'Read all' }).getAttribute('aria-expanded')).toBe('false');
    });
  });
});
