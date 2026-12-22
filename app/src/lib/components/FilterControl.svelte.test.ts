import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import FilterControl, { clearFilter } from './FilterControl.svelte';
import type { FilterOptions } from '$lib/data/filter';

const mount = (value: FilterOptions) => {
  const props = $state({ value });
  render(FilterControl, { props });
  return props;
};

describe('FilterControl', () => {
  it('is one word until asked: no dropdowns on the panel', () => {
    mount({ status: 'all', located: 'all' });
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull();
  });

  it('opens to the two choices, and closes again', async () => {
    mount({ status: 'all', located: 'all' });
    await fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    // Each choice says what it is in words on screen, not only to a screen reader.
    expect(screen.getByText('Status').tagName).toBe('LABEL');
    expect(screen.getByText('Location').tagName).toBe('LABEL');
    expect(screen.getByLabelText('Status')).toBeTruthy();
    expect(screen.getByLabelText('Location')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it.each([
    [{ status: 'done', located: 'all' }, 'Filter: Done'],
    [{ status: 'todo', located: 'all' }, 'Filter: To do'],
    [{ status: 'all', located: 'mapped' }, 'Filter: Mapped'],
    [{ status: 'all', located: 'unmapped' }, 'Filter: Unmapped'],
    [{ status: 'done', located: 'mapped' }, 'Filter: Done, Mapped']
  ] as const)('closed, says what is filtered: %j', (value, label) => {
    mount({ ...value });
    expect(screen.getByRole('button', { name: label })).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('clears both choices in one press', async () => {
    const props = mount({ status: 'done', located: 'mapped' });
    await fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(props.value).toEqual({ status: 'all', located: 'all' });
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
  });

  it('a choice made in the dropdown reaches the page', async () => {
    const props = mount({ status: 'all', located: 'all' });
    await fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    await fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'done' } });
    expect(props.value.status).toBe('done');
  });
});

describe('clearFilter', () => {
  it('clears the filter from outside it: the list it emptied offers this', async () => {
    const props = mount({ status: 'todo', located: 'unmapped' });
    clearFilter();
    expect(props.value).toEqual({ status: 'all', located: 'all' });
    expect(await screen.findByRole('button', { name: 'Filter' })).toBeTruthy();
  });
});
