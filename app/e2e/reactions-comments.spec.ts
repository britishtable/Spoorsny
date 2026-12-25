import { test, expect } from '@playwright/test';
import { JPEG, ME, SAM, listed, signedIn, type Handler } from './friends-fixtures';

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
