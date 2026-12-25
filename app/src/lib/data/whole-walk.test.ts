import { describe, expect, it } from 'vitest';
import { wholeWalk } from './whole-walk';

describe('wholeWalk', () => {
  const line = { distanceM: 2700, ascentM: 300, descentM: 40 };
  it('is the line itself for any walk that is not there and back', () => {
    for (const shape of [undefined, 'loop', 'one-way'] as const) expect(wholeWalk(line, shape)).toEqual(line);
  });
  it('is the line twice, up and down what each way climbs and drops', () => {
    expect(wholeWalk(line, 'out-and-back')).toEqual({ distanceM: 5400, ascentM: 340, descentM: 340 });
  });
  it('gives no climb where either way of it was not measured', () => {
    expect(wholeWalk({ distanceM: 2700, ascentM: null, descentM: null }, 'out-and-back')).toEqual({ distanceM: 5400, ascentM: null, descentM: null });
    expect(wholeWalk({ distanceM: 2700, ascentM: 300 }, 'out-and-back')).toEqual({ distanceM: 5400, ascentM: null, descentM: null });
  });
});
