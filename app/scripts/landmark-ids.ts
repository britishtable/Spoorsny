/**
 * Permanent ids for the landmarks in data/landmarks-<region>.json: '<region>/<slug of the name>'.
 * An id is written into the data file once and never changed or reused, because people's ticks
 * ("Been here") are kept against it. data/landmark-ids.lock.json lists every id ever issued, and
 * those whose landmark has since left the data under 'retired'.
 *
 * Run it after adding landmarks: `npx tsx scripts/landmark-ids.ts`. It gives ids to the entries
 * that have none, touching nothing else in the files, and adds the new ids to the lock.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface IdLock {
  /** Every id ever issued, live or not. */
  ids: string[];
  /** Issued ids whose landmark is no longer in the data. Never issued again. */
  retired: string[];
}

/** Lower case, accents stripped, apostrophes dropped, every other run of non-alphanumerics a hyphen, none at the ends. */
export function landmarkSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Ids for entries that have none, never changing one that exists and never issuing one in `taken`.
 * Returns one id per entry, in order. The first entry of a name takes the plain slug; a later
 * clash takes '<slug>-<kind>' when that is free, else '<slug>-2', '-3'. What it issues joins `taken`.
 */
export function assignIds(region: string, landmarks: { id?: string; name: string; kind: string }[], taken: Set<string>): string[] {
  // Ids already written count first, whatever their place in the file.
  for (const l of landmarks) if (l.id) taken.add(l.id);
  return landmarks.map((l) => {
    if (l.id) return l.id;
    const slug = landmarkSlug(l.name);
    if (!slug) throw new Error(`${region}: "${l.name}" has no letters or digits to make an id from`);
    const candidates = [`${region}/${slug}`, `${region}/${slug}-${landmarkSlug(l.kind)}`];
    let id = candidates.find((c) => !taken.has(c));
    for (let n = 2; !id; n++) if (!taken.has(`${region}/${slug}-${n}`)) id = `${region}/${slug}-${n}`;
    taken.add(id);
    return id;
  });
}

/** Every problem found, as sentences; empty when the files and the lock agree. */
export function checkIds(files: { region: string; landmarks: { id?: string; kind: string }[] }[], lock: IdLock): string[] {
  const problems: string[] = [];
  const live = new Set<string>();
  const issued = new Set(lock.ids);
  const retired = new Set(lock.retired);
  for (const f of files) {
    f.landmarks.forEach((l, i) => {
      if (!l.id) return void problems.push(`${f.region}: entry ${i + 1} has no id`);
      if (!l.id.startsWith(`${f.region}/`)) problems.push(`${f.region}: ${l.id} does not start with ${f.region}/`);
      if (live.has(l.id)) problems.push(`${l.id} is used twice`);
      live.add(l.id);
    });
  }
  for (const id of live) {
    if (retired.has(id)) problems.push(`${id} is in the data and under retired`);
    else if (!issued.has(id)) problems.push(`${id} is not in the lock: run scripts/landmark-ids.ts`);
  }
  for (const id of lock.ids) {
    if (!live.has(id) && !retired.has(id)) problems.push(`${id} was issued and is gone from the data: list it under retired`);
  }
  for (const id of lock.retired) if (!issued.has(id)) problems.push(`${id} is under retired but not under ids`);
  return problems;
}

/**
 * A landmark file's text with an '"id"' line added as the first key of each entry that has none:
 * `ids` holds one per entry, in order. Every other byte is kept, line endings included.
 */
export function withIds(text: string, ids: string[]): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(eol);
  const out: string[] = [];
  let entry = 0;
  // The files are indented by one space, and one of them by two: the list's own line says which.
  let unit: string | null = null;
  let done = false;
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    if (done) continue;
    if (unit === null) {
      unit = /^(\s+)"landmarks": \[$/.exec(lines[i])?.[1] ?? null;
    } else if (lines[i] === `${unit}]`) {
      done = true;
    } else if (lines[i] === `${unit}${unit}{`) {
      // An entry opens two steps in; its keys are three in.
      const keys = unit.repeat(3);
      if (!lines[i + 1]?.startsWith(`${keys}"id": `)) out.push(`${keys}"id": ${JSON.stringify(ids[entry])},`);
      entry++;
    }
  }
  if (entry !== ids.length) throw new Error(`expected ${ids.length} entries and found ${entry}: is each entry on its own lines?`);
  return out.join(eol);
}

function main(): void {
  const dataDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../data');
  const lockPath = resolve(dataDir, 'landmark-ids.lock.json');
  let lock: IdLock = { ids: [], retired: [] };
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf-8'));
  } catch {
    // The first run: nothing issued yet.
  }
  const names = readdirSync(dataDir).filter((f) => /^landmarks-.+\.json$/.test(f)).sort();
  const files = names.map((name) => {
    const text = readFileSync(resolve(dataDir, name), 'utf-8');
    return { name, text, json: JSON.parse(text) as { region: string; landmarks: { id?: string; name: string; kind: string }[] } };
  });
  const taken = new Set([...lock.ids, ...lock.retired]);
  // Every id already in any file is taken before a new one is issued anywhere.
  for (const f of files) for (const l of f.json.landmarks) if (l.id) taken.add(l.id);
  let added = 0;
  for (const f of files) {
    const ids = assignIds(f.json.region, f.json.landmarks, taken);
    const missing = f.json.landmarks.filter((l) => !l.id).length;
    if (!missing) continue;
    const text = withIds(f.text, ids);
    const got = (JSON.parse(text) as { landmarks: { id?: string }[] }).landmarks.map((l) => l.id);
    if (JSON.stringify(got) !== JSON.stringify(ids)) throw new Error(`${f.name}: the ids did not land on their entries`);
    writeFileSync(resolve(dataDir, f.name), text);
    added += missing;
    console.log(`${f.name}: ${missing} new id${missing === 1 ? '' : 's'}`);
  }
  const ids = [...new Set([...lock.ids, ...taken])].sort();
  writeFileSync(lockPath, JSON.stringify({ ids, retired: [...lock.retired].sort() }, null, 1) + '\n');
  console.log(`landmark-ids: ${added} issued, ${ids.length} in the lock`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
