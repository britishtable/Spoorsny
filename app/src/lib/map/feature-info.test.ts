import { describe, expect, it } from 'vitest';
import { featureInfo } from './feature-info';

describe('featureInfo', () => {
  it('describes a path: what it is, then its facts as chips', () => {
    expect(featureInfo('paths', { highway: 'path', name: 'Waaihoek path', sac_scale: 'demanding_mountain_hiking', trail_visibility: 'bad' })).toEqual({
      title: 'Waaihoek path',
      summary: 'Footpath',
      chips: [
        { label: 'Difficulty', value: 'demanding mountain hiking (SAC T3)' },
        { label: 'Visibility', value: 'bad: often hard to see' }
      ]
    });
  });
  it("does not repeat an unnamed path's kind under its title", () => {
    expect(featureInfo('paths', { highway: 'path' })).toEqual({ title: 'Footpath', chips: [] });
  });
  it('names an unnamed track by what it is', () => {
    expect(featureInfo('paths', { highway: 'track' })).toEqual({ title: 'Track', summary: 'Track (jeep or farm track)', chips: [] });
  });
  it('says a stream is seasonal', () => {
    expect(featureInfo('waterways', { waterway: 'stream', name: 'Rooikloof', intermittent: 'yes' })).toEqual({
      title: 'Rooikloof', summary: 'Stream', chips: [{ label: 'Water', value: 'Seasonal: may be dry' }]
    });
  });
  it('says what a cliff is', () => {
    expect(featureInfo('cliffs', {})).toEqual({ title: 'Cliff', summary: 'Cliff: the teeth point downhill', chips: [] });
  });
  it('says access is restricted when OSM says so, in the warn tone', () => {
    expect(featureInfo('paths', { highway: 'path', access: 'private' }).chips).toContainEqual({ label: 'Access', value: 'private', tone: 'warn' });
    expect(featureInfo('paths', { highway: 'path', access: 'permissive' }).chips).toContainEqual({ label: 'Access', value: 'permissive' });
    expect(featureInfo('paths', { highway: 'path', foot: 'private' }).chips).toContainEqual({ label: 'On foot', value: 'private', tone: 'warn' });
  });
  it('gives a path with bike tags a Bikes chip', () => {
    const bikes = (p: Record<string, unknown>) => featureInfo('paths', p).chips.find((c) => c.label === 'Bikes')?.value;
    expect(bikes({ highway: 'path', 'mtb:scale': '2' })).toBe('Shared with walkers');
    expect(bikes({ highway: 'path', foot: 'no' })).toBe('Bikes only');
    expect(bikes({ highway: 'path', bicycle: 'designated' })).toBe('Allowed');
    expect(bikes({ highway: 'path', bicycle: 'no' })).toBe('No bikes');
    expect(bikes({ highway: 'path' })).toBeUndefined();
  });
  it('calls a cycleway or a path closed to walkers a bike trail, not a path', () => {
    expect(featureInfo('paths', { highway: 'cycleway' }).title).toBe('Bike trail');
    expect(featureInfo('paths', { highway: 'path', foot: 'no', name: 'Vasbyt' }).summary).toBe('Bike trail');
  });
  it('says a path walkers share with bikes is shared', () => {
    expect(featureInfo('paths', { highway: 'path', 'mtb:scale': '2' }).title).toBe('Shared path (walkers and bikes)');
    expect(featureInfo('paths', { highway: 'cycleway', foot: 'designated' }).title).toBe('Shared path (walkers and bikes)');
  });
  it('does not call a footpath shared because bikes are merely allowed on it', () => {
    expect(featureInfo('paths', { highway: 'path', bicycle: 'yes' }).title).toBe('Footpath');
    expect(featureInfo('paths', { highway: 'path', bicycle: 'designated' }).title).toBe('Footpath');
  });
  it('keeps a shared track a track, and says bikes use it', () => {
    expect(featureInfo('paths', { highway: 'track', 'mtb:scale': '1' })).toEqual({
      title: 'Track', summary: 'Track (jeep or farm track)', chips: [{ label: 'Bikes', value: 'Shared with walkers' }]
    });
  });
});
