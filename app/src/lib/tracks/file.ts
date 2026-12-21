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
}

export async function encodeTrackFile(t: SavedTrack): Promise<Blob> {
  const body: TrackFileV1 = { v: 1, name: t.name, source: t.source, segments: t.segments, marks: t.marks };
  const zipped = new Response(JSON.stringify(body)).body!.pipeThrough(new CompressionStream('gzip'));
  return new Response(zipped).blob();
}

export async function decodeTrackFile(b: Blob): Promise<Pick<ParsedTrack, 'segments' | 'marks'>> {
  const text = await new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const f = JSON.parse(text) as Partial<TrackFileV1>;
  if (f?.v !== 1) throw new Error(`Unknown track file version ${String(f?.v)}.`);
  if (!Array.isArray(f.segments) || !Array.isArray(f.marks)) throw new Error('A track file without its points.');
  return { segments: f.segments, marks: f.marks };
}
