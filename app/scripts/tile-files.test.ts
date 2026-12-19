import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archivesOf, localProblems, remoteProblems } from './tile-files.mjs';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const manifest = {
  regions: [{ id: 'a', bytes: 5, version: 'v', files: [{ name: 'trails', bytes: 5, sha256: sha('hello') }] }],
  country: [{ name: 'backdrop', bytes: 4, sha256: sha('land') }]
};

describe('archivesOf', () => {
  it('names each file as it is on disk and as it is published, country files as za', () => {
    expect(archivesOf(manifest)).toEqual([
      { local: 'trails-a.pmtiles', remote: `trails-a.${sha('hello').slice(0, 8)}.pmtiles`, bytes: 5, sha256: sha('hello') },
      { local: 'backdrop-za.pmtiles', remote: `backdrop-za.${sha('land').slice(0, 8)}.pmtiles`, bytes: 4, sha256: sha('land') }
    ]);
  });
});

describe('localProblems', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tile-files-'));
    writeFileSync(join(dir, 'trails-a.pmtiles'), 'hello');
    writeFileSync(join(dir, 'backdrop-za.pmtiles'), 'land');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('finds nothing wrong with the files the list names', async () => {
    expect(await localProblems(manifest, dir)).toEqual([]);
  });

  it('names an absent file', async () => {
    rmSync(join(dir, 'backdrop-za.pmtiles'));
    expect(await localProblems(manifest, dir)).toEqual(['backdrop-za.pmtiles is absent']);
  });

  it('names a file of the right size that is not the listed one', async () => {
    writeFileSync(join(dir, 'trails-a.pmtiles'), 'jello');
    expect(await localProblems(manifest, dir)).toEqual(['trails-a.pmtiles is not the file the list names']);
  });
});

describe('remoteProblems', () => {
  const totals: Record<string, number> = { 'trails-a': 5, 'backdrop-za': 4 };
  const serve = (change: (name: string) => Response | null) => async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.headers).toEqual({ range: 'bytes=0-0' });
    const name = /\/([^/.]+)\./.exec(new URL(String(url)).pathname)![1];
    return change(name) ?? new Response('x', { status: 206, headers: { 'content-range': `bytes 0-0/${totals[name]}` } });
  };

  it('finds nothing wrong when every file answers with its size', async () => {
    expect(await remoteProblems(manifest, 'https://t.example', serve(() => null))).toEqual([]);
  });

  it('names a file that is missing', async () => {
    const r = await remoteProblems(manifest, 'https://t.example', serve((n) => (n === 'trails-a' ? new Response('', { status: 404 }) : null)));
    expect(r).toEqual([expect.stringMatching(/^trails-a\..*404/)]);
  });

  it('names a file of the wrong size', async () => {
    const wrong = () => new Response('x', { status: 206, headers: { 'content-range': 'bytes 0-0/3' } });
    const r = await remoteProblems(manifest, 'https://t.example', serve((n) => (n === 'backdrop-za' ? wrong() : null)));
    expect(r).toEqual([expect.stringMatching(/^backdrop-za\..*3 bytes, not 4/)]);
  });

  it('names a file it could not ask for', async () => {
    const r = await remoteProblems(manifest, 'https://t.example', async () => { throw new Error('no network'); });
    expect(r).toHaveLength(2);
    expect(r[0]).toMatch(/no network/);
  });
});
