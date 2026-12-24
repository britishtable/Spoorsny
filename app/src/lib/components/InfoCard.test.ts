import { render, screen, fireEvent } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InfoCard from './InfoCard.svelte';
import { infoCard, showCard, closeCard } from '$lib/map/info-card';

beforeEach(() => closeCard());

describe('InfoCard', () => {
  it('shows nothing until something is tapped', () => {
    render(InfoCard);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows a title, a sub-line, a summary, chips, sources and a link', async () => {
    render(InfoCard);
    showCard({
      title: 'Perry Refuge', sub: 'Hut', summary: 'A small shelter.',
      chips: [{ label: 'Water', value: 'perennial' }],
      sources: [{ title: 'Perry Refuge - MCSA', host: 'mcsacapetown.co.za', url: 'https://www.mcsacapetown.co.za/perry-refuge/' }],
      link: { href: '/route/x', label: 'Open route' }
    });
    await Promise.resolve();
    const card = await screen.findByRole('dialog', { name: 'Perry Refuge' });
    expect(card.textContent).toContain('A small shelter.');
    expect(card.textContent).toContain('Water perennial');
    expect(screen.getByRole('link', { name: 'mcsacapetown.co.za' }).getAttribute('href')).toBe('https://www.mcsacapetown.co.za/perry-refuge/');
    expect(screen.getByRole('link', { name: 'Open route' })).toBeTruthy();
  });

  it('goes back to what the panel held, by name', async () => {
    render(InfoCard, { back: 'Explore · 129' });
    showCard({ title: 'X' });
    await fireEvent.click(await screen.findByRole('button', { name: 'Back to Explore · 129' }));
    expect(get(infoCard)).toBeNull();
  });

  it("takes the phone's Back while open, and leaves it alone once closed", async () => {
    render(InfoCard, { back: 'Explore · 7' });
    showCard({ title: 'X' });
    await screen.findByRole('dialog');
    expect(window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }))).toBe(false);
    expect(get(infoCard)).toBeNull();
    expect(window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }))).toBe(true);
  });

  it('on top of the open route it has no way back of its own (the preview under it closes both), and does not say the title twice', async () => {
    render(InfoCard, { back: 'Pipe Track', over: 'Pipe Track' });
    showCard({ title: 'Pipe Track', routeId: 'osm-1' });
    expect(await screen.findByRole('heading', { name: 'This stretch' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers its actions as buttons', async () => {
    const run = vi.fn();
    render(InfoCard);
    showCard({ title: 'Perry Refuge', actions: [{ label: 'Navigate here', run }] });
    await fireEvent.click(await screen.findByRole('button', { name: 'Navigate here' }));
    expect(run).toHaveBeenCalled();
  });

  it('draws Navigate here in the green primary, and leaves the others quiet', async () => {
    render(InfoCard);
    showCard({ title: 'Perry Refuge', actions: [{ label: 'Navigate here', tone: 'primary', run: () => {} }, { label: 'Delete', tone: 'danger', run: () => {} }] });
    expect((await screen.findByRole('button', { name: 'Navigate here' })).classList).toContain('ks-btn-primary');
    expect(screen.getByRole('button', { name: 'Delete' }).classList).not.toContain('ks-btn-primary');
  });

  it('edits a note and saves it', async () => {
    const save = vi.fn();
    render(InfoCard);
    showCard({ title: 'Marked spot', edit: { value: '', placeholder: 'Add a note', save } });
    const box = await screen.findByRole('textbox', { name: 'Note' });
    await fireEvent.input(box, { target: { value: 'cairns start' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(save).toHaveBeenCalledWith('cairns start');
  });

  it('draws a height profile when it has one', async () => {
    render(InfoCard);
    showCard({ title: 'Day 2', profile: { points: [{ distanceM: 0, elevationM: 1300 }, { distanceM: 6000, elevationM: 1600 }] } });
    const fig = await screen.findByRole('img', { name: /Height profile: 1,300 to 1,600 m/ });
    expect(fig.querySelector('path')).toBeTruthy();
  });

  it('draws each section body: paragraphs, a list, a table', async () => {
    render(InfoCard);
    showCard({ title: 'Kirstenbosch', sections: [
      { heading: 'Safety', body: { type: 'text', paragraphs: ['Walk in groups.', 'Take water.'] } },
      { heading: 'Rules', body: { type: 'list', items: ['No bikes', 'No fires'] } },
      { heading: 'Prices', body: { type: 'table', head: ['Who', 'Price'], rows: [['Adults', 'R110']] } }
    ] });
    const card = await screen.findByRole('dialog');
    expect([...card.querySelectorAll('details p')].map((p) => p.textContent)).toEqual(['Walk in groups.', 'Take water.']);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['No bikes', 'No fires']);
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Who', 'Price']);
    expect(screen.getAllByRole('cell').map((c) => c.textContent)).toEqual(['Adults', 'R110']);
  });

  it("offers I've been here only on a card with a landmark id", async () => {
    render(InfoCard);
    showCard({ title: "King's Blockhouse", summary: 'A stone blockhouse.', landmarkId: 'cape-town/kings-blockhouse' });
    expect(await screen.findByRole('button', { name: "I've been here" })).toBeTruthy();
    // A gate, a trailhead, a stretch of route: no id, and nothing to tick.
    showCard({ title: 'Constantia Nek parking', sub: 'Trailhead' });
    await screen.findByRole('dialog', { name: 'Constantia Nek parking' });
    expect(screen.queryByRole('button', { name: "I've been here" })).toBeNull();
    expect(screen.queryByText('Been here')).toBeNull();
  });
});
