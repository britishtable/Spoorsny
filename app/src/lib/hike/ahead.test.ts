import { describe, expect, it } from 'vitest';
import type { Point3 } from '../map/profile';
import type { Fix } from '../position/source';
import type { HikePlan } from './plan';
import { stepProgress, type HikeProgress } from './progress';
import {
  aheadItems,
  freeItems,
  nearby,
  nextAhead,
  stepNotices,
  type Candidate,
  type Notice,
  type NoticeState
} from './ahead';

const LON = 18.4;
const LAT = -34;
const M_PER_DEG = (6371000 * Math.PI) / 180;
const at = (north: number, east = 0): [number, number] => [
  LON + east / (M_PER_DEG * Math.cos((LAT * Math.PI) / 180)),
  LAT + north / M_PER_DEG
];
const line: Point3[] = [at(0), at(2000)];
const plan: HikePlan = {
  source: 'route',
  routeIds: [],
  label: 'Test',
  shape: 'out-and-back',
  coords: line,
  regionId: 'cape'
};
const place = (name: string, north: number, east = 20, kind = 'viewpoint', own = false): Candidate => {
  const [lon, lat] = at(north, east);
  return { id: `${name}@${north}`, name, kind, own, lon, lat };
};
const own = (north: number, name = 'Breakfast Rock') => place(name, north, 20, 'viewpoint', true);
const fix = (north: number): Fix => {
  const [lon, lat] = at(north);
  return { lon, lat, accuracy: 10, at: 0 };
};

const fresh = (): NoticeState => ({ shownIds: [], lastNoticeAtWalkedM: null, passed: [] });
/** Walks the fixes one by one, saving and restoring both states each time as a reload would. */
function hike(candidates: Candidate[]) {
  const items = aheadItems(line, candidates);
  let progress: HikeProgress | null = null;
  let state = fresh();
  const go = (north: number, now = 0, burst = false): Notice | null => {
    const prev: HikeProgress | null = progress && JSON.parse(JSON.stringify(progress));
    progress = stepProgress(prev, fix(north), plan, now);
    const out = stepNotices(JSON.parse(JSON.stringify(state)), items, prev, progress, now, { burst });
    state = out.state;
    return out.notice;
  };
  return { go, items, state: () => state, progress: () => progress! };
}

describe('aheadItems', () => {
  it('keeps only what is within 60 m, in the order met', () => {
    const items = aheadItems(line, [place('Far', 300, 90), place('B', 900, 40), place('A', 400, -40)]);
    expect(items.map((i) => [i.name, i.side])).toEqual([
      ['A', 'left'],
      ['B', 'right']
    ]);
    expect(Math.abs(items[1].alongM - 900)).toBeLessThan(3);
    expect(Math.abs(items[1].offM - 40)).toBeLessThan(3);
  });

  it('keeps one of the same name within 30 m, the own one first', () => {
    const items = aheadItems(line, [place('Cave', 500, 10, 'cave'), place('cave', 520, 20, 'cave', true), place('Cave', 700)]);
    expect(items.map((i) => i.id)).toEqual(['cave@520', 'Cave@700']);
  });
});

describe('nextAhead', () => {
  it('lists what is to come, turned round with sides swapped on the way back', () => {
    const h = hike([place('A', 400), place('B', 900)]);
    h.go(0);
    expect(nextAhead(h.items, h.progress()).map((n) => [n.item.name, n.item.side])).toEqual([
      ['A', 'right'],
      ['B', 'right']
    ]);
    h.go(1980);
    const back = nextAhead(h.items, h.progress());
    expect(back.map((n) => [n.item.name, n.item.side])).toEqual([
      ['B', 'left'],
      ['A', 'left']
    ]);
    expect(Math.abs(back[0].inM - 1080)).toBeLessThan(3);
    expect(nextAhead(h.items, h.progress(), 1)).toHaveLength(1);
  });
});

describe('stepNotices', () => {
  it('says what is close, then that it was passed, for 30 s', () => {
    const h = hike([own(1000)]);
    h.go(0);
    expect(h.go(800)).toBeNull();
    expect(h.go(880)).toMatchObject({ kind: 'close', text: 'Breakfast Rock, 120 m ahead, on your right' });
    expect(h.go(920)).toBeNull();
    expect(h.go(1020, 5000)).toMatchObject({
      kind: 'passed',
      text: 'Passed Breakfast Rock · Read about it',
      until: 35000
    });
    expect(h.state().passed).toMatchObject([{ id: 'Breakfast Rock@1000', name: 'Breakfast Rock', kind: 'viewpoint', at: 5000 }]);
  });

  it('gives a close notice on the way back with the side swapped', () => {
    const h = hike([own(1000)]);
    h.go(1950);
    h.go(1980);
    expect(h.go(1120)).toMatchObject({ kind: 'close', text: 'Breakfast Rock, 120 m ahead, on your left' });
    expect(h.go(900)).toMatchObject({ kind: 'passed', item: { side: 'left' } });
  });

  it('gives only the own landmark a notice when a viewpoint is 200 m short of it', () => {
    const h = hike([place('View', 800), own(1000)]);
    h.go(0);
    expect(h.go(680)).toBeNull();
    expect(h.go(850)).toBeNull(); // never announced, so passing it says nothing
    expect(h.state().passed.map((p) => p.name)).toEqual(['View']);
    expect(h.go(880)).toMatchObject({ kind: 'close', item: { name: 'Breakfast Rock' } });
    expect(h.state().shownIds).toEqual(['Breakfast Rock@1000']);
  });

  it('gives at most one close notice per 500 m walked', () => {
    const h = hike([place('A', 400), place('B', 700), place('C', 1200)]);
    h.go(0);
    expect(h.go(300)).toMatchObject({ kind: 'close', item: { name: 'A' } });
    h.go(450);
    expect(h.go(600)).toBeNull();
    h.go(750);
    expect(h.go(1100)).toMatchObject({ kind: 'close', item: { name: 'C' } });
  });

  it('after a burst, names what was passed while the screen was off, once', () => {
    const h = hike([
      own(600),
      place('Fork', 700, 0, 'junction'),
      place('Gate', 800, 0, 'gate'),
      place('Waterfall', 900, 20, 'waterfall'),
      place('Peak', 1300, 20, 'peak')
    ]);
    h.go(0);
    expect(h.go(1200, 9000, true)).toMatchObject({
      kind: 'passed-while-off',
      text: 'Passed while your screen was off: Breakfast Rock, Waterfall'
    });
    expect(h.state().passed.map((p) => p.name)).toEqual(['Breakfast Rock', 'Fork', 'Gate', 'Waterfall']);
    expect(h.state().shownIds).toEqual([]);
  });

  it('says nothing when a burst only passed junctions and gates', () => {
    const h = hike([place('Fork', 700, 0, 'junction'), place('Gate', 800, 0, 'gate')]);
    h.go(0);
    expect(h.go(1200, 9000, true)).toBeNull();
    expect(h.state().passed).toHaveLength(2);
  });

  it('gives passed-while-off sides as the hiker now meets them', () => {
    const h = hike([own(600)]);
    h.go(1950);
    h.go(1980);
    expect(h.go(300, 0, true)).toMatchObject({ kind: 'passed-while-off', items: [{ side: 'left' }] });
  });

  it('counts what is at the far end, reached after the turn', () => {
    const h = hike([own(600), place('End', 1995, 20, 'peak')]);
    h.go(0);
    h.go(1980);
    h.go(2000);
    expect(h.state().passed.map((p) => p.name)).toEqual(['Breakfast Rock', 'End']);
  });

  it('covers both legs when the turn came while the screen was off', () => {
    const items = aheadItems(line, [own(600), place('Top', 1700, 20, 'peak')]);
    const prev = stepProgress(stepProgress(null, fix(0), plan, 0), fix(300), plan, 0);
    // The batched fixes all go through stepProgress; the notices see only where they ended.
    const next = [1980, 1400, 500].reduce((p, m) => stepProgress(p, fix(m), plan, 0), prev);
    const { notice, state } = stepNotices(fresh(), items, prev, next, 0, { burst: true });
    expect(notice).toMatchObject({ text: 'Passed while your screen was off: Breakfast Rock, Top' });
    expect(state.passed).toHaveLength(2);
  });

  it('never repeats a notice after a reload', () => {
    const items = aheadItems(line, [own(1000)]);
    const next = stepProgress(stepProgress(null, fix(0), plan, 0), fix(880), plan, 0);
    const state = { ...fresh(), shownIds: ['Breakfast Rock@1000'] };
    expect(stepNotices(state, items, next, next, 0, { burst: false }).notice).toBeNull();
  });
});

describe('a loop whose way round is not yet known', () => {
  it('has nothing ahead and gives no notice: what is ahead depends on the way round', () => {
    const items = aheadItems(line, [place('Bench', 100)]);
    const settling = { ...stepProgress(null, fix(0), plan, 0), alongM: 0, netM: 10 } as HikeProgress;
    expect(nextAhead(items, settling)).toEqual([]);
    expect(stepNotices(fresh(), items, settling, settling, 0, { burst: false }).notice).toBeNull();
  });
});

describe('a free walk', () => {
  it('keeps every landmark, and gives the nearest few with how far and which way', () => {
    const items = freeItems([place('Far', 3000, 0), place('Bench', 100, 0), place('Cave', 0, 400), place('Peak', -500, 0)]);
    expect(items).toHaveLength(4);
    const near = nearby(items, at(0), 3, 2000);
    expect(near.map((n) => [n.item.name, Math.round(n.metres / 10) * 10, n.bearing])).toEqual([
      ['Bench', 100, 'N'],
      ['Cave', 400, 'E'],
      ['Peak', 500, 'S']
    ]);
  });
});

