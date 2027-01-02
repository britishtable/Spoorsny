import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ load: vi.fn(), add: vi.fn(), edit: vi.fn(), del: vi.fn(), block: vi.fn(), report: vi.fn() }));
vi.mock('$lib/friends/social', async (real) => ({
	...(await real<typeof import('$lib/friends/social')>()), loadComments: h.load, addComment: h.add, editComment: h.edit, deleteComment: h.del
}));
vi.mock('$lib/friends/friends', async (real) => ({
	...(await real<typeof import('$lib/friends/friends')>()), blockPerson: h.block, reportContent: h.report
}));
import Comments from './Comments.svelte';
import { FriendsError } from '$lib/friends/friends';
import type { Comment } from '$lib/friends/social';

const sam = { id: 'p1', displayName: 'Sam van Wyk', initials: 'SV', mutualFriends: 3, relation: 'FRIEND' as const };
const me = { id: 'u1', displayName: 'Thandi Nkosi', initials: 'TN', mutualFriends: 0, relation: 'NONE' as const };
const comment = (id: string, over: Partial<Comment> = {}): Comment =>
	({ id, person: sam, body: 'Lovely day', date: '2026-07-14', edited: false, mine: false, canDelete: false, hidden: false, ...over });
const target = { type: 'HIKE' as const, id: 'h1' };
const show = (over: Record<string, unknown> = {}) => render(Comments, { props: { target, ...over } });

const box = () => screen.getByRole('textbox', { name: 'Write a comment' }) as HTMLTextAreaElement;
const send = () => screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });
const menuOf = async (who: string) => {
	await fireEvent.click(await screen.findByRole('button', { name: `More about ${who}` }));
	return screen.getAllByRole('menuitem').map((m) => m.textContent);
};
const pick = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }));

beforeEach(() => {
	for (const f of Object.values(h)) f.mockReset().mockResolvedValue(undefined);
	h.load.mockResolvedValue([]);
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
	HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});

describe('Comments', () => {
	it("marks a supporter's comment, and no other", async () => {
		h.load.mockResolvedValue([comment('c1', { person: { ...sam, supporter: true } }), comment('c2', { person: me, mine: true })]);
		show();
		const [theirs, mine] = await screen.findAllByRole('listitem');
		expect(within(theirs).getByRole('img', { name: 'Supporter' })).toBeTruthy();
		expect(within(mine).queryByRole('img', { name: 'Supporter' })).toBeNull();
	});

	it('shows each with who, the day and "edited", as plain text, and no clock time', async () => {
		h.load.mockResolvedValue([comment('c1', { body: '<b>x</b>\nand more', edited: true })]);
		show();
		const item = await screen.findByRole('listitem');
		expect(within(item).getByText('Sam van Wyk')).toBeTruthy();
		expect(item.querySelector('.body')!.textContent).toBe('<b>x</b>\nand more');
		expect(item.querySelector('b')).toBeNull();
		expect(within(item).getByText('14 July 2026 · edited')).toBeTruthy();
		expect(item.textContent).not.toMatch(/\d:\d\d/);
		expect(item.textContent).not.toContain('in common');
	});

	it("shows a commenter's picture, and leads to the profile of a friend or yourself only", async () => {
		const met = { ...sam, id: 'p9', displayName: 'Zola Met', relation: 'NONE' as const, avatarUrl: 'https://api.test/api/v1/pictures/z' };
		h.load.mockResolvedValue([comment('c1'), comment('c2', { person: met }), comment('c3', { person: me, mine: true })]);
		show();
		const items = await screen.findAllByRole('listitem');
		expect(within(items[0]).getByRole('link', { name: 'Sam van Wyk' }).getAttribute('href')).toMatch(/\/profile\?id=p1$/);
		expect(items[1].querySelector('img')!.src).toBe('https://api.test/api/v1/pictures/z');
		expect(within(items[1]).queryByRole('link')).toBeNull();
		expect(within(items[2]).getByRole('link', { name: 'Thandi Nkosi' })).toBeTruthy();
	});

	it('offers Edit and Delete on your own, Delete too on your hike, and Block and Report on anyone else’s', async () => {
		h.load.mockResolvedValue([comment('c1', { person: me, mine: true, canDelete: true })]);
		const first = show();
		expect(await menuOf('your comment')).toEqual(['Edit', 'Delete']);
		first.unmount();
		h.load.mockResolvedValue([comment('c1', { canDelete: true })]);
		const second = show();
		expect(await menuOf("Sam van Wyk's comment")).toEqual(['Delete', 'Block Sam', 'Report']);
		second.unmount();
		h.load.mockResolvedValue([comment('c1')]);
		show();
		expect(await menuOf("Sam van Wyk's comment")).toEqual(['Block Sam', 'Report']);
	});

	it('Send waits for something to send; a sent comment appears and the box empties', async () => {
		h.add.mockResolvedValue(comment('c9', { person: me, body: 'Well walked', mine: true, canDelete: true }));
		show();
		await screen.findByText('No comments yet.');
		expect(send().disabled).toBe(true);
		await type(box(), '  \n ');
		expect(send().disabled).toBe(true);
		await type(box(), 'Well walked');
		await fireEvent.click(send());
		expect(await screen.findByText('Well walked')).toBeTruthy();
		expect(h.add).toHaveBeenCalledWith(target, 'Well walked');
		expect(box().value).toBe('');
	});

	it('counts from 900 by characters, and past 1,000 the counter warns and Send is off', async () => {
		show();
		await screen.findByText('No comments yet.');
		await type(box(), 'x'.repeat(899));
		expect(screen.queryByText(/of 1,000/)).toBeNull();
		await type(box(), '🥾'.repeat(1000));
		expect(screen.getByText('1000 of 1,000').classList.contains('over')).toBe(false);
		expect(send().disabled).toBe(false);
		await type(box(), '🥾'.repeat(1001));
		expect(screen.getByText('1001 of 1,000').classList.contains('over')).toBe(true);
		expect(send().disabled).toBe(true);
	});

	it('a refusal says why and a lost signal says so; both keep what was typed', async () => {
		show();
		await screen.findByText('No comments yet.');
		await type(box(), 'Keep me');
		h.add.mockRejectedValueOnce(new FriendsError('Only friends can do that.', 403));
		await fireEvent.click(send());
		expect((await screen.findByRole('alert')).textContent).toBe('Only friends can do that.');
		h.add.mockRejectedValueOnce(new FriendsError('no signal'));
		await fireEvent.click(send());
		await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Comments need signal.'));
		expect(box().value).toBe('Keep me');
	});

	it('with no signal says so and tries again, keeping what was typed meanwhile', async () => {
		h.load.mockRejectedValueOnce(new FriendsError('no signal'));
		show();
		await screen.findByText('Comments need signal.');
		await type(box(), 'Later');
		h.load.mockResolvedValue([comment('c1')]);
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await screen.findByText('Lovely day');
		expect(box().value).toBe('Later');
	});

	it('Edit saves and shows "edited"; Cancel leaves it', async () => {
		h.load.mockResolvedValue([comment('c1', { person: me, mine: true, canDelete: true })]);
		h.edit.mockResolvedValue(comment('c1', { person: me, mine: true, canDelete: true, body: 'Lovelier day', edited: true }));
		show();
		await menuOf('your comment');
		await pick('Edit');
		const editor = () => screen.getByRole('textbox', { name: 'Edit your comment' }) as HTMLTextAreaElement;
		expect(editor().value).toBe('Lovely day');
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.getByText('Lovely day')).toBeTruthy();
		await menuOf('your comment');
		await pick('Edit');
		await type(editor(), 'Lovelier day');
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		expect(await screen.findByText('Lovelier day')).toBeTruthy();
		expect(screen.getByText('14 July 2026 · edited')).toBeTruthy();
		expect(h.edit).toHaveBeenCalledWith('c1', 'Lovelier day');
	});

	it('Delete asks first, and a failure keeps the comment', async () => {
		h.load.mockResolvedValue([comment('c1', { canDelete: true })]);
		show();
		await menuOf("Sam van Wyk's comment");
		await pick('Delete');
		expect(h.del).not.toHaveBeenCalled();
		const ask = screen.getByRole('group', { name: 'Delete comment' });
		expect(within(ask).getByText("Delete this comment? Sam won't be told.")).toBeTruthy();
		h.del.mockRejectedValueOnce(new FriendsError('no signal'));
		await fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
		expect((await screen.findByRole('alert')).textContent).toBe('Comments need signal.');
		await fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
		await screen.findByText('No comments yet.');
		expect(h.del).toHaveBeenLastCalledWith('c1');
	});

	it("Block asks first, then takes all of that person's comments away and tells the page", async () => {
		h.load.mockResolvedValue([comment('c1'), comment('c2', { person: me, mine: true, canDelete: true, body: 'Mine' }), comment('c3', { body: 'More' })]);
		const onblocked = vi.fn();
		show({ onblocked });
		await fireEvent.click((await screen.findAllByRole('button', { name: "More about Sam van Wyk's comment" }))[0]);
		await pick('Block Sam');
		const ask = screen.getByRole('group', { name: 'Block Sam van Wyk' });
		expect(ask.textContent).toContain("What each of you said on the other's hikes is removed for good.");
		await fireEvent.click(within(ask).getByRole('button', { name: 'Block' }));
		await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
		expect(h.block).toHaveBeenCalledWith('p1');
		expect(onblocked).toHaveBeenCalledWith('p1');
	});

	it('reporting a comment takes it off the list', async () => {
		h.load.mockResolvedValue([comment('c1')]);
		show();
		await menuOf("Sam van Wyk's comment");
		await pick('Report');
		expect(screen.getByRole('heading', { name: "Report Sam van Wyk's comment" })).toBeTruthy();
		await fireEvent.click(screen.getByRole('radio', { name: 'Abuse or harassment' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
		await screen.findByText('No comments yet.');
		expect(h.report.mock.calls[0].slice(0, 2)).toEqual([{ type: 'COMMENT', id: 'c1', label: "Sam van Wyk's comment" }, 'ABUSE']);
	});

	it('your own that we hid says so, and can be deleted but not edited', async () => {
		h.load.mockResolvedValue([comment('c1', { person: me, mine: true, canDelete: true, hidden: true }), comment('c2')]);
		show();
		const note = 'Hidden by Spoorsny. Only you can see it.';
		const [hers, other] = await screen.findAllByRole('listitem');
		expect(within(hers).getByText(note)).toBeTruthy();
		expect(within(other).queryByText(note)).toBeNull();
		expect(await menuOf('your comment')).toEqual(['Delete']);
	});
});
