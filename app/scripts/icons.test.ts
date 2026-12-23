import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WEB_ICONS, dotsAlong, vectorBody } from './icons.mjs';

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

describe('the web manifest', () => {
  const manifest = JSON.parse(readFileSync('static/manifest.webmanifest', 'utf-8'));

  it('names the app Spoorsny', () => {
    expect(manifest.name).toBe('Spoorsny');
    expect(manifest.short_name).toBe('Spoorsny');
  });

  it('describes a hiking map for the whole country, not one province', () => {
    expect(manifest.description).toBe('A hiking map for South Africa, built to stay open on the trail.');
  });

  it('lists icons that exist at the sizes it states, one of them maskable', () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons as { src: string; sizes: string }[]) {
      const file = join('static', icon.src);
      expect(existsSync(file), file).toBe(true);
      const [w, h] = icon.sizes.split('x').map(Number);
      expect(pngSize(file)).toEqual([w, h]);
    }
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  });

  it('is linked from app.html with the favicon and the apple-touch-icon, which exist', () => {
    const html = readFileSync('src/app.html', 'utf-8');
    for (const f of ['manifest.webmanifest', 'favicon.svg', 'apple-touch-icon.png']) {
      expect(html).toContain(`%sveltekit.assets%/${f}`);
      expect(existsSync(join('static', f)), f).toBe(true);
    }
    expect(pngSize('static/apple-touch-icon.png')).toEqual([180, 180]);
  });

  it('every icon the script makes is on disk at its size', () => {
    for (const icon of WEB_ICONS) expect(pngSize(join('static', icon.file))).toEqual([icon.size, icon.size]);
  });
});

describe('the Android icon', () => {
  it('puts the dotted tail where a "0 47" dash pattern puts its dots', () => {
    const dots = dotsAlong('M0 0 C0 0 100 0 100 0', 47);
    expect(dots.map(([x]) => Math.round(x))).toEqual([0, 47, 94]);
  });

  it('is what npm run icons makes from the masters, so a master changed without it fails here', () => {
    // A Windows checkout gives these files CRLF line ends; the art is the same.
    const lf = (t: string) => t.replace(/\r\n/g, '\n');
    const fg = lf(readFileSync('android/app/src/main/res/drawable/ic_launcher_foreground.xml', 'utf-8'));
    expect(fg).toContain(lf(vectorBody(readFileSync('branding/android-foreground.svg', 'utf-8'))));
    const mono = lf(readFileSync('android/app/src/main/res/drawable/ic_launcher_monochrome.xml', 'utf-8'));
    expect(mono).toContain(lf(vectorBody(readFileSync('branding/android-monochrome.svg', 'utf-8'))));
  });

  it('is adaptive, with a themed monochrome layer, for both the square and the round icon', () => {
    for (const f of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
      const xml = readFileSync(`android/app/src/main/res/mipmap-anydpi-v26/${f}`, 'utf-8');
      expect(xml).toContain('<monochrome android:drawable="@drawable/ic_launcher_monochrome" />');
    }
    expect(readFileSync('android/app/src/main/AndroidManifest.xml', 'utf-8')).toContain(
      'android:roundIcon="@mipmap/ic_launcher_round"'
    );
  });
});
