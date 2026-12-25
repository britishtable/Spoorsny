import { render, screen, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import FriendsWelcome from './FriendsWelcome.svelte';

describe('FriendsWelcome', () => {
	it('says what friends are for, in three lines', () => {
		render(FriendsWelcome);
		expect(screen.getByRole('heading', { level: 2, name: 'Hike with friends' })).toBeTruthy();
		const lines = within(screen.getByRole('list')).getAllByRole('listitem').map((li) => li.textContent);
		expect(lines).toEqual([
			'See where your friends have walked.',
			'Say well done, and leave a comment.',
			'You choose who sees each hike: just you, your friends, or everyone.'
		]);
	});

	it('leads to signing in first, and to creating an account', () => {
		render(FriendsWelcome);
		const signIn = screen.getByRole('link', { name: 'Sign in' });
		expect(signIn.getAttribute('href')).toBe('/account');
		expect(signIn.classList.contains('ks-btn-primary')).toBe(true);
		const create = screen.getByRole('link', { name: 'Create an account' });
		expect(create.getAttribute('href')).toBe('/account?create');
		expect(create.classList.contains('ks-btn-primary')).toBe(false);
	});
});
