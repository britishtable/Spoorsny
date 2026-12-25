import { test, expect } from '@playwright/test';
import { JPEG, ME, SAM, listed, ownHike, signedIn, type Handler } from './friends-fixtures';

const HIKE = '00000000-0000-4000-8000-0000000000a1';
const person = { ...ME, mutualFriends: 0, relation: 'NONE' };
const sharedHike = (over: Record<string, unknown> = {}) => ({
  ...listed(HIKE, 'Platteklip in the wind'), description: '', review: null, line: null, bbox: null, photos: [], mine: false, endsHidden: false, ...over
});

/** Sam's hike, with a server that remembers what is said on it. */
function sams(refuse = false): { handler: Handler; said: { reacted: boolean; comments: Record<string, unknown>[] } } {
  const said = { reacted: false, comments: [] as Record<string, unknown>[] };
  const handler: Handler = ({ method, path, body }) => {
    if (path === '/api/v1/friends') return { json: { friends: [SAM], incoming: [], outgoing: [] } };
    if (path === '/api/v1/friends/hikes') {
      return { json: { hikes: [listed(HIKE, 'Platteklip in the wind', { reactionCount: Number(said.reacted), commentCount: said.comments.length, reacted: said.reacted })], next: null } };
    }
    if (path === `/api/v1/hikes/${HIKE}/shared`) return { json: sharedHike() };
    if (refuse && method !== 'GET' && path.startsWith(`/api/v1/hikes/${HIKE}/`)) return { status: 403, json: { detail: 'Only friends can do that.' } };
    if (path === `/api/v1/hikes/${HIKE}/reactions`) return { json: { count: Number(said.reacted), mine: said.reacted, people: [] } };
    if (path === `/api/v1/hikes/${HIKE}/reaction`) { said.reacted = method === 'PUT'; return { status: 204 }; }
    if (path === `/api/v1/hikes/${HIKE}/comments`) {
      if (method === 'GET') return { json: said.comments };
      const made = { id: '00000000-0000-4000-8000-0000000000c1', person, body: (body as { body: string }).body, date: '2026-07-14', edited: false, mine: true, canDelete: true, hidden: false };
      said.comments.push(made);
      return { status: 201, json: made };
    }
    return undefined;
  };
  return { handler, said };
}

test.describe('Well done and comments', () => {
  test("well done on a friend's hike, then a comment, both shown", { tag: '@core' }, async ({ page }) => {
    const { handler, said } = sams();
    await signedIn(page, handler);
    await page.goto(`friends/hike?id=${HIKE}`);
    const button = page.getByRole('button', { name: 'Well done' });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('You said well done')).toBeVisible();

    const box = page.getByRole('textbox', { name: 'Write a comment' });
    await box.fill('Lovely day for it');
    await page.getByRole('button', { name: 'Send' }).click();
    const comment = page.getByRole('list', { name: 'Comments' }).getByRole('listitem');
    await expect(comment).toContainText(ME.displayName);
    await expect(comment).toContainText('Lovely day for it');
    await expect(comment).toContainText('14 July 2026');
    await expect(box).toHaveValue('');
    expect(said.reacted).toBe(true);
    expect(said.comments).toHaveLength(1);

    // The list counts them.
    await page.goto('friends?tab=hikes');
    await expect(page.getByRole('link', { name: /Platteklip in the wind/ })).toContainText('1 well done · 1 comment');
  });

  test('your own hike is there to open after its news was seen, as your friends see it', { tag: '@core' }, async ({ page }) => {
    let seen = false;
    const answers: string[] = [];
    await signedIn(page, ({ method, path, query, body }) => {
      if (path === '/api/v1/friends') return { json: { friends: [SAM], incoming: [], outgoing: [] } };
      if (path === '/api/v1/hikes') return { json: { hikes: [ownHike(HIKE, 'Platteklip in the wind')], next: 1, hasMore: false } };
      if (path === '/api/v1/activity/hikes') {
        return { json: [{ hikeId: HIKE, title: 'Platteklip in the wind', routeId: null, shared: true, reactionCount: 1, commentCount: 1 + answers.length,
          newReactions: seen ? 0 : 1, newComments: 0, people: [SAM] }] };
      }
      if (path === `/api/v1/hikes/${HIKE}/activity/seen`) { seen = true; return { status: 204 }; }
      if (path === `/api/v1/hikes/${HIKE}/shared` && query.get('asFriends') === 'true') return { json: sharedHike({ person, mine: true, endsHidden: true }) };
      if (path === `/api/v1/hikes/${HIKE}/reactions`) return { json: { count: 1, mine: false, people: [SAM] } };
      if (path === `/api/v1/hikes/${HIKE}/comments`) {
        if (method === 'POST') answers.push((body as { body: string }).body);
        const words = [{ id: 'c1', person: SAM, body: 'Windy up there?', mine: false }, ...answers.map((b, i) => ({ id: `m${i}`, person, body: b, mine: true }))]
          .map((c) => ({ ...c, date: '2026-07-14', edited: false, canDelete: true, hidden: false }));
        return method === 'POST' ? { status: 201, json: words.at(-1) } : { json: words };
      }
      return undefined;
    });
    await page.goto('friends?tab=hikes');
    await page.getByRole('list', { name: 'New on your hikes' }).getByRole('link', { name: 'Sam said well done on Platteklip in the wind' }).click();
    await expect(page.getByText('Your hike, as your friends see it.')).toBeVisible();
    await expect(page.getByText('Shared with Friends.')).toBeVisible();
    await expect(page.getByText('Where the track starts and ends is left off, and the figures are for the part shown.')).toBeVisible();
    await expect.poll(() => seen).toBe(true);

    // Seen, and still listed; from there the hike opens again, and can be answered on.
    await page.goto('friends?tab=hikes');
    await expect(page.getByRole('list', { name: 'New on your hikes' })).toHaveCount(0);
    const kept = page.getByRole('list', { name: 'Seen on your hikes' }).getByRole('link');
    await expect(kept).toContainText('1 well done · 1 comment');
    await kept.click();
    await expect(page.getByText('Windy up there?')).toBeVisible();
    await page.getByRole('textbox', { name: 'Write a comment' }).fill('Very');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('list', { name: 'Comments' }).getByRole('listitem')).toHaveCount(2);

    // The hike's own page leads there too, with the counts.
    await page.getByRole('link', { name: 'Your own page' }).click();
    await expect(page.getByRole('link', { name: /^Shared with Friends · 1 well done · \d comments?$/ })).toHaveAttribute('href', new RegExp(`friends/hike\\?id=${HIKE}$`));
  });

  test("someone commenting after you on a friend's hike is news that leads there, and stays listed once read", { tag: '@core' }, async ({ page }) => {
    const met = { ...SAM, id: '00000000-0000-4000-8000-0000000000d9', displayName: 'Zola Khumalo', initials: 'ZK', relation: 'NONE' };
    let seen = false;
    await signedIn(page, ({ path }) => {
      if (path === '/api/v1/friends') return { json: { friends: [SAM], incoming: [], outgoing: [] } };
      if (path === '/api/v1/activity/friends') {
        return { json: { accepted: [], answers: [{ hikeId: HIKE, title: 'Platteklip in the wind', routeId: null, owner: SAM, commentCount: 2, newPeople: seen ? 0 : 2, people: [met, SAM] }] } };
      }
      if (path === `/api/v1/hikes/${HIKE}/activity/seen`) { seen = true; return { status: 204 }; }
      if (path === `/api/v1/hikes/${HIKE}/shared`) return { json: sharedHike() };
      if (path === `/api/v1/hikes/${HIKE}/comments`) {
        return { json: [{ id: 'c1', person, body: 'Windy up there?', mine: true }, { id: 'c2', person: SAM, body: 'Very', mine: false }, { id: 'c3', person: met, body: 'Brave', mine: false }]
          .map((c) => ({ ...c, date: '2026-07-14', edited: false, canDelete: c.mine, hidden: false })) };
      }
      return undefined;
    });
    await page.goto('friends?tab=people');
    await page.getByRole('tab', { name: 'Hikes, news on 1 hike' }).click();
    const fresh = page.getByRole('list', { name: 'New on hikes you commented on' }).getByRole('link');
    await expect(fresh).toContainText('Zola and Sam commented after you on Platteklip in the wind');
    await expect(fresh).toContainText("Sam's hike");
    expect(seen).toBe(false);
    await fresh.click();
    await expect(page.getByText('Brave')).toBeVisible();
    await expect.poll(() => seen).toBe(true);

    await page.goto('friends?tab=hikes');
    const kept = page.getByRole('list', { name: 'Seen on hikes you commented on' }).getByRole('link');
    await expect(kept).toContainText("Sam's hike · 2 comments after yours");
    await expect(kept).toHaveAttribute('href', new RegExp(`friends/hike\\?id=${HIKE}$`));
    await expect(page.getByRole('list', { name: 'New on hikes you commented on' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Hikes', exact: true })).toBeVisible();
  });

  test('a hike of your own that is not shared says so, and can be shared there', { tag: '@core' }, async ({ page }) => {
    let visibility = 'PRIVATE';
    await signedIn(page, ({ method, path, body }) => {
      if (path === '/api/v1/hikes') return { json: { hikes: [ownHike(HIKE, 'Platteklip in the wind', { visibility })], next: 1, hasMore: false } };
      if (path === `/api/v1/hikes/${HIKE}` && method === 'PUT') {
        const sent = body as { visibility: string };
        visibility = sent.visibility;
        return { json: { ...ownHike(HIKE, 'Platteklip in the wind'), ...sent } };
      }
      if (path === `/api/v1/hikes/${HIKE}/shared` && visibility !== 'PRIVATE') return { json: sharedHike({ person, mine: true }) };
      return undefined;
    });
    await page.goto(`friends/hike?id=${HIKE}`);
    await expect(page.getByText('Only you can see this hike. Nobody can say something on it until you share it.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Comments' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Share this hike' }).click();
    await page.getByRole('radio', { name: 'Friends' }).check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Your hike, as your friends see it.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Comments' })).toBeVisible();
    expect(visibility).toBe('FRIENDS');
  });

  test("a hike's owner can delete a friend's comment from its menu", async ({ page }) => {
    let there = true;
    await signedIn(page, ({ method, path }) => {
      if (path === `/api/v1/hikes/${HIKE}/shared`) return { json: sharedHike({ person, mine: true }) };
      if (path === `/api/v1/hikes/${HIKE}/comments`) {
        return { json: there ? [{ id: 'c1', person: SAM, body: 'Slow, were you?', date: '2026-07-14', edited: false, mine: false, canDelete: true, hidden: false }] : [] };
      }
      if (method === 'DELETE' && path === '/api/v1/comments/c1') { there = false; return { status: 204 }; }
      return undefined;
    });
    await page.goto(`friends/hike?id=${HIKE}`);
    await page.getByRole('button', { name: "More about Sam van Wyk's comment" }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(page.getByText("Delete this comment? Sam won't be told.")).toBeVisible();
    await page.getByRole('group', { name: 'Delete comment' }).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('No comments yet.')).toBeVisible();
    expect(there).toBe(false);
  });

  test("on an Everyone hike someone who isn't a friend sees nothing of what was said", async ({ page }) => {
    const calls = await signedIn(page, ({ path }) =>
      path === `/api/v1/hikes/${HIKE}/shared` ? { json: sharedHike({ person: { ...SAM, relation: 'NONE' } }) } : undefined);
    await page.goto(`friends/hike?id=${HIKE}`);
    await expect(page.getByRole('heading', { name: 'Platteklip in the wind' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Comments' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Well done' })).toHaveCount(0);
    expect(calls.filter((c) => /reaction|comments/.test(c))).toEqual([]);
  });

  test('who said well done and who commented show their pictures; only a friend\'s name leads to a profile', { tag: '@core' }, async ({ page }) => {
    const met = { ...SAM, id: '00000000-0000-4000-8000-0000000000d9', displayName: 'Zola Khumalo', initials: 'ZK', relation: 'NONE', avatarUrl: JPEG };
    const friend = { ...SAM, avatarUrl: JPEG };
    const said = { body: 'Lovely', date: '2026-07-14', edited: false, mine: false, canDelete: false, hidden: false };
    await signedIn(page, ({ path }) => {
      if (path === `/api/v1/hikes/${HIKE}/shared`) return { json: sharedHike({ person: friend }) };
      if (path === `/api/v1/hikes/${HIKE}/reactions`) return { json: { count: 2, mine: false, people: [friend, met] } };
      if (path === `/api/v1/hikes/${HIKE}/comments`) return { json: [{ id: 'c1', person: friend, ...said }, { id: 'c2', person: met, ...said }] };
      return undefined;
    });
    await page.goto(`friends/hike?id=${HIKE}`);
    await expect(page.getByText('Sam and Zola said well done')).toBeVisible();
    await expect(page.locator('.well-done img')).toHaveCount(2);
    const comments = page.getByRole('list', { name: 'Comments' });
    await expect(comments.locator('img')).toHaveCount(2);
    await expect.poll(() => comments.locator('img').last().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(16);
    await expect(comments.getByRole('link', { name: 'Sam van Wyk' })).toHaveAttribute('href', new RegExp(`profile\\?id=${SAM.id}$`));
    await expect(comments.getByText('Zola Khumalo')).toBeVisible();
    await expect(comments.getByRole('link', { name: 'Zola Khumalo' })).toHaveCount(0);
  });

  test('a refusal says why and keeps the text', async ({ page }) => {
    await signedIn(page, sams(true).handler);
    await page.goto(`friends/hike?id=${HIKE}`);
    const box = page.getByRole('textbox', { name: 'Write a comment' });
    await box.fill('Hello');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('alert')).toHaveText('Only friends can do that.');
    await expect(box).toHaveValue('Hello');
  });
});
