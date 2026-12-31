import type { MeasuredSummary } from '../hike/summary';
import type { OldHike } from '../library/move';
import type { JournalPlan, Review, RouteNotes } from '../data/types';

/** A plan whose legs are absent, null (as a server or an export of one may write them) or ids. */
export function isPlan(x: unknown): x is JournalPlan {
  if (typeof x !== 'object' || x === null) return false;
  const p = x as Record<string, unknown>;
  const optionalId = (v: unknown) => v === undefined || v === null || typeof v === 'string';
  return (
    typeof p.reversed === 'boolean' &&
    optionalId(p.approach) && optionalId(p.main) && optionalId(p.exit)
  );
}

/** The plan as the app stores it: absent legs omitted, never null or empty. */
export function cleanPlan(p: { approach?: string | null; main?: string | null; exit?: string | null; reversed: boolean }): JournalPlan {
  const plan: JournalPlan = { reversed: p.reversed };
  if (p.approach) plan.approach = p.approach;
  if (p.main) plan.main = p.main;
  if (p.exit) plan.exit = p.exit;
  return plan;
}

/** The review as the app stores it: absent answers omitted, never null (the server may write them so). */
export function cleanReview(r: { [K in keyof Review]?: Review[K] | null }): Review {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (v !== null && v !== undefined) out[k] = v;
  return out as Review;
}

/**
 * Turns old one-per-route journal entries into hikes plus route notes.
 * Pure and lenient: legacy rows may lack fields, so each is read defensively.
 * A done entry's plan goes to both the hike (which way it went) and the
 * route notes (the user's saved plan).
 */
export function convertJournal(
  entries: unknown[],
  now: string,
  newId: () => string
): { hikes: OldHike[]; routeNotes: RouteNotes[] } {
  const hikes: OldHike[] = [];
  const routeNotes: RouteNotes[] = [];
  for (const raw of entries) {
    if (typeof raw !== 'object' || raw === null) continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.routeId !== 'string' || e.routeId === '') continue;
    const routeId = e.routeId;
    const date = typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : null;
    const notes = typeof e.notes === 'string' ? e.notes : '';
    const plan = isPlan(e.plan) ? cleanPlan(e.plan) : undefined;

    if (e.done) {
      const hike: OldHike = {
        id: newId(), routeId, title: '', description: '', hideEnds: true, trackId: null,
        date, notes: '',
        // Old hikes stay private: only hikes made from now on take the account's default.
        visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
        startedAt: null, finishedAt: null, updatedAt: now,
        deleted: false, owner: null, pending: true
      };
      if (plan) hike.plan = { ...plan };
      hikes.push(hike);
    }
    if (notes !== '' || plan) {
      const rn: RouteNotes = { routeId, notes, updatedAt: now };
      if (plan) rn.plan = { ...plan };
      routeNotes.push(rn);
    }
  }
  return { hikes, routeNotes };
}

/** A summary this build reads, from a file or the server; anything else is left off. */
export function asSummary(x: unknown): MeasuredSummary | undefined {
  return typeof x === 'object' && x !== null && (x as { version?: unknown }).version === 1
    ? (x as MeasuredSummary) : undefined;
}
