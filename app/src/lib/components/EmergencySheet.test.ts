import { render, screen, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import EmergencySheet from './EmergencySheet.svelte';
import { emergencyOpen } from '$lib/map/emergency';

const shelters = [{ name: 'Perry Refuge', lon: 19.38486, lat: -33.49599 }, { name: 'Hoare Hut', lon: 19.32052, lat: -33.48213 }];
const exits = [{ name: 'Zuurberg (Waaihoek) parking', lon: 19.28247, lat: -33.50124, note: 'UCT MSC parking' }];
/** Not measured on the network: the sheet gives the straight line and says it is one. */
const places = { shelters, exits, walks: null, partial: false };
const fix = { lon: 19.39, lat: -33.49, accuracy: 9, at: Date.now() - 60_000 };

beforeEach(() => emergencyOpen.set(true));

describe('EmergencySheet', () => {
  it('shows where you are in two forms, with accuracy and age', () => {
    render(EmergencySheet, { fix, places });
    const d = screen.getByRole('dialog', { name: 'Emergency' });
    expect(d.textContent).toContain('-33.49000, 19.39000');
    expect(d.textContent).toContain('33°29\'24.0"S 19°23\'24.0"E');
    expect(d.textContent).toContain('±9 m');
    expect(d.textContent).toContain('1 min ago');
  });

  it('names the nearest shelter and way out, with distance and bearing', () => {
    render(EmergencySheet, { fix, places });
    const d = screen.getByRole('dialog', { name: 'Emergency' });
    expect(d.textContent).toContain('Perry Refuge');
    expect(d.textContent).toContain('Zuurberg (Waaihoek) parking');
  });

  it('names each for what it is, with its note, and warns that a bearing is a straight line', () => {
    render(EmergencySheet, { fix, places: { ...places, shelters: [{ ...shelters[0], note: 'An emergency shelter, with water' }] } });
    const text = screen.getByRole('dialog').textContent;
    expect(text).toMatch(/Shelter: Perry Refuge · 8[12]\d m in a straight line · \d+° true S\w* ?An emergency shelter, with water/);
    expect(text).toMatch(/Way out: Zuurberg \(Waaihoek\) parking · 10\.\d km in a straight line/);
    expect(text).toContain('Bearings are true. On a compass, add about');
    expect(text).toContain('A bearing points straight at the place: check the map for cliffs and rivers in the way.');
  });

  it('while the walk is measured, says so', () => {
    render(EmergencySheet, { fix, places: { ...places, walks: undefined } });
    expect(screen.getByRole('dialog').textContent).toContain('in a straight line; measuring the walk…');
  });

  it('the text message names the shelter the sheet names, as far as the sheet says', () => {
    render(EmergencySheet, { fix, places });
    const sms = () => decodeURIComponent(screen.getByRole('link', { name: 'Send my location by SMS' }).getAttribute('href')!);
    expect(sms()).toMatch(/Nearest shelter: Perry Refuge, 8[12]\d m in a straight line\./);
  });

  it('says plainly when none is near, and then names no shelter in the text message', () => {
    render(EmergencySheet, { fix, places: { ...places, shelters: [{ name: 'Far Cave', lon: 19.6, lat: -33.49 }], exits: [] } });
    const text = screen.getByRole('dialog').textContent;
    expect(text).toContain('No shelter known within 10 km on foot along the mapped paths.');
    expect(text).toContain('No way out known within 25 km on foot along the mapped paths.');
    expect(text).not.toContain('Far Cave');
    expect(text).not.toContain('Bearings are true');
    expect(screen.getByRole('link', { name: 'Send my location by SMS' }).getAttribute('href')).not.toContain('shelter');
  });

  it('does not say none is near when a file that might name one could not be read', () => {
    render(EmergencySheet, { fix, places: { ...places, shelters: [], partial: true } });
    expect(screen.getByRole('dialog').textContent).not.toContain('No shelter known');
  });

  it('calls rescue and sends the position by SMS', () => {
    render(EmergencySheet, { fix, places });
    expect(screen.getByRole('link', { name: /021 937 0300/ }).getAttribute('href')).toBe('tel:0219370300');
    expect(screen.getByRole('link', { name: /112/ }).getAttribute('href')).toBe('tel:112');
    expect(screen.getByRole('link', { name: 'Send my location by SMS' }).getAttribute('href')).toMatch(/^sms:\?body=/);
  });

  it('says it is finding you with no fix yet, and still offers the numbers', () => {
    render(EmergencySheet, { fix: null, places });
    expect(screen.getByRole('dialog').textContent).toContain('Finding your position');
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
  });

  it('closes', async () => {
    render(EmergencySheet, { fix, places });
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(get(emergencyOpen)).toBe(false);
  });

  it('says when the position is a last recorded one, not live', () => {
    render(EmergencySheet, { fix, recorded: true, places });
    expect(screen.getByRole('dialog').textContent).toContain('Last recorded position');
  });

  it('gives bearings as true bearings', () => {
    render(EmergencySheet, { fix, places });
    expect(screen.getByRole('dialog').textContent).toMatch(/\d+° true/);
  });

  it('reads the rescue lines and declination for the region the hiker is in', () => {
    render(EmergencySheet, { fix: { lon: 19.1, lat: -32.4, accuracy: 9, at: Date.now() }, places: null });
    const d = screen.getByRole('dialog');
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
    expect(d.textContent).toContain('Wilderness rescue in the Western Cape is free.');
  });

  it('a region outside the Western Cape never shows the Western Cape number or note', () => {
    render(EmergencySheet, { fix, regionId: 'somewhere-new', places });
    const d = screen.getByRole('dialog');
    expect(screen.queryByRole('link', { name: /021 937 0300/ })).toBeNull();
    expect(screen.getByRole('link', { name: /112/ })).toBeTruthy();
    expect(d.textContent).not.toContain('Western Cape');
  });

  it('is a modal dialog that Escape closes', async () => {
    render(EmergencySheet, { fix, places });
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true');
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(get(emergencyOpen)).toBe(false);
  });

  it('a position outside every region gets the national numbers only, whatever region the map was on', () => {
    // Johannesburg: no region of the app's, while the map last showed Cape Town.
    render(EmergencySheet, { fix: { lon: 28.05, lat: -26.2, accuracy: 9, at: Date.now() }, places: null });
    const d = screen.getByRole('dialog');
    expect(screen.queryByRole('link', { name: /021 937 0300/ })).toBeNull();
    expect(screen.getByRole('link', { name: /112/ })).toBeTruthy();
    expect(d.textContent).not.toContain('Western Cape');
    expect(d.textContent).not.toContain('25° west');
  });

  it('gives the Overberg the Western Cape line and its note', () => {
    render(EmergencySheet, { fix, regionId: 'overberg', places });
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('Wilderness rescue in the Western Cape is free.');
  });

  it('in the Drakensberg shows both countries, each under its name, South Africa first', () => {
    render(EmergencySheet, { fix: null, regionId: 'drakensberg-north', places: null });
    const names = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(names).toEqual(['South Africa', 'Lesotho']);
    expect(screen.getByRole('link', { name: /072 139 4091/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /\+266 2232 2099/ }).getAttribute('href')).toBe('tel:+26622322099');
  });

  it('a region with one country does not name it', () => {
    render(EmergencySheet, { fix: null, regionId: 'amathole', places: null });
    expect(screen.queryAllByRole('heading', { level: 4 })).toEqual([]);
  });

  it('with no position yet, the map\'s region decides', () => {
    render(EmergencySheet, { fix: null, places });
    expect(screen.getByRole('link', { name: /021 937 0300/ })).toBeTruthy();
  });

  it("is closed by the phone's Back, which then does nothing more until it is open again", async () => {
    const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
    render(EmergencySheet, { fix, places });
    expect(back()).toBe(false);
    expect(get(emergencyOpen)).toBe(false);
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(back()).toBe(true);
  });
});
