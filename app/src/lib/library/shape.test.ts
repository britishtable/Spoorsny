import { describe, expect, it } from 'vitest';
import { shapePath } from './shape';

type Line = [number, number][][];

/** The path's points, run by run. */
const runs = (path: string | null) =>
  path!.split('M').slice(1).map((run) => run.split('L').map((p) => p.split(' ').map(Number)));
const points = (path: string | null) => runs(path).flat();

/** A winding walk of `n` points: bends within bends, down to the wander of a GPS. */
const winding = (n: number): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    const bends = [1, 3, 7, 17, 41, 97].reduce((sum, k) => sum + Math.sin(k * t + k) / k, 0);
    return [18.4 + i / n / 10, -34 + bends / 40];
  });

describe('shapePath', () => {
  it('draws two points as one line', () => {
    expect(shapePath([[[18.4, -34.0], [18.5, -34.1]]])).toMatch(/^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/);
  });

  it('draws nothing under two points', () => {
    expect(shapePath([])).toBeNull();
    expect(shapePath([[]])).toBeNull();
    expect(shapePath([[[18.4, -34.0]]])).toBeNull();
    expect(shapePath([[[18.4, -34.0]], [[18.5, -34.1]]])).toBeNull();
  });

  it('has north up and east right', () => {
    const [[from, to]] = runs(shapePath([[[18.4, -34.1], [18.5, -34.0]]]));
    expect(to[0]).toBeGreaterThan(from[0]);
    expect(to[1]).toBeLessThan(from[1]);
  });

  it('fills the box to its margin the long way, and is centred the other', () => {
    expect(shapePath([[[18.4, -34.0], [18.5, -34.0]]])).toBe('M5 27L49 27');
    expect(shapePath([[[18.4, -34.1], [18.4, -34.0]]], 100)).toBe('M50 95L50 5');
  });

  it('keeps the aspect: a degree east is shorter than a degree north this far south', () => {
    const [[a, b, c]] = runs(shapePath([[[18.4, -34.0], [18.4, -33.9], [18.5, -33.9]]]));
    const north = a[1] - b[1];
    const east = c[0] - b[0];
    expect(north).toBeCloseTo(44, 1);
    expect(east / north).toBeCloseTo(Math.cos((33.95 * Math.PI) / 180), 1);
  });

  it('never has more than its points, however long the walk', () => {
    for (const n of [41, 5_000, 60_000]) {
      const path = shapePath([winding(n)]);
      expect((path!.match(/L/g) ?? []).length).toBeLessThanOrEqual(39);
      expect(points(path).length).toBeGreaterThan(25);
    }
    expect(points(shapePath([winding(5_000)], 54, 12)).length).toBeLessThanOrEqual(12);
  });

  it('keeps a corner of the walk, and leaves out what cannot be seen', () => {
    const out = Array.from({ length: 500 }, (_, i): [number, number] => [18.4 + i / 5000, -34]);
    const up = Array.from({ length: 500 }, (_, i): [number, number] => [18.4998, -34 + i / 5000]);
    expect(points(shapePath([[...out, ...up]]))).toHaveLength(3);
  });

  it('draws each stretch on its own, never across a gap', () => {
    const line: Line = [[[18.4, -34], [18.42, -34]], [[18.45, -34.02]], [[18.46, -34.05], [18.5, -34.05]]];
    expect(runs(shapePath(line)).map((r) => r.length)).toEqual([2, 2]);
  });

  it('with more stretches than it has points for, draws the longest', () => {
    // Thirty scraps at the start, then the walk itself.
    const scraps = Array.from({ length: 30 }, (_, i): [number, number][] => [[18.4 + i / 1e5, -34], [18.400005 + i / 1e5, -34]]);
    const path = shapePath([...scraps, [[18.4, -34], [18.5, -34.1]]]);
    expect(points(path).length).toBeLessThanOrEqual(40);
    const xs = points(path).map((p) => p[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(30);
  });

  it('draws a walk that never moved as a dot in the middle', () => {
    expect(shapePath([[[18.4, -34], [18.4, -34]]])).toBe('M27 27L27 27');
  });
});
