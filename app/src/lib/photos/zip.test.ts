import { describe, expect, it } from 'vitest';
import { crc32, zipStored } from './zip';

interface Entry { name: string; size: number; crc: number; flags: number; method: number; data: Uint8Array }

/** Just enough of a reader: the central directory, then each entry's local header and bytes. */
async function readZip(blob: Blob): Promise<Entry[]> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const v = new DataView(buf.buffer);
  let eocd = buf.length - 22;
  while (eocd >= 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = v.getUint16(eocd + 10, true);
  let at = v.getUint32(eocd + 16, true);
  const out: Entry[] = [];
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const flags = v.getUint16(at + 8, true);
    const method = v.getUint16(at + 10, true);
    const crc = v.getUint32(at + 16, true);
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const extra = v.getUint16(at + 30, true);
    const comment = v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(buf.subarray(at + 46, at + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const localName = v.getUint16(local + 26, true);
    const localExtra = v.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    out.push({ name, size, crc, flags, method, data: buf.subarray(start, start + size) });
    at += 46 + nameLen + extra + comment;
  }
  return out;
}

describe('zipStored', () => {
  it('the CRC-32 of "123456789" is CBF43926', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('two small files read back with their names, sizes and CRCs', async () => {
    const a = new TextEncoder().encode('[{"id":"x"}]');
    const b = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const zip = zipStored([
      { name: 'photos.json', data: a },
      { name: 'photos/2026-12-21-x.jpg', data: b, modified: new Date(2026, 11, 21, 9, 14, 4) },
    ]);
    expect(zip.type).toBe('application/zip');
    const entries = await readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(['photos.json', 'photos/2026-12-21-x.jpg']);
    expect(entries.map((e) => e.size)).toEqual([a.length, b.length]);
    expect(entries.map((e) => e.crc)).toEqual([crc32(a), crc32(b)]);
    expect(entries.every((e) => e.method === 0)).toBe(true);
    expect([...entries[1].data]).toEqual([...b]);
  });

  it('a name with ë sets the UTF-8 flag', async () => {
    const [e] = await readZip(zipStored([{ name: 'Kloofë.jpg', data: new Uint8Array([1]) }]));
    expect(e.name).toBe('Kloofë.jpg');
    expect(e.flags & 0x0800).toBe(0x0800);
  });
});
