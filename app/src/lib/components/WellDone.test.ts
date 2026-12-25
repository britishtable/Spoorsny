import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ load: vi.fn(), set: vi.fn() }));
vi.mock('$lib/friends/social', async (real) => ({
	...(await real<typeof import('$lib/friends/social')>()), loadReactions: h.load, setReaction: h.set
}));
import WellDone from './WellDone.svelte';
import { FriendsError } from '$lib/friends/friends';

const sam = { id: 'p1', displayName: 'Sam van Wyk', initials: 'SV', mutualFriends: 0, relation: 'FRIEND' as const };
const target = { type: 'HIKE' as const, id: 'h1' };
const button = () => screen.getByRole('button', { name: 'Well done' }) as HTMLButtonElement;
const ready = () => waitFor(() => expect(button().disabled).toBe(false));

beforeEach(() => {
	h.load.mockReset().mockResolvedValue({ count: 1, mine: false, people: [sam] });
	h.set.mockReset().mockResolvedValue(undefined);
});

describe('WellDone', () => {
	it('shows the pictures of at most three who said it, and none of someone who has none', async () => {
		const people = [1, 2, 3, 4].map((n) => ({ ...sam, id: `p${n}`, avatarUrl: n === 2 ? null : `https://api.test/api/v1/pictures/${n}` }));
		h.load.mockResolvedValue({ count: 4, mine: false, people });
		const { container } = render(WellDone, { props: { target, canReact: true } });
		await screen.findByText(/said well done$/);
		expect(container.querySelectorAll('.avatar')).toHaveLength(3);
		expect([...container.querySelectorAll('img')].map((i) => i.src)).toEqual(['https://api.test/api/v1/pictures/1', 'https://api.test/api/v1/pictures/3']);
	});

	it('everyone who said it is behind "See who" when the line does not name them all', async () => {
		const names = ['Sam van Wyk', 'Zola Khumalo', 'Thandi Nkosi', 'Pieter Botha'];
		h.load.mockResolvedValue({ count: 4, mine: false, people: names.map((displayName, n) => ({ ...sam, id: `p${n}`, displayName, relation: n === 1 ? 'NONE' : 'FRIEND' })) });
		render(WellDone, { props: { target, canReact: false } });
		await screen.findByText('Sam, Zola and 2 others said well done');
		(screen.getByText('See who').parentElement as HTMLDetailsElement).open = true;
		const list = await screen.findByRole('list', { name: 'Said well done' });
		expect([...list.querySelectorAll('.name')].map((n) => n.textContent)).toEqual(names);
		expect(list.querySelectorAll('a')).toHaveLength(3); // only a friend's name leads to a profile
	});

	it('shows who said it, and pressing shows at once and is sent', async () => {
		let done: () => void = () => {};
		h.set.mockReturnValue(new Promise<void>((r) => { done = r; }));
		render(WellDone, { props: { target, canReact: true } });
		await screen.findByText('Sam said well done');
		expect(button().getAttribute('aria-pressed')).toBe('false');
		await fireEvent.click(button());
		expect(button().getAttribute('aria-pressed')).toBe('true');
		expect(screen.getByText('You and Sam said well done')).toBeTruthy();
		// A second tap while the first is on its way does nothing.
		await fireEvent.click(button());
		expect(h.set.mock.calls).toEqual([[target, true]]);
		done();
		await new Promise((r) => setTimeout(r, 0));
		await fireEvent.click(button());
		expect(h.set).toHaveBeenLastCalledWith(target, false);
		expect(screen.getByText('Sam said well done')).toBeTruthy();
	});

	it('a refusal puts it back and says why', async () => {
		h.set.mockRejectedValue(new FriendsError('Only friends can do that.', 403));
		render(WellDone, { props: { target, canReact: true } });
		await ready();
		await fireEvent.click(button());
		expect((await screen.findByRole('alert')).textContent).toBe('Only friends can do that.');
		expect(button().getAttribute('aria-pressed')).toBe('false');
		expect(screen.getByText('Sam said well done')).toBeTruthy();
	});

	it('with canReact false only the line shows, and nothing at all when nobody has said it', async () => {
		const { unmount } = render(WellDone, { props: { target, canReact: false } });
		await screen.findByText('Sam said well done');
		expect(screen.queryByRole('button')).toBeNull();
		unmount();
		h.load.mockResolvedValue({ count: 0, mine: false, people: [] });
		render(WellDone, { props: { target, canReact: false } });
		await new Promise((r) => setTimeout(r, 0));
		expect(document.querySelector('.well-done')).toBeNull();
	});

	it('still works when who said it could not be read', async () => {
		h.load.mockRejectedValue(new FriendsError('x'));
		render(WellDone, { props: { target, canReact: true } });
		await ready();
		await fireEvent.click(button());
		expect(screen.getByText('You said well done')).toBeTruthy();
	});
});
