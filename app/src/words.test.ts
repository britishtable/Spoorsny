import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

/**
 * What the app calls things: a walk is a hike, a line to walk is a route to follow, and neither is ever a track.
 * Every text a hiker can read is looked at: what is between the tags, and the strings of the code. Names in the
 * code (ids, file names, kinds of things) and its comments may say track.
 */
const SRC = import.meta.dirname;

/** What says track and is right to, each with why. */
const ALLOWED: Record<string, string> = {
  'Jeep or farm track': 'a road on the ground, as OpenStreetMap maps it',
  'Farm gates and stiles on paths and tracks, outside town.': 'roads on the ground',
  'Follows paths and tracks mapped in OpenStreetMap': 'roads on the ground',
  'There are no adverts and no tracking.': 'following people about, which the privacy page says we do not do'
};

/** Track in any of its forms, or in the name of a file that is handed to the hiker, once what is allowed is left out. */
const saysTrack = (text: string, name: boolean) => {
  const rest = Object.keys(ALLOWED).reduce((t, allowed) => t.replace(new RegExp(`${allowed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`), ''), text);
  return /track[^/]*\.(gpx|json|zip|png|jpe?g)$/i.test(rest) || (!name && /\btrack(s|ed|er|ers|ing)?\b/i.test(rest));
};

/** A name in the code: one word, or several joined (my-tracks-marks, spoorsny-tracks), with no capital first. A space at either end, as in
 *  n + ' tracks', or a sentence's mark at the end says it is read. */
const isName = (text: string) => /^[^\sA-Z]\S*$/.test(text) && !/[.,!?]$/.test(text);

/** Where a string is a name in the code whatever it says. */
const CODE_ATTRIBUTES = /^(class|id|for|href|src|type|role|style|data-.*|aria-(describedby|labelledby|controls))$/;

interface Said { text: string; line: number; name: boolean }
interface Node { type: string; start: number; [key: string]: unknown }
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && typeof (v as Node).type === 'string';

/** The console is the developer's. */
const isLog = (n: Node) => n.type === 'CallExpression' && isNode(n.callee) && isNode(n.callee.object) && n.callee.object.name === 'console';

/** Every text and string in the file that may be read by a hiker, a template's with … where a value goes. */
function wordsOf(file: string, raw = readFileSync(file, 'utf8')): Said[] {
  const source = file.endsWith('.svelte') ? raw : `<script lang="ts">${raw}</script>`;
  const out: Said[] = [];
  const say = (raw: string, at: Node, spoken: boolean) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    out.push({ text, line: source.slice(0, at.start).split('\n').length, name: !spoken && isName(raw) });
  };
  // `spoken`: one word may well be read, as either side of n === 1 ? 'line' : 'lines' is.
  const walk = (n: Node, spoken = false): void => {
    if (isLog(n) || n.type === 'StyleSheet' || n.type === 'TSLiteralType' || n.type === 'Comment') return;
    if (n.type === 'Attribute' && CODE_ATTRIBUTES.test(n.name as string)) return;
    if (n.type === 'Text') say(n.data as string, n, true);
    else if (n.type === 'Literal' && typeof n.value === 'string') say(n.value, n, spoken);
    else if (n.type === 'TemplateLiteral') say((n.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join('…'), n, spoken);
    for (const [key, v] of Object.entries(n)) {
      // A module's path, and a key of an object, are names.
      if (key === 'source' || (key === 'key' && n.type === 'Property' && !n.computed)) continue;
      const side = n.type === 'ConditionalExpression' && key !== 'test';
      if (Array.isArray(v)) v.filter(isNode).forEach((x) => walk(x));
      else if (isNode(v)) walk(v, side);
    }
  };
  walk(parse(source, { modern: true, filename: file }) as unknown as Node);
  return out;
}

/** Every string of a Java file, its comments passed over. */
function javaStrings(source: string): Said[] {
  const tokens = /\/\*[\s\S]*?\*\/|\/\/.*|'(?:\\.|[^'\\])+'|"""([\s\S]*?)"""|"((?:\\.|[^"\\\n])*)"/g;
  return [...source.matchAll(tokens)].flatMap((m) => {
    const text = m[1] ?? m[2];
    return text ? [{ text: text.replace(/\s+/g, ' ').trim(), line: source.slice(0, m.index).split('\n').length, name: isName(text) }] : [];
  });
}

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((f) => join(SRC, f))
  .filter((f) => /\.(svelte|ts)$/.test(f) && !/(\.test|\.d|\bfixtures|\bfake-account)\.ts$/.test(f));

describe('the words a hiker reads', () => {
  it('say neither "My tracks" nor "Your hikes", in the comments either', () => {
    const found = files.flatMap((f) => (readFileSync(f, 'utf8').match(/My\s+tracks|Your\s+hikes/g) ?? []).map((m) => `${relative(SRC, f)}: ${m}`));
    expect(found).toEqual([]);
  });

  it('are found where they are joined to a number, end a sentence, or only begin as an allowed one does', () => {
    const flagged = (code: string) => wordsOf('seeded.ts', code).filter(({ text, name }) => saysTrack(text, name)).map(({ text }) => text);
    expect(flagged("const a = n + ' tracks';")).toEqual(['tracks']);
    expect(flagged("const a = 'tracks ' + n;")).toEqual(['tracks']);
    expect(flagged('const a = `${n} tracks`;')).toEqual(['… tracks']);
    for (const end of ['.', ',', '!', '?']) expect(flagged(`const a = 'track${end}';`)).toEqual([`track${end}`]);
    expect(flagged("const a = 'Jeep or farm trackers';")).toEqual(['Jeep or farm trackers']);
    expect(flagged("const a = ['my-tracks-marks', 'track', 'Jeep or farm track'];")).toEqual([]);
    expect(javaStrings('x = n + " tracks";').filter(({ text, name }) => saysTrack(text, name))).toHaveLength(1);
  });

  it('never call a walk or a route a track', () => {
    const found = files.flatMap((f) => wordsOf(f)
      .filter(({ text, name }) => saysTrack(text, name))
      .map(({ text, line }) => `${relative(SRC, f)}:${line}: ${text}`));
    expect(found).toEqual([]);
  });

  it('allow nothing that is no longer said', () => {
    const said = files.flatMap((f) => wordsOf(f).map(({ text }) => text));
    expect(Object.keys(ALLOWED).filter((allowed) => !said.some((text) => text.includes(allowed)))).toEqual([]);
  });

  // The app shows the server's refusals as they are; the emails are in the same code. The recorder's notifications
  // and problems are in the Android shell's.
  it.each([
    ['the server', '../../server/src/main/java', 500],
    ['the Android shell', '../android/app/src/main/java', 50]
  ])('are the same in what %s says', (_, dir, atLeast) => {
    const root = join(SRC, dir);
    const said = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.java'))
      .flatMap((f) => javaStrings(readFileSync(join(root, f), 'utf8')).map((s) => ({ ...s, f })));
    // Were the strings not found, nothing would be wrong with them.
    expect(said.length).toBeGreaterThan(atLeast);
    expect(said.filter(({ text, name }) => saysTrack(text, name)).map(({ f, line, text }) => `${f}:${line}: ${text}`)).toEqual([]);
  });

  it("are the same in the Android shell's own labels", () => {
    const main = join(SRC, '../android/app/src/main');
    const strings = [...readFileSync(join(main, 'res/values/strings.xml'), 'utf8').matchAll(/<string [^>]*>([^<]*)</g)];
    const labels = [...readFileSync(join(main, 'AndroidManifest.xml'), 'utf8').matchAll(/android:label="([^"]*)"/g)];
    const said = [...strings, ...labels].map((m) => m[1]);
    expect(said).toContain('Import into Spoorsny');
    expect(said.filter((text) => saysTrack(text, false))).toEqual([]);
  });
}, 60_000);
