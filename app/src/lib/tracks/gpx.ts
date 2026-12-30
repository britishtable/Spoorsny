/**
 * Reads a GPX file into tracks. Every <trk> and every <rte> is its own track; a track's
 * <trkseg>s stay separate segments, because a gap in the file is a gap on the ground and must
 * not be drawn as a straight line. The file's <wpt>s go to its first track.
 */

/** A point of a track: where, and the height (m) and time (ms) when the file gave them. */
export type TrackPt = [lon: number, lat: number, ele: number | null, timeMs: number | null];

export interface ParsedTrack {
  name: string;
  segments: TrackPt[][];
  marks: { lon: number; lat: number; name: string }[];
}

/** A file that cannot be imported; the message is a sentence for the hiker. */
export class GpxError extends Error {}

export const MAX_GPX_BYTES = 20_000_000;

const number = (s: string | null | undefined): number | null => {
  if (s == null || s.trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// Files in the wild come with GPX 1.1's namespace, 1.0's, or none: match on the local name.
const children = (el: Element, name: string): Element[] =>
  Array.from(el.children).filter((c) => c.localName === name);
const text = (el: Element, name: string): string | null => children(el, name)[0]?.textContent?.trim() || null;

function position(el: Element): [number, number] | null {
  const lat = number(el.getAttribute('lat'));
  const lon = number(el.getAttribute('lon'));
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [lon, lat];
}

function points(els: Element[]): TrackPt[] {
  const out: TrackPt[] = [];
  for (const el of els) {
    const at = position(el);
    if (!at) continue;
    const time = text(el, 'time');
    const ms = time ? Date.parse(time) : NaN;
    out.push([at[0], at[1], number(text(el, 'ele')), Number.isFinite(ms) ? ms : null]);
  }
  return out;
}

export function parseGpx(source: string, fileName: string): ParsedTrack[] {
  if (source.length > MAX_GPX_BYTES) throw new GpxError('This file is too big to import (20 MB at most).');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'gpx' || doc.getElementsByTagName('parsererror').length > 0) {
    throw new GpxError("This isn't a GPX file.");
  }

  const fileBase = fileName.replace(/\.gpx$/i, '').trim() || 'Imported route';
  const found: { name: string | null; segments: TrackPt[][] }[] = [];
  for (const trk of children(root, 'trk')) {
    found.push({ name: text(trk, 'name'), segments: children(trk, 'trkseg').map((s) => points(children(s, 'trkpt'))) });
  }
  for (const rte of children(root, 'rte')) {
    found.push({ name: text(rte, 'name'), segments: [points(children(rte, 'rtept'))] });
  }

  const tracks: ParsedTrack[] = [];
  found.forEach((t, i) => {
    const segments = t.segments.filter((s) => s.length >= 2);
    if (segments.length === 0) return;
    // Named by the file when the track has no name of its own; numbered when the file has several.
    tracks.push({ name: t.name ?? (found.length > 1 ? `${fileBase} ${i + 1}` : fileBase), segments, marks: [] });
  });
  if (tracks.length === 0) throw new GpxError('This GPX file has no route in it.');

  for (const wpt of children(root, 'wpt')) {
    const at = position(wpt);
    if (at) tracks[0].marks.push({ lon: at[0], lat: at[1], name: text(wpt, 'name') ?? 'Marked spot' });
  }
  return tracks;
}
