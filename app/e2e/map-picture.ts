import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { Handler } from './friends-fixtures';

/**
 * An account with one finished hike that has a line, and a server that keeps its map picture as the real
 * one does. Shared by the website's test and the Android build's.
 */
export const HIKE = '00000000-0000-4000-8000-0000000000d1';
const TRACK = '00000000-0000-4000-8000-0000000000d2';

export type Line = [number, number][][];
/** The server's line for a hike that hides its ends: a drawn route's, without its first and last parts. */
export function cut(routeId: string): Line {
  const { features } = JSON.parse(readFileSync('../data/route-lines.geojson', 'utf8')) as {
    features: { properties: { segmentId: string }; geometry: { coordinates: [number, number][] } }[];
  };
  const all = features.find((f) => f.properties.segmentId === `${routeId}/main/main`)!.geometry.coordinates;
  const n = Math.round(all.length * 0.15);
  return [all.slice(n, -n).map(([lon, lat]) => [lon, lat])];
}

interface Sent { image: Buffer; stamp: string; type: string }

/** The parts of a multipart body: enough of the format for two parts, one of them bytes. */
function parts(body: Buffer, contentType: string): Sent {
  const edge = `--${/boundary=(.+)$/.exec(contentType)![1]}`;
  const text = body.toString('latin1');
  const out = { image: Buffer.alloc(0), stamp: '', type: '' };
  for (const part of text.split(edge).slice(1, -1)) {
    const cut = part.indexOf('\r\n\r\n');
    const head = part.slice(0, cut);
    const value = part.slice(cut + 4, -2);
    if (head.includes('name="image"')) {
      out.image = Buffer.from(value, 'latin1');
      out.type = /content-type: (.+)/i.exec(head)![1].trim();
    } else if (head.includes('name="stamp"')) out.stamp = value;
  }
  return out;
}

/** `line` is what the server gives; it has a picture already until the hike is saved again. */
export function account(line: Line, over: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  let hike: Record<string, unknown> = {
    id: HIKE, routeId: null, title: 'Up the kloof', description: '', hideEnds: true, date: '2026-07-14', notes: '',
    visibility: 'FRIENDS', shareConfirmed: true, notesVisibility: 'PRIVATE', plan: null, review: null,
    startedAt: '2026-07-14T06:00:00Z', finishedAt: '2026-07-14T10:20:00Z', updatedAt: '2026-07-14T10:20:00Z',
    deleted: false, revision: 1, mapPictureCurrent: true,
    line: {
      fileId: TRACK, source: 'RECORDED', startedAt: '2026-07-14T06:00:00Z', endedAt: '2026-07-14T10:20:00Z', bbox: null, line: null, fileBytes: 4000
    },
    distanceM: 12400, ascentM: 860, movingS: 15000, figuresMark: null,
    summary: {
      version: 1, planned: null, pace: 1.1, passed: [], routeLine: null, profile: null,
      actual: { elapsedS: 15600, stoppedS: 600 },
      // The phone's own shape goes a long way past what the server gives.
      shape: [[[18.30, -34.10], ...line.flat(), [18.49, -33.90]]]
    },
    ...over
  };
  const handler: Handler = ({ method, path, query, body, request }) => {
    if (method === 'GET' && path === '/api/v2/hikes') {
      const newer = Number(query.get('since') ?? 0) < (hike.revision as number);
      return { json: { hikes: newer ? [hike] : [], next: hike.revision, hasMore: false } };
    }
    if (method === 'PUT' && path === `/api/v2/hikes/${HIKE}`) {
      // As the account does: hidden ends are shown only when the hiker chose it.
      const { showEndsChosen, ...write } = body as Record<string, unknown>;
      hike = { ...hike, ...write, hideEnds: write.hideEnds === true || (hike.hideEnds === true && showEndsChosen !== true), revision: 2, mapPictureCurrent: false };
      return { json: hike };
    }
    if (path === `/api/v1/hikes/${HIKE}/without-ends`) {
      return { json: { line, distanceM: 9800, ascentM: 680, durationS: 11880 } };
    }
    if (path === `/api/v1/hikes/${HIKE}/as-friends`) {
      return { json: { line, stamp: 'stamp-of-the-cut-line' } };
    }
    if (method === 'PUT' && path === `/api/v1/hikes/${HIKE}/map-picture`) {
      sent.push(parts(request.postDataBuffer()!, request.headers()['content-type']));
      return { status: 204 };
    }
    return undefined;
  };
  return { handler, sent };
}

/**
 * What the picture is, read by a browser: its size, where the walk's own green is, and the colours of the map alone:
 * away from the line and the credit, whose edges blend into dozens of their own on a map with nothing on it.
 */
export async function look(page: Page, { image, type }: Sent) {
  return page.evaluate(async ([b64, mime]) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:${mime};base64,${b64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const colours = new Set<number>();
    const CELL = 16;
    const across = Math.ceil(bitmap.width / CELL);
    const byLine = new Set<number>();
    const box = { left: bitmap.width, top: bitmap.height, right: 0, bottom: 0 };
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      // Close: the edges of the credit's dark letters are not far off it.
      if (Math.abs(r - 0x2f) < 12 && Math.abs(g - 0x5d) < 12 && Math.abs(b - 0x4e) < 12) {
        const [x, y] = [(i / 4) % bitmap.width, Math.floor(i / 4 / bitmap.width)];
        box.left = Math.min(box.left, x); box.right = Math.max(box.right, x);
        box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y);
        const cell = Math.floor(y / CELL) * across + Math.floor(x / CELL);
        for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) byLine.add(cell + dy * across + dx);
      }
    }
    for (let i = 0; i < data.length; i += 4) {
      const [x, y] = [(i / 4) % bitmap.width, Math.floor(i / 4 / bitmap.width)];
      if ((x > 500 && y > 650) || byLine.has(Math.floor(y / CELL) * across + Math.floor(x / CELL))) continue;
      colours.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
    }
    return { width: bitmap.width, height: bitmap.height, colours: colours.size, box };
  }, [image.toString('base64'), type] as const);
}

/** The picture is a drawn map with the whole of the line in it, and room round the line. */
export async function expectDrawn(page: Page, sent: Sent): Promise<void> {
  expect(sent.stamp).toBe('stamp-of-the-cut-line');
  expect(sent.type).toBe('image/jpeg');
  // Baseline: what follows its tables is a frame of the plain kind, never a progressive one.
  expect(sent.image.includes(Buffer.from([0xff, 0xc0, 0x00, 0x11]))).toBe(true);
  expect(sent.image.includes(Buffer.from([0xff, 0xc2, 0x00, 0x11]))).toBe(false);
  expect(sent.image.length).toBeLessThan(1_000_000);
  const { width, height, colours, box } = await look(page, sent);
  expect([width, height]).toEqual([960, 720]);
  expect(colours).toBeGreaterThan(20);
  expect(box.left).toBeGreaterThan(50);
  expect(box.top).toBeGreaterThan(50);
  expect(box.right).toBeLessThan(910);
  expect(box.bottom).toBeLessThan(670);
  // Framed on this line: it fills the picture one way or the other.
  expect(Math.max((box.right - box.left) / 816, (box.bottom - box.top) / 576)).toBeGreaterThan(0.9);
}

/** Keeps a picture to look at, when KS_PICTURES names a folder. */
export function keep(name: string, { image }: Sent): void {
  const dir = process.env.KS_PICTURES;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.jpg`), image);
}
