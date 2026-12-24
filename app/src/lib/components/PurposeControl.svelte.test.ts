import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import PurposeControl from './PurposeControl.svelte';
import type { PurposeId } from '../data/purposes';

const mount = (over: Record<string, unknown> = {}) => {
  const onchoose = vi.fn();
  const onregion = vi.fn();
  render(PurposeControl, {
    props: { value: null, counts: { scrambles: 97 }, elsewhere: {}, regionName: 'Hex River', onchoose, onregion, ...over }
  });
  return { onchoose, onregion };
};
const toggle = () => screen.getByRole('button', { expanded: false });
const open = () => fireEvent.click(toggle());

describe('PurposeControl', () => {
  it('closed, says Everything and shows no list', () => {
    mount();
    expect(toggle().textContent?.trim()).toBe('Everything');
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });

  it('closed with a purpose chosen, says its label', () => {
    mount({ value: 'scrambles' satisfies PurposeId });
    expect(toggle().textContent?.trim()).toBe('Scrambles');
  });

  it('open, shows the heading, both blurbs and the count', async () => {
    mount();
    await open();
    expect(screen.getByText('What are you here for?')).toBeTruthy();
    expect(screen.getByText('The whole map')).toBeTruthy();
    expect(screen.getByText('Graded routes, by how hard you want')).toBeTruthy();
    expect(screen.getByText('97')).toBeTruthy();
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2);
  });

  it('marks the chosen row checked', async () => {
    mount({ value: 'scrambles' });
    await open();
    expect(screen.getByRole('menuitemradio', { name: /Scrambles/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: /Everything/ }).getAttribute('aria-checked')).toBe('false');
  });

  it('choosing a purpose calls onchoose once and closes', async () => {
    const { onchoose } = mount();
    await open();
    await fireEvent.click(screen.getByRole('menuitemradio', { name: /Scrambles/ }));
    expect(onchoose).toHaveBeenCalledTimes(1);
    expect(onchoose).toHaveBeenCalledWith('scrambles');
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });

  it('choosing Everything calls onchoose with null', async () => {
    const { onchoose } = mount({ value: 'scrambles' });
    await open();
    await fireEvent.click(screen.getByRole('menuitemradio', { name: /Everything/ }));
    expect(onchoose).toHaveBeenCalledWith(null);
  });

  it('a purpose with none here is disabled and offers the region that has some', async () => {
    const { onchoose, onregion } = mount({
      counts: { scrambles: 0 },
      elsewhere: { scrambles: { regionId: 'cape-town', regionName: 'Cape Town', count: 97 } }
    });
    await open();
    const none = screen.getByText('Scrambles - none in Hex River yet');
    expect(none.closest('[aria-disabled="true"]')).toBeTruthy();
    await fireEvent.click(none);
    expect(onchoose).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: '97 in Cape Town' }));
    expect(onregion).toHaveBeenCalledWith('cape-town', 'scrambles');
  });

  it('with none here and none elsewhere there is no region button', async () => {
    mount({ counts: { scrambles: 0 } });
    await open();
    expect(screen.getByText('Scrambles - none in Hex River yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^\d+ in / })).toBeNull();
  });

  it('Escape closes the list', async () => {
    mount();
    await open();
    await fireEvent.keyDown(screen.getByRole('menuitemradio', { name: /Scrambles/ }), { key: 'Escape' });
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });

  it('a choice hands focus back to the control', async () => {
    mount();
    await open();
    await fireEvent.click(screen.getByRole('menuitemradio', { name: /Scrambles/ }));
    expect(document.activeElement).toBe(toggle());
  });

  it('Escape hands focus back to the control', async () => {
    mount();
    await open();
    const item = screen.getByRole('menuitemradio', { name: /Scrambles/ });
    item.focus();
    await fireEvent.keyDown(item, { key: 'Escape' });
    expect(document.activeElement).toBe(toggle());
  });

  it('the region line hands focus back to the control too', async () => {
    mount({ counts: { scrambles: 0 }, elsewhere: { scrambles: { regionId: 'cape-town', regionName: 'Cape Town', count: 97 } } });
    await open();
    await fireEvent.click(screen.getByRole('button', { name: '97 in Cape Town' }));
    expect(document.activeElement).toBe(toggle());
  });

  it('clicking the open control closes it', async () => {
    mount();
    await open();
    await fireEvent.click(screen.getByRole('button', { expanded: true }));
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });

  it('lists Explore once its count is known, with its blurb and count', async () => {
    mount({ counts: { scrambles: 97, explore: 67 } });
    await open();
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
    expect(screen.getByText('Places with a story: huts, ruins, caves, wrecks, waterfalls')).toBeTruthy();
    expect(screen.getByText('67')).toBeTruthy();
  });

  it('closed with Explore chosen, says Explore', () => {
    mount({ value: 'explore', counts: { scrambles: 97, explore: 67 } });
    expect(toggle().textContent?.trim()).toBe('Explore');
  });
});

describe('PurposeControl with Day hikes', () => {
  it('lists it first under Everything, with its line and its count', async () => {
    mount({ counts: { 'day-hikes': 124, 'multi-day': 2, scrambles: 97, explore: 67 } });
    await open();
    const labels = screen.getAllByRole('menuitemradio').map((r) => r.querySelector('.label')?.textContent);
    expect(labels).toEqual(['Everything', 'Day hikes', 'Multi-day hikes', 'Scrambles', 'Explore']);
    expect(screen.getByText('Walks and paths for a day out, by how far you want')).toBeTruthy();
    expect(screen.getByText('124')).toBeTruthy();
  });

  it('closed with it chosen, says its name', () => {
    mount({ value: 'day-hikes' satisfies PurposeId, counts: { 'day-hikes': 124 } });
    expect(toggle().textContent?.trim()).toBe('Day hikes');
  });
});

describe('PurposeControl from the keyboard', () => {
  const items = () => [...screen.getByRole('menu').querySelectorAll<HTMLElement>('button')];
  const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });

  it('opening puts focus on the row already chosen', async () => {
    mount({ value: 'scrambles', counts: { scrambles: 97, explore: 67 } });
    await open();
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Scrambles/ }));
  });

  it('Down and Up move between the rows, and wrap at the ends', async () => {
    mount({ counts: { scrambles: 97, explore: 67 } });
    await open();
    const [every, scr, exp] = items();
    expect(document.activeElement).toBe(every);
    await key('ArrowDown');
    expect(document.activeElement).toBe(scr);
    await key('ArrowDown');
    expect(document.activeElement).toBe(exp);
    await key('ArrowDown');
    expect(document.activeElement).toBe(every);
    await key('ArrowUp');
    expect(document.activeElement).toBe(exp);
  });

  it('Home and End go to the first and the last row', async () => {
    mount({ counts: { scrambles: 97, explore: 67 } });
    await open();
    const all = items();
    await key('End');
    expect(document.activeElement).toBe(all[all.length - 1]);
    await key('Home');
    expect(document.activeElement).toBe(all[0]);
  });

  it('passes over a row that cannot be chosen, and stops on the line to the region that has some', async () => {
    mount({
      counts: { scrambles: 0, explore: 33 },
      elsewhere: { scrambles: { regionId: 'cape-town', regionName: 'Cape Town', count: 97 } }
    });
    await open();
    await key('ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '97 in Cape Town' }));
    await key('ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Explore/ }));
  });

  it('Down on the closed control opens it on the first row', async () => {
    mount({ counts: { scrambles: 97, explore: 67 } });
    toggle().focus();
    await key('ArrowDown');
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Everything/ }));
  });

  it('Up on the closed control opens it on the last row', async () => {
    mount({ counts: { scrambles: 97, explore: 67 } });
    toggle().focus();
    await key('ArrowUp');
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Explore/ }));
  });

  it('Enter and Space on a row choose it, as a click does', async () => {
    const { onchoose } = mount({ counts: { scrambles: 97, explore: 67 } });
    await open();
    await key('End');
    await key('Enter');
    expect(onchoose).toHaveBeenCalledWith('explore');
    await open();
    await key('Home');
    await key(' ');
    expect(onchoose).toHaveBeenLastCalledWith(null);
  });
});
