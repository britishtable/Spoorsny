import type { Page } from '@playwright/test';

/**
 * A photo as a phone saves one held upright: the pixels lie on their side, and the details (EXIF) say so and
 * where it was taken. Shown the right way up, the top half is red and the bottom half blue.
 */
export async function phonePhoto(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 900;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d02020';
    g.fillRect(0, 0, 600, 900);
    g.fillStyle = '#2020d0';
    g.fillRect(600, 0, 600, 900);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  const plain = Buffer.from(b64, 'base64');
  // Little-endian TIFF: one directory with Orientation = 6 and a pointer to a GPS directory naming the south.
  const tiff = Buffer.from([
    0x49, 0x49, 0x2a, 0, 8, 0, 0, 0,
    2, 0,
    0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0,
    0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0,
    0, 0, 0, 0,
    1, 0,
    1, 0, 2, 0, 2, 0, 0, 0, 0x53, 0, 0, 0,
    0, 0, 0, 0
  ]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]);
  return Buffer.concat([plain.subarray(0, 2), head, body, plain.subarray(2)]);
}
