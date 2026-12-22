/**
 * Cape Town's place entries as data: the facts a chip says are short and said once, alerts and
 * checked dates are dates, and no source is one the source rules forbid.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sentencesOf, splitSummary } from './card-shape';
import type { PlaceEntry, PlacesFile } from './places';

const file = resolve('..', 'data', 'places-cape-town.json');
const { places } = JSON.parse(readFileSync(file, 'utf8')) as PlacesFile;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(s));

/** Every prose field of an entry, as one string each. */
const prose = (e: PlaceEntry): [string, string][] =>
  (['about', 'gettingIn', 'rules', 'facilities', 'safety'] as const).flatMap((k) => {
    const v = e[k];
    return v === undefined ? [] : [[k, Array.isArray(v) ? v.join('\n') : v] as [string, string]];
  });

describe.each(places.map((e) => [e.name, e] as const))('%s', (_name, e) => {
  it('says each chip in at most 40 characters', () => {
    for (const v of [e.fee?.chip, e.dogs, e.bikes, e.permit]) if (v !== undefined) expect(v.length, v).toBeLessThanOrEqual(40);
  });

  it('dates its alerts and its checked day', () => {
    expect(isDate(e.checked), e.checked).toBe(true);
    for (const a of e.alerts ?? []) {
      expect(isDate(a.date), a.date).toBe(true);
      expect(a.text.length, a.text).toBeLessThanOrEqual(240);
    }
  });

  it("does not repeat a chip's value, a price or its hours in the prose", () => {
    const said = [e.fee?.chip, e.dogs, e.bikes, e.permit, ...(e.fee?.prices ?? []).map((p) => p.price)].filter(
      (v): v is string => !!v
    );
    const hours = (e.hours ?? []).flatMap((h) => [`${h.open}-${h.close}`, `${h.open}–${h.close}`]);
    // As a whole word: a price of R40 is not repeated by an R400 in the prose.
    const word = (v: string) => new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');
    for (const [field, text] of prose(e)) for (const v of [...said, ...hours]) expect(text, `${field} repeats ${v}`).not.toMatch(word(v));
  });

  it('cites no Darklife or AllTrails page', () => {
    expect(e.sources.length).toBeGreaterThan(0);
    for (const s of e.sources) {
      const host = new URL(s.url).hostname.replace(/^www\./, '');
      expect(host, s.url).not.toMatch(/^darklife|\.?darklife/);
      expect(host, s.url).not.toMatch(/(^|\.)alltrails\.com$/);
    }
  });

  it('has a summary of at most about three lines, and rules and facilities as lists', () => {
    expect(splitSummary(e.about).summary.length).toBeLessThanOrEqual(140);
    // What it is, and why you'd go.
    expect(sentencesOf(splitSummary(e.about).summary)).toHaveLength(2);
    if (e.rules !== undefined) expect(Array.isArray(e.rules)).toBe(true);
    if (e.facilities !== undefined) expect(Array.isArray(e.facilities)).toBe(true);
  });
});

describe('Kirstenbosch', () => {
  const k = places.find((e) => e.osmId === 'r2034100')!;
  it('has its three gates, two seasons of hours, and its prices only in the fee', () => {
    expect(k.gates).toHaveLength(3);
    expect(k.hours).toHaveLength(2);
    expect(k.fee?.prices?.length).toBeGreaterThan(0);
    expect(String(k.gettingIn ?? '')).not.toContain('R110');
  });
});

describe('Newlands Forest', () => {
  const n = places.find((e) => e.name === 'Newlands Forest')!;
  // Its dog and bike permits are only on an undated Cape Town Magazine page: no chip, and no
  // prose either until a managing-body page says them (the rule Silvermine's chips went by).
  it('has no Dogs or Bikes chip and no permit words from the undated page', () => {
    expect(n.dogs).toBeUndefined();
    expect(n.bikes).toBeUndefined();
    for (const [, text] of prose(n)) expect(text).not.toMatch(/permit/i);
  });
});
