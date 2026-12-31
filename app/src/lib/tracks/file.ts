import type { ParsedTrack } from './gpx';
import type { SavedTrack } from './store';

/**
 * A track's file on the account: everything the device needs to bring the track back, gzipped
 * JSON. The record on the server carries the figures; the file carries the points.
 */
interface TrackFileV1 {
  v: 1;
  name: string;
  source: SavedTrack['source'];
  segments: ParsedTrack['segments'];
  marks: ParsedTrack['marks'];
  /** Set when the heights in the points were read from the map, not recorded or in the file imported. */
  heightsFrom?: 'map';
  /** And from which edition of its terrain, where that is known. */
  terrain?: number;
}

export async function encodeTrackFile(t: Pick<SavedTrack, 'name' | 'source' | 'segments' | 'marks' | 'heightsFrom' | 'terrain' | 'mapHeights'>): Promise<Blob> {
  const body: TrackFileV1 = { v: 1, name: t.name, source: t.source, segments: t.segments, marks: t.marks };
  if (t.heightsFrom === 'map' && !t.mapHeights) {
    body.heightsFrom = 'map';
    if (t.terrain !== undefined) body.terrain = t.terrain;
  }
  const zipped = new Response(JSON.stringify(body)).body!.pipeThrough(new CompressionStream('gzip'));
  return new Response(zipped).blob();
}

export async function decodeTrackFile(b: Blob): Promise<Pick<SavedTrack, 'segments' | 'marks' | 'heightsFrom' | 'terrain'>> {
  const text = await new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const f = JSON.parse(text) as Partial<TrackFileV1>;
  if (f?.v !== 1) throw new Error(`Unknown file version ${String(f?.v)}.`);
  if (!Array.isArray(f.segments) || !Array.isArray(f.marks)) throw new Error('A file without its points.');
  return {
    segments: f.segments, marks: f.marks,
    ...(f.heightsFrom === 'map' && { heightsFrom: f.heightsFrom, ...(typeof f.terrain === 'number' && { terrain: f.terrain }) })
  };
}
