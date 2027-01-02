import { render, screen } from '@testing-library/svelte';
import { expect, it } from 'vitest';
import MapUnavailable from './MapUnavailable.svelte';

it('says why the map is empty and where to fix it', () => {
  render(MapUnavailable, { regionName: 'Cederberg' });
  expect(screen.getByRole('status').textContent).toContain('The detailed map of Cederberg needs signal, or a download in Settings.');
  expect(screen.getByRole('link', { name: 'Downloaded maps' }).getAttribute('href')).toBe('/settings');
});

it('a paused map is not said to need a download, and gives the one line of why', () => {
  const why = 'It is paused because Premium ended.';
  const { rerender } = render(MapUnavailable, { regionName: 'Cederberg', paused: true, why });
  const says = () => screen.getByRole('status').textContent!.replace(/\s+/g, ' ').trim();
  expect(says()).toBe(`The detailed map of Cederberg needs signal. ${why} Routes and write-ups still work.`);
  return rerender({ why: null }).then(() => expect(says()).not.toContain('Premium'));
});
