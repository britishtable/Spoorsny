import { render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { describe, expect, it } from 'vitest';
import PersonRow from './PersonRow.svelte';
import type { Person } from '$lib/friends/friends';

const sam = (mutualFriends: number): Person => ({ id: 'p1', displayName: 'Sam Dlamini', initials: 'SD', mutualFriends, relation: 'NONE' });

describe('PersonRow', () => {
	it('shows the initials and the name', () => {
		render(PersonRow, { person: sam(0) });
		expect(screen.getByText('SD')).toBeTruthy();
		expect(screen.getByText('Sam Dlamini')).toBeTruthy();
	});

	it('says nothing about friends in common at 0', () => {
		render(PersonRow, { person: sam(0) });
		expect(screen.queryByText(/in common/)).toBeNull();
	});

	it('says "1 friend in common" at 1', () => {
		render(PersonRow, { person: sam(1) });
		expect(screen.getByText('1 friend in common')).toBeTruthy();
	});

	it('says "3 friends in common" at 3', () => {
		render(PersonRow, { person: sam(3) });
		expect(screen.getByText('3 friends in common')).toBeTruthy();
	});

	it('shows the actions it is given', () => {
		const children = createRawSnippet(() => ({ render: () => '<button type="button">Add friend</button>' }));
		render(PersonRow, { person: sam(0), children });
		expect(screen.getByRole('button', { name: 'Add friend' })).toBeTruthy();
	});

	it('shows their picture, and the name opens their profile', () => {
		render(PersonRow, { person: { ...sam(0), avatarUrl: 'https://media.test/a' } });
		expect(document.querySelector('img')?.getAttribute('src')).toBe('https://media.test/a');
		expect(screen.getByRole('link', { name: 'Sam Dlamini' }).getAttribute('href')).toBe('/profile?id=p1');
	});

	it('marks a supporter beside the name, and nobody else', () => {
		const row = render(PersonRow, { person: { ...sam(0), supporter: true } });
		expect(screen.getByRole('img', { name: 'Supporter' })).toBeTruthy();
		// The name is still the link's whole name.
		expect(screen.getByRole('link', { name: 'Sam Dlamini' })).toBeTruthy();
		row.unmount();
		render(PersonRow, { person: sam(0) });
		expect(screen.queryByRole('img', { name: 'Supporter' })).toBeNull();
	});

	it('is no link where there may be no profile to open', () => {
		render(PersonRow, { person: sam(0), linked: false });
		expect(screen.queryByRole('link')).toBeNull();
		expect(screen.getByText('Sam Dlamini')).toBeTruthy();
	});
});
