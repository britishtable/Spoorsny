import data from '../content/questions.json';
import type { Content, Question, RegionLines, RouteInfo } from '../content/types';
import { dayNumber, roundIndex, unpack, type P } from '../engine/rules';

export const content = data as unknown as Content;
const byId = new Map(content.questions.map((q) => [q.id, q]));
export const question = (id: string): Question => byId.get(id)!;
export const regionLabel = (id: string) => content.regions.find((r) => r.id === id)?.label ?? id;

export const today = dayNumber();
export const dailyRound = (day: number): Question[] => content.daily[roundIndex(day, content.daily.length)].map(question);

/** "Anywhere" mixes every region's practice, still easy first. */
export const ANYWHERE = 'anywhere';
const mixed = Object.values(content.practice).flat().map(question)
  .sort((a, b) => a.level - b.level || (a.id.slice(-4) < b.id.slice(-4) ? -1 : 1)).map((q) => q.id);
export const practiceIds = (region: string): string[] => (region === ANYWHERE ? mixed : content.practice[region] ?? []);

export type Line = RouteInfo & { path: P[] };
const files = new Map<string, Promise<RegionLines>>();
/** A region's lines, fetched once. A failed fetch is forgotten, so trying again can work. */
function regionLines(region: string): Promise<RegionLines> {
  let f = files.get(region);
  if (!f) {
    f = fetch(`${import.meta.env.BASE_URL}lines/${region}.json`).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.json(); });
    f.catch(() => files.delete(region));
    files.set(region, f);
  }
  return f;
}
export async function linesOf(q: Question): Promise<Line[]> {
  const all = await regionLines(q.region);
  return q.routes.map((id) => { const { line, ...info } = all[id]; return { ...info, path: unpack(line) }; });
}

/** The route's own page. The site forwards an id to the readable address where there is one. */
export const pageOf = (r: RouteInfo) => `https://spoorsny.app/route/${encodeURIComponent(r.page)}`;
