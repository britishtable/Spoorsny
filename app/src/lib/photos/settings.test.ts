import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ native: false }));
vi.mock('$lib/native/flag', () => ({
  get NATIVE() {
    return flag.native;
  },
}));

let mod: typeof import('./settings');
beforeEach(async () => {
  localStorage.clear();
  flag.native = false;
  vi.resetModules();
  mod = await import('./settings');
});

describe('Wi-Fi only', () => {
  it('is off by default', () => {
    expect(get(mod.photosWifiOnly)).toBe(false);
  });

  it('is kept in localStorage', async () => {
    mod.photosWifiOnly.set(true);
    expect(localStorage.getItem('spoorsny.photosWifiOnly')).toBe('true');
    vi.resetModules();
    const again = await import('./settings');
    expect(get(again.photosWifiOnly)).toBe(true);
    again.photosWifiOnly.set(false);
    expect(localStorage.getItem('spoorsny.photosWifiOnly')).toBe('false');
  });

  it('never holds photos back on the website', async () => {
    mod.photosWifiOnly.set(true);
    expect(await mod.mayUploadPhotos(async () => 'cellular')).toBe(true);
  });

  it('in the app, with it on, lets photos go only on Wi-Fi', async () => {
    flag.native = true;
    expect(await mod.mayUploadPhotos(async () => 'cellular')).toBe(true);
    mod.photosWifiOnly.set(true);
    expect(await mod.mayUploadPhotos(async () => 'wifi')).toBe(true);
    expect(await mod.mayUploadPhotos(async () => 'cellular')).toBe(false);
    expect(await mod.mayUploadPhotos(async () => 'unknown')).toBe(false);
    expect(await mod.mayUploadPhotos(async () => 'none')).toBe(false);
  });
});
