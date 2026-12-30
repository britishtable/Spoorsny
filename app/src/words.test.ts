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

/** Strings that say track and are right to, each with why. */
const ALLOWED: Record<string, string> = {
  'Jeep or farm track': 'a road on the ground, as OpenStreetMap maps it',
  'Farm gates and stiles on paths and tracks, outside town.': 'roads on the ground',
  'Follows paths and tracks mapped in OpenStreetMap': 'roads on the ground',
  'Spoorsny track …': 'the name inside an exported GPX file, whose contents stay as they are',
  'Upload the track file first.': "the server's own answer, compared with and never shown"
};

/** A name in the code: one word, or several joined (my-tracks-marks, /api/v1/tracks/{id}), with no capital first. */
const isName = (text: string) => /^[^\sA-Z]\S*$/.test(text);

/** Where a string is a name in the code whatever it says. */
const CODE_ATTRIBUTES = /^(class|id|for|href|src|type|role|style|data-.*|aria-(describedby|labelledby|controls))$/;

interface Said { text: string; line: number; name: boolean }
interface Node { type: string; start: number; [key: string]: unknown }
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && typeof (v as Node).type === 'string';

/** The console is the developer's. */
const isLog = (n: Node) => n.type === 'CallExpression' && isNode(n.callee) && isNode(n.callee.object) && n.callee.object.name === 'console';

/** Every text and string in the file that may be read by a hiker, a template's with … where a value goes. */
function wordsOf(file: string): Said[] {
  const raw = readFileSync(file, 'utf8');
  const source = file.endsWith('.svelte') ? raw : `<script lang="ts">${raw}</script>`;
  const out: Said[] = [];
  const say = (raw: string, at: Node, spoken: boolean) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    out.push({ text, line: source.slice(0, at.start).split('\n').length, name: !spoken && isName(text) });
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

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((f) => join(SRC, f))
  .filter((f) => /\.(svelte|ts)$/.test(f) && !/(\.test|\.d|\bfixtures)\.ts$/.test(f));

describe('the words a hiker reads', () => {
  it('say neither "My tracks" nor "Your hikes", in the comments either', () => {
    const found = files.flatMap((f) => (readFileSync(f, 'utf8').match(/My\s+tracks|Your\s+hikes/g) ?? []).map((m) => `${relative(SRC, f)}: ${m}`));
    expect(found).toEqual([]);
  });

  it('never call a walk or a route a track', () => {
    const found = files.flatMap((f) => wordsOf(f)
      .filter(({ text, name }) => !name && /\btracks?\b/i.test(text) && !(text in ALLOWED))
      .map(({ text, line }) => `${relative(SRC, f)}:${line}: ${text}`));
    expect(found).toEqual([]);
  });

  it('allow nothing that is no longer said', () => {
    const said = new Set(files.flatMap((f) => wordsOf(f).map(({ text }) => text)));
    expect(Object.keys(ALLOWED).filter((text) => !said.has(text))).toEqual([]);
  });
}, 60_000);
