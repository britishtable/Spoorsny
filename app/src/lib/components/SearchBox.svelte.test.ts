import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SearchBox from './SearchBox.svelte';
import type { SearchSources } from '$lib/data/search';

const regions = [{ id: 'cape-town', label: 'Cape Town' }, { id: 'hex-river', label: 'Hex River' }];
const routes = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, title: `Gully ${i}`, regionId: 'cape-town', detail: 'Atlantic (West) · grade 3' }));
const sources: Omit<SearchSources, 'places'> = { routes, areas: [{ id: 'a1', name: 'Gully Side', regionId: 'cape-town', detail: '8 routes' }], regions };
const places = [{ name: 'Thomas Hut', kind: 'hut', kindLabel: 'Hut', lon: 19.4, lat: -33.5, regionId: 'hex-river' }];

function mount(over: Record<string, unknown> = {}) {
  const onpick = vi.fn();
  const onopenchange = vi.fn();
  render(SearchBox, { sources, openRegionId: 'cape-town', onpick, onopenchange, loadPlaces: async () => places, ...over });
  return { onpick, onopenchange };
}
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Search' }));
const type = (text: string) => fireEvent.input(screen.getByRole('combobox'), { target: { value: text } });

describe('SearchBox', () => {
  it('is one button until asked', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('opens to a focused field and says it is open', async () => {
    const { onopenchange } = mount();
    await open();
    const field = screen.getByRole('combobox');
    expect(field.getAttribute('placeholder')).toBe('Search routes, places, areas');
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(onopenchange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('says when nothing is found anywhere, with one action that clears the search', async () => {
    mount();
    await open();
    await type('  zzzz ');
    const status = screen.getByRole('status');
    expect(status.querySelector('p')!.textContent?.replace(/\s+/g, ' ').trim()).toBe('Nothing called "zzzz" in any region.');
    const actions = [...document.querySelectorAll('.ks-btn-primary')];
    expect(actions.map((b) => b.textContent?.trim())).toEqual(['Clear search']);
    await fireEvent.click(actions[0]);
    const field = screen.getByRole('combobox') as HTMLInputElement;
    expect(field.value).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('groups what it finds, six to a group, with the rest one press away', async () => {
    mount();
    await open();
    await type('gully');
    expect(screen.getByText('Areas')).toBeTruthy();
    expect(screen.getByText('Routes')).toBeTruthy();
    // The seventh row of the group is the way to the rest: a row like the others, so the
    // arrow keys reach it and the list holds nothing but rows.
    expect(screen.getAllByRole('option')).toHaveLength(1 + 6 + 1);
    await fireEvent.click(screen.getByRole('option', { name: '+ 2 more routes' }));
    expect(screen.getAllByRole('option')).toHaveLength(1 + 8);
    expect(screen.queryByRole('option', { name: /more routes/ })).toBeNull();
    expect(screen.getByRole('combobox')).toBeTruthy();
  });

  it('the rest of a group opens from the keyboard, and the highlight does not jump to another row', async () => {
    const { onpick } = mount();
    await open();
    await type('gully');
    const field = screen.getByRole('combobox');
    for (let i = 0; i < 8; i++) await fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: '+ 2 more routes' }).getAttribute('aria-selected')).toBe('true');
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(onpick).not.toHaveBeenCalled();
    expect(screen.getAllByRole('option')).toHaveLength(1 + 8);
    // The row that took the place of "+ 2 more" is the one highlighted: the next Enter picks it.
    expect(screen.getByRole('option', { name: /Gully 6/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('gives the keyboard back to the Search button when it closes without a pick', async () => {
    mount();
    await open();
    await fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search' })));
  });

  it('closes when the map (anything outside it) is pressed, and stays open for a press inside', async () => {
    mount();
    await open();
    await type('gully');
    await fireEvent.pointerDown(screen.getByRole('option', { name: /Gully 2/ }));
    expect(screen.queryByRole('combobox')).toBeTruthy();
    await fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it("closes on the phone's Back button, and tells the app the press was used", async () => {
    mount();
    const idle = new Event('kaapspoor:back', { cancelable: true });
    window.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);
    await open();
    const back = new Event('kaapspoor:back', { cancelable: true });
    window.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(true);
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull());
  });

  it('lists two places of one name on one spot, whatever they are', async () => {
    const twice = [
      { name: 'Gully Nek', kind: 'pass', kindLabel: 'Pass', lon: 18.4, lat: -34, regionId: 'cape-town' },
      { name: 'Gully Nek', kind: 'pass', kindLabel: 'Pass', lon: 18.4, lat: -34, regionId: 'cape-town' }
    ];
    render(SearchBox, { props: { sources, openRegionId: 'cape-town', onpick: vi.fn(), loadPlaces: async () => twice } });
    await open();
    await type('gully nek');
    await waitFor(() => expect(screen.getAllByRole('option', { name: /Gully Nek/ })).toHaveLength(2));
  });

  it('tells a screen reader the truth about the list', async () => {
    mount();
    await open();
    const field = screen.getByRole('combobox');
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(field.hasAttribute('aria-controls')).toBe(false);
    await type('zzzz');
    expect(screen.getByRole('status').textContent).toContain('Nothing called "zzzz" in any region.');
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(field.hasAttribute('aria-controls')).toBe(false);
    await type('gully');
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-controls')!)).toBe(screen.getByRole('listbox'));
    for (const child of Array.from(screen.getByRole('listbox').children)) {
      expect(['option', 'presentation']).toContain(child.getAttribute('role'));
    }
  });

  it('finds places once they have loaded, and says which region', async () => {
    mount();
    await open();
    await type('thomas');
    await waitFor(() => expect(screen.getByRole('option', { name: /Thomas Hut/ })).toBeTruthy());
    expect(screen.getByRole('option', { name: /Thomas Hut/ }).textContent).toContain('hut · Hex River');
  });

  it('still searches the rest when the places cannot be loaded', async () => {
    mount({ loadPlaces: async () => { throw new Error('offline'); } });
    await open();
    await type('gully 3');
    expect(screen.getByRole('option', { name: /Gully 3/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('picks with the arrow keys and Enter, and closes', async () => {
    const { onpick, onopenchange } = mount();
    await open();
    await type('gully');
    const field = screen.getByRole('combobox');
    await fireEvent.keyDown(field, { key: 'ArrowDown' });
    await fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1].getAttribute('aria-selected')).toBe('true');
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(onpick).toHaveBeenCalledWith(expect.objectContaining({ kind: 'route', id: 'r0' }));
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(onopenchange).toHaveBeenLastCalledWith(false);
  });

  it('picks with a click', async () => {
    const { onpick } = mount();
    await open();
    await type('gully side');
    await fireEvent.click(screen.getByRole('option', { name: /Gully Side/ }));
    expect(onpick).toHaveBeenCalledWith(expect.objectContaining({ kind: 'area', id: 'a1' }));
  });

  it('Escape closes, and what was typed is gone the next time', async () => {
    mount();
    await open();
    await type('gully');
    await fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('combobox')).toBeNull();
    await open();
    expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('');
  });

  it('the close button closes', async () => {
    mount();
    await open();
    await fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('/ opens it from anywhere on the page', async () => {
    mount();
    await fireEvent.keyDown(document.body, { key: '/' });
    expect(screen.getByRole('combobox')).toBeTruthy();
  });

  it('/ typed into another field is just a character', async () => {
    mount();
    const other = document.body.appendChild(document.createElement('input'));
    other.focus();
    await fireEvent.keyDown(other, { key: '/' });
    expect(screen.queryByRole('combobox')).toBeNull();
    for (const tag of ['textarea', 'select']) {
      const el = document.body.appendChild(document.createElement(tag));
      el.focus();
      await fireEvent.keyDown(el, { key: '/' });
      expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull();
      el.remove();
    }
    other.remove();
  });
});
