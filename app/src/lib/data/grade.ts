export interface GradeSummary {
  /** The numeral or range: "3", "1/2", "3-4", or a lettered grade. */
  level: string | null;
  /** The run of quality stars the guide appends, kept separate from the level. */
  stars: string | null;
}

// A grade field from Mountain Meanders reads "<level><stars>: <prose>", and the
// prose runs long: 80 of the 152 graded routes exceed 24 characters, the worst
// 145. Only the level and stars are a grade; the rest is route description that
// belongs on the route page.
//
// The level is digits, optionally a range ("1/2", "3-4"), or one or two letters
// for the handful graded by letter. Bounded to two letters on purpose: an
// inferred (gradeSource 'prose') field can begin with an ordinary word, and
// matching that would present "Moderate" as if it were a grade.
const GRADE = /^\s*(\d+(?:\s*[/-]\s*\d+)?|[A-Za-z]{1,2})\s*(\*+)?(?=$|[\s:*])/;

export function summariseGrade(grade: string | null): GradeSummary {
  const match = grade?.match(GRADE);
  if (!match) return { level: null, stars: null };
  return {
    level: match[1].replace(/\s+/g, ''),
    stars: match[2] ?? null
  };
}

/** The guide's sentence after the level and stars ("official SAN parks path"), or null when there is none. */
export function gradeProse(grade: string | null): string | null {
  const match = grade?.match(GRADE);
  if (!grade || !match) return null;
  const rest = grade.slice(match[0].length).replace(/^[\s:*]+/, '').trim();
  return rest || null;
}

export interface GradeRange {
  lo: number;
  hi: number;
}

/** A scramble grade as a 1 to 5 range ("3" is 3 to 3, "1/2" is 1 to 2), or null when the grade is not one. */
export function scrambleRange(grade: string | null): GradeRange | null {
  const level = summariseGrade(grade).level;
  if (!level) return null;
  const parts = level.split(/[/-]/);
  if (parts.length > 2) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !(n >= 1 && n <= 5))) return null;
  return { lo: Math.min(...nums), hi: Math.max(...nums) };
}
