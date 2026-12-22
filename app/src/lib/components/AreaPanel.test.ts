import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import AreaPanel from './AreaPanel.svelte';
import FilterControl from './FilterControl.svelte';
import type { FilterOptions } from '../data/filter';
import { AREAS, ENTRIES, def } from './area-fixtures.test-helpers';

const atlantic = AREAS.find((a) => a.id === 'table-mountain--atlantic-west')!;
const silvermine = AREAS.find((a) => a.id === 'peninsula--silvermine')!;

describe('AreaPanel', () => {
  it('names the way back through Table Mountain inside a side', async () => {
    const onback = vi.fn();
    render(AreaPanel, { area: atlantic, entries: ENTRIES, allEntries: ENTRIES, doneIds: new Set<string>(), onback });
    const back = screen.getByRole('button', { name: '← All areas · Table Mountain' });
    await fireEvent.click(back);
    expect(onback).toHaveBeenCalledOnce();
  });

  it('says only "All areas" for a top-level area', () => {
    render(AreaPanel, { area: silvermine, entries: ENTRIES, allEntries: ENTRIES, doneIds: new Set<string>(), onback: () => {} });
    expect(screen.getByRole('button', { name: '← All areas' })).toBeTruthy();
  });

  it('shows the name, the summary with lines, the overview and every route as a row', () => {
    render(AreaPanel, { area: atlantic, entries: ENTRIES, allEntries: ENTRIES, doneIds: new Set<string>(), onback: () => {} });
    expect(screen.getByRole('heading', { name: 'Atlantic (West)' })).toBeTruthy();
    expect(screen.getByTestId('area-summary').textContent).toBe('2 routes · 1 with a line · grades 2–4');
    expect(screen.getByText('Twelve Apostles overview.')).toBeTruthy();
    const titles = screen.getAllByTestId('route-link').map((a) => a.querySelector('.title')?.textContent);
    expect(titles).toEqual(['Kasteelspoort', 'Llandudno Ravine']);
  });

  it('lists the popular routes that pass the filters before all routes', () => {
    render(AreaPanel, { area: silvermine, entries: ENTRIES.slice(0, 6), allEntries: ENTRIES, doneIds: new Set<string>(), onback: () => {} });
    const popular = screen.getByRole('region', { name: 'Popular' });
    const titles = [...popular.querySelectorAll('.title')].map((t) => t.textContent);
    // Kalk Bay Kam is filtered out, so it is not offered as popular either.
    expect(titles).toEqual(['Circuit of the Ridges', 'Steenberg Buttress']);
  });

  it('says it is the filter when the filter leaves nothing, with Clear filter as the one action', async () => {
    const value: FilterOptions = { status: 'done', located: 'mapped' };
    render(FilterControl, { value });
    render(AreaPanel, { area: atlantic, entries: [], allEntries: ENTRIES, doneIds: new Set<string>(), onback: () => {} });
    expect(screen.getByText('Your filter hides every route.').tagName).toBe('P');
    const actions = [...document.querySelectorAll('.panel .ks-btn-primary')];
    expect(actions.map((b) => b.textContent?.trim())).toEqual(['Clear filter']);
    await fireEvent.click(actions[0]);
    expect(value).toEqual({ status: 'all', located: 'all' });
    // The summary still describes the area, not the filtered list.
    expect(screen.getByTestId('area-summary').textContent).toBe('2 routes · 1 with a line · grades 2–4');
  });

  it('does not blame the filters when the area has no routes at all', () => {
    render(AreaPanel, { area: atlantic, entries: [], allEntries: [], doneIds: new Set<string>(), onback: () => {} });
    expect(screen.queryByText('Your filter hides every route.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull();
    expect(screen.getByText('No routes in this area yet')).toBeTruthy();
  });

  it('copes with an area that has no popular picks', () => {
    render(AreaPanel, { area: def('peninsula--simonstown', "Simon's Town", null), entries: ENTRIES, allEntries: ENTRIES, doneIds: new Set<string>(), onback: () => {} });
    expect(screen.queryByRole('region', { name: 'Popular' })).toBeNull();
  });
});
