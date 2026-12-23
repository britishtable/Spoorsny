import { render, screen, fireEvent } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import EmergencySheet from './EmergencySheet.svelte';
import { emergencyOpen } from '$lib/map/emergency';

const shelters = [{ name: 'Perry Refuge', lon: 19.38486, lat: -33.49599 }, { name: 'Hoare Hut', lon: 19.32052, lat: -33.48213 }];
const exits = [{ name: 'Zuurberg (Waaihoek) parking', lon: 19.28247, lat: -33.50124, note: 'UCT MSC parking' }];
const fix = { lon: 19.39, lat: -33.49, accuracy: 9, at: Date.now() - 60_000 };

beforeEach(() => emergencyOpen.set(true));

describe('EmergencySheet', () => {
  it('shows where you are in two forms, with accuracy and age', () => {
    render(EmergencySheet, { fix, shelters, exits });
    const d = screen.getByRole('dialog', { name: 'Emergency' });
    expect(d.textContent).toContain('-33.49000, 19.39000');
    expect(d.textContent).toContain('33°29\'24.0"S 19°23\'24.0"E');
    expect(d.textContent).toContain('±9 m');
    expect(d.textContent).toContain('1 min ago');
  });

  it('names the nearest shelter and way out, with distance and bearing', () => {
    render(EmergencySheet, { fix, shelters, exits });
    const d = screen.getByRole('dialog', { name: 'Emergency' });
    expect(d.textContent).toContain('Perry Refuge');
    expect(d.textContent).toContain('Zuurberg (Waaihoek) parking');
  });

  it('calls rescue and sends the position by SMS', () => {
    render(EmergencySheet, { fix, shelters, exits });
    expect(screen.getByRole('link', { name: /021 937 0300/ }).getAttribute('href')).toBe('tel:0219370300');
    expect(screen.getByRole('link', { name: /112/ }).getAttribute('href')).toBe('tel:112');
    expect(screen.getByRole('link', { name: 'Send my location by SMS' }).getAttribute('href')).toMatch(/^sms:\?body=/);
  });

  it('says it is finding you with no fix yet, and still offers the numbers', () => {
    render(EmergencySheet, { fix: null, shelters, exits });
    expect(screen.getByRole('dialog').textContent).toContain('Finding your position');
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
  });

  it('closes', async () => {
    render(EmergencySheet, { fix, shelters, exits });
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(get(emergencyOpen)).toBe(false);
  });

  it('says when the position is a last recorded one, not live', () => {
    render(EmergencySheet, { fix, recorded: true, shelters, exits });
    expect(screen.getByRole('dialog').textContent).toContain('Last recorded position');
  });

  it('gives bearings as true bearings', () => {
    render(EmergencySheet, { fix, shelters, exits });
    expect(screen.getByRole('dialog').textContent).toMatch(/\d+° true/);
  });

  it('reads the rescue lines and declination for the region the hiker is in', () => {
    render(EmergencySheet, { fix: { lon: 19.1, lat: -32.4, accuracy: 9, at: Date.now() }, shelters: [], exits: [] });
    const d = screen.getByRole('dialog');
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
    expect(d.textContent).toContain('Wilderness rescue in the Western Cape is free.');
  });

  it('a region outside the Western Cape never shows the Western Cape number or note', () => {
    render(EmergencySheet, { fix, regionId: 'somewhere-new', shelters, exits });
    const d = screen.getByRole('dialog');
    expect(screen.queryByRole('link', { name: /021 937 0300/ })).toBeNull();
    expect(screen.getByRole('link', { name: /112/ })).toBeTruthy();
    expect(d.textContent).not.toContain('Western Cape');
  });

  it('is a modal dialog that Escape closes', async () => {
    render(EmergencySheet, { fix, shelters, exits });
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true');
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(get(emergencyOpen)).toBe(false);
  });

  it('a position outside every region gets the national numbers only, whatever region the map was on', () => {
    // Johannesburg: no region of the app's, while the map last showed Cape Town.
    render(EmergencySheet, { fix: { lon: 28.05, lat: -26.2, accuracy: 9, at: Date.now() }, shelters: [], exits: [] });
    const d = screen.getByRole('dialog');
    expect(screen.queryByRole('link', { name: /021 937 0300/ })).toBeNull();
    expect(screen.getByRole('link', { name: /112/ })).toBeTruthy();
    expect(d.textContent).not.toContain('Western Cape');
    expect(d.textContent).not.toContain('25° west');
  });

  it('gives the Overberg the Western Cape line and its note', () => {
    render(EmergencySheet, { fix, regionId: 'overberg', shelters, exits });
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('Wilderness rescue in the Western Cape is free.');
  });

  it('in the Drakensberg shows both countries, each under its name, South Africa first', () => {
    render(EmergencySheet, { fix: null, regionId: 'drakensberg-north', shelters: [], exits: [] });
    const names = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(names).toEqual(['South Africa', 'Lesotho']);
    expect(screen.getByRole('link', { name: /072 139 4091/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /\+266 2232 2099/ }).getAttribute('href')).toBe('tel:+26622322099');
  });

  it('a region with one country does not name it', () => {
    render(EmergencySheet, { fix: null, regionId: 'amathole', shelters: [], exits: [] });
    expect(screen.queryAllByRole('heading', { level: 4 })).toEqual([]);
  });

  it('with no position yet, the map\'s region decides', () => {
    render(EmergencySheet, { fix: null, shelters, exits });
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
  });
});
