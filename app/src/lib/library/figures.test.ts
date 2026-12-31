import { describe, expect, it } from 'vitest';
import type { MeasuredSummary } from '$lib/hike/summary';
import { figuresOf, measuredSummary, withSummary } from './figures';
import { trackOf } from './fixtures';
import { walkOf } from './seed-fixtures';

const summary = (actual: Partial<MeasuredSummary['actual']> = {}): MeasuredSummary => ({
  version: 1, planned: null, pace: 1, passed: [], shape: [], routeLine: null, profile: null,
  actual: { distanceM: 5000, ascentM: 300, elapsedS: 9000, movingS: 8000, stoppedS: 1000, terrain: 103, ...actual }
});

describe('a hike\u2019s figures', () => {
  it("a hike's figures are its own, whatever its summary once said", () => {
    // As a build before the move, or a file, may still have it: figures inside the summary.
    const h = { ...walkOf({ id: 'h' }, trackOf({ measuredOn: 203 })), summary: summary() };
    expect(figuresOf(h)).toEqual({ distanceM: 924, ascentM: 20, movingS: 7200, mark: 203 });
    expect(measuredSummary(h)!.actual).toEqual({ distanceM: 924, ascentM: 20, movingS: 7200, terrain: 203, elapsedS: 9000, stoppedS: 1000 });
  });

  it('a hike with none says so', () => {
    expect(figuresOf(walkOf())).toEqual({ distanceM: null, ascentM: null, movingS: null, mark: undefined });
    expect(measuredSummary(walkOf())).toBeNull();
  });

  it('a summary is kept without them, and gives them where they are measured as well or the hike has none', () => {
    const kept = withSummary(walkOf(), summary());
    expect(kept.summary!.actual).toEqual({ elapsedS: 9000, stoppedS: 1000 });
    expect(figuresOf(kept)).toEqual({ distanceM: 5000, ascentM: 300, movingS: 8000, mark: 103 });
    // Measured on nothing known, over one that is.
    expect(figuresOf(withSummary(kept, summary({ distanceM: 1, terrain: undefined }))).distanceM).toBe(5000);
    // A summary with no line to measure takes nothing away.
    expect(figuresOf(withSummary(kept, summary({ distanceM: null, ascentM: null, movingS: null, terrain: 999 }))).distanceM).toBe(5000);
  });
});
