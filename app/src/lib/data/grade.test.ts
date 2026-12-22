import { describe, it, expect } from 'vitest';
import { summariseGrade, scrambleRange, gradeProse } from './grade';

describe('summariseGrade', () => {
  it('splits a numeral from its quality stars', () => {
    expect(summariseGrade('3 ***')).toEqual({ level: '3', stars: '***' });
  });

  it('drops the prose a grade field often trails', () => {
    // 80 of the 152 graded routes carry more than 24 characters here, up to 145.
    // The pin popup is an annotation, not the route page: it states the grade
    // and gets out of the way.
    expect(summariseGrade('5 ***: E grade rock climbing at minimum. DO NOT attempt without gear.')).toEqual(
      { level: '5', stars: '***' }
    );
    expect(summariseGrade('2 * NOT RECOMMENDED')).toEqual({ level: '2', stars: '*' });
  });

  it('reads stars that run straight on from the numeral', () => {
    expect(summariseGrade('5****')).toEqual({ level: '5', stars: '****' });
    expect(summariseGrade('1*:')).toEqual({ level: '1', stars: '*' });
  });

  it('keeps a range as one level', () => {
    expect(summariseGrade('1/2')).toEqual({ level: '1/2', stars: null });
    expect(summariseGrade('3-4')).toEqual({ level: '3-4', stars: null });
    expect(summariseGrade('4/5')).toEqual({ level: '4/5', stars: null });
  });

  it('accepts a lettered grade', () => {
    expect(summariseGrade('B')).toEqual({ level: 'B', stars: null });
  });

  it('reports nothing to show rather than an empty string', () => {
    expect(summariseGrade(null)).toEqual({ level: null, stars: null });
    expect(summariseGrade('')).toEqual({ level: null, stars: null });
    expect(summariseGrade('   ')).toEqual({ level: null, stars: null });
  });

  it('does not mistake a prose sentence for a grade', () => {
    // Nothing in today's data starts a grade with a word, but gradeSource
    // 'prose' means this field is inferred, so it can.
    expect(summariseGrade('Moderate scramble throughout')).toEqual({ level: null, stars: null });
  });
});

describe('scrambleRange', () => {
  it.each([
    ['3 ***', { lo: 3, hi: 3 }],
    ['1', { lo: 1, hi: 1 }],
    ['1/2 ***', { lo: 1, hi: 2 }],
    ['3-4', { lo: 3, hi: 4 }],
    ['4/5', { lo: 4, hi: 5 }],
    ['5* Not recommended. Sustained & severe bundu-bashing.', { lo: 5, hi: 5 }],
    ['4 **** mostly easy going but exposed in places', { lo: 4, hi: 4 }]
  ])('%s', (grade, want) => expect(scrambleRange(grade)).toEqual(want));

  it.each([[null], [''], ['B'], ['No scrambling'], ['0'], ['6'], ['Moderate'], ['2/7']])(
    '%s is not a scramble grade',
    (grade) => expect(scrambleRange(grade)).toBeNull()
  );

  it('orders a range written high to low', () => expect(scrambleRange('4/3')).toEqual({ lo: 3, hi: 4 }));
});

describe('gradeProse', () => {
  it("is the guide's sentence after the level and stars", () => {
    expect(gradeProse('1 **** official SAN parks path')).toBe('official SAN parks path');
    expect(gradeProse('5****: 3x D grade pitches')).toBe('3x D grade pitches');
  });
  it('is null when there is no sentence, or no grade to take off its front', () => {
    expect(gradeProse('3 ***')).toBeNull();
    expect(gradeProse(null)).toBeNull();
  });
});
