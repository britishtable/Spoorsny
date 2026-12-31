/**
 * Writes the cases of the moving rule for the server's migration test, in the server's terms, each with what
 * the phone's move (src/lib/library/move.ts) makes of it. A change of the cases or the rule needs it run again:
 *
 *   npm run moving:cases          (the output is committed)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from '../src/lib/library/fixtures';
import { moveOf } from '../src/lib/library/move';

export const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../server/src/test/resources/moving-rule/cases.json');

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export function movingCases() {
  return CASES.map(({ name, hikes, tracks, tombstones }) => {
    const moved = moveOf(hikes, tracks, new Set(tombstones));
    return {
      name,
      hikes: hikes.map(({ id, trackId, date, startedAt, finishedAt, deleted, title, summary, updatedAt }) =>
        ({ id, trackId, date, startedAt, finishedAt, deleted, title, summary: summary ?? null, updatedAt })),
      tracks: tracks.map((t) => ({
        id: t.id, source: t.source === 'recorded' ? 'RECORDED' : 'IMPORTED', name: t.name, startedAt: iso(t.startedAt), endedAt: iso(t.endedAt),
        addedAt: iso(t.addedAt), deleted: t.deleted, distanceM: t.distanceM, ascentM: t.ascentM, movingS: t.movingS, terrain: t.measuredOn ?? null,
        // As the account has it (simplify in sync/sync.ts). One whose file this phone still waits for came from there, line and all.
        hasLine: !t.deleted && (t.needsFile === true || t.segments.some((s) => s.length >= 2))
      })),
      tombstones,
      moved: {
        hikes: moved.hikes.map((h) => ({ id: h.id, fileId: h.line?.fileId ?? null, date: h.date, title: h.title, deleted: h.deleted })),
        routes: moved.routes.filter((r) => !r.deleted).map((r) => ({ id: r.id, name: r.name }))
      }
    };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(movingCases(), null, 2) + '\n');
  console.log(`${CASES.length} cases`);
}
