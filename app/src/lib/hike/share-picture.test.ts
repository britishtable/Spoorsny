import { describe, expect, it } from 'vitest';
import { withSummary, measuredSummary } from '../library/figures';
import { walkOf } from '../library/seed-fixtures';
import { trackOf } from '../library/fixtures';
import { cutTo } from '../tracks/part';
import { iso, min, point, trimmed, twelve } from './fixtures/twelve';
import { cutOf, pictureOf } from './share-picture';
import { configureSession, signIn } from '../account/session';
import { BASE, fakeAccount, memoryStorage } from '../sync/fake-account';
import { buildSummary } from './summary';
import { summaryNow } from './summary-view';

const part = { from: min(2), to: min(7), movedAt: 1 };
const whole = withSummary(
  walkOf({ id: 'h1', startedAt: iso(min(0)), finishedAt: iso(min(11)) }, trackOf({ id: 'h1', segments: twelve().segments })),
  buildSummary({ plan: null, track: twelve(), passes: [], startedAt: min(0), finishedAt: min(11), hideEnds: false })
);

describe('the picture of a hike with a part of its recording', () => {
  it('a picture draws nothing outside the part', () => {
    const h = trimmed(whole, part);
    const lats = (shape: [number, number][][]) => shape.flat().map((p) => p[1]);
    const inside = (lat: number) => lat >= point(2)[1] - 1e-5 && lat <= point(7)[1] + 1e-5;
    // Given what it came to before the ends were moved, there is no line to draw, and the time is the hike's.
    const stale = pictureOf(h, measuredSummary(h)!, null);
    expect(stale).toMatchObject({ shape: [], time: '5 min' });
    const track = { ...cutTo(twelve(), part), startedAt: min(2), endedAt: min(7) };
    const drawn = pictureOf(h, summaryNow(h, track)!, null);
    expect(lats(drawn.shape).length).toBeGreaterThan(1);
    expect(lats(drawn.shape).every(inside)).toBe(true);
  });

  it("the account's line is not asked for until the account has the marks", async () => {
    const server = fakeAccount();
    configureSession({ storage: memoryStorage(), fetch: server.fetch, baseUrl: BASE });
    await signIn('a@example.com', 'a-long-password');
    const h = { ...trimmed(whole, part), hideEnds: true, pending: false };
    expect(await cutOf({ ...h, line: { ...h.line!, partWaiting: true } })).toBe('not-sent');
    expect(server.log.some((l) => l.includes('without-ends'))).toBe(false);
  });
});
