import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Avatar from './Avatar.svelte';

const sam = { initials: 'SD', displayName: 'Sam Dlamini' };
const img = () => document.querySelector('img');

describe('Avatar', () => {
	it('shows the picture when there is one', () => {
		render(Avatar, { person: { ...sam, avatarUrl: 'https://media.test/a' }, size: 96 });
		expect(img()?.getAttribute('src')).toBe('https://media.test/a');
		expect(img()?.getAttribute('alt')).toBe('');
		expect(img()?.getAttribute('referrerpolicy')).toBe('no-referrer');
		expect(screen.queryByText('SD')).toBeNull();
	});

	it('shows the initials when there is none', () => {
		render(Avatar, { person: { ...sam, avatarUrl: null } });
		expect(img()).toBeNull();
		expect(screen.getByText('SD').getAttribute('aria-hidden')).toBe('true');
	});

	it('falls back to the initials when the link has stopped working, and tries a new one', async () => {
		const { rerender } = render(Avatar, { person: { ...sam, avatarUrl: 'https://media.test/a' } });
		await fireEvent.error(img()!);
		expect(img()).toBeNull();
		expect(screen.getByText('SD')).toBeTruthy();
		await rerender({ person: { ...sam, avatarUrl: 'https://media.test/b' } });
		expect(img()?.getAttribute('src')).toBe('https://media.test/b');
	});
});
