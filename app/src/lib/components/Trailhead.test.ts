import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Trailhead from './Trailhead.svelte';
import type { TrailheadEntry } from '$lib/data/trailheads';

const entry: TrailheadEntry = {
  id: 'neck', name: 'Constantia Nek', lon: 18.40548, lat: -34.01143, parking: 'Main car park', routes: [],
  sources: [{ title: 'MM', url: 'https://sites.google.com/x' }], checked: '2026-12-22'
};

describe('Trailhead', () => {
  it('draws the card and a primary Navigate here that drives there in the maps app', () => {
    const { container } = render(Trailhead, { entry, now: new Date(2026, 11, 22) });
    expect(container.querySelector('ul.chips')?.textContent).toContain('Main car park');
    const go = screen.getByRole('link', { name: 'Navigate here' });
    expect(go.getAttribute('href')).toBe('https://www.google.com/maps/dir/?api=1&destination=-34.01143,18.40548&travelmode=driving');
    expect(go.classList.contains('ks-btn-primary')).toBe(true);
  });
});
