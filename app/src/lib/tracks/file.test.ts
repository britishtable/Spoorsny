import { describe, expect, it } from 'vitest';
import { decodeTrackFile, encodeTrackFile } from './file';
import type { SavedTrack } from './store';

const track = {
  id: 't1', name: 'Climb', source: 'recorded', addedAt: 1, distanceM: 1, ascentM: null, startedAt: null, endedAt: null,
  bbox: [0, 0, 0, 0], visible: true, updatedAt: '2026-12-21T00:00:00.000Z', deleted: false, owner: null, pending: true,
  uploaded: false, movingS: null,
  segments: [[[19.3, -33.4, 100, 1_000], [19.3, -33.401, null, null]], [[19.31, -33.41, 140, 200_000], [19.31, -33.411, 200, 260_000]]],
  marks: [{ lon: 19.3, lat: -33.4005, name: 'Spring' }]
} as SavedTrack;

async function gzip(text: string): Promise<Blob> {
  return new Response(new Response(text).body!.pipeThrough(new CompressionStream('gzip'))).blob();
}

describe('the track file', () => {
  it('round-trips segments and marks; rejects v 2', async () => {
    const blob = await encodeTrackFile(track);
    expect(await decodeTrackFile(blob)).toEqual({ segments: track.segments, marks: track.marks });
    // It is gzip: the magic bytes.
    const bytes = new Uint8Array(await new Response(blob).arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);

    await expect(decodeTrackFile(await gzip(JSON.stringify({ v: 2, segments: [], marks: [] })))).rejects.toThrow();
  });
});
