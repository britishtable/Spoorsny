import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import Page from './+page.svelte';

describe('delete your account', () => {
	const text = () => (render(Page).container.textContent ?? '').replace(/\s+/g, ' ');

	it('names the app and its maker, and leads to where an account is deleted', () => {
		const { container } = render(Page);
		expect(screen.getByRole('heading', { level: 1, name: 'Delete your Spoorsny account' })).toBeTruthy();
		expect(container.textContent).toContain('made by Student Trove');
		expect(screen.getByRole('link', { name: 'account page' }).getAttribute('href')).toMatch(/\/account$/);
		expect(screen.getAllByRole('link', { name: 'developer@studenttrove.co.za' })[0].getAttribute('href')).toBe('mailto:developer@studenttrove.co.za');
	});

	it('says what is deleted, what is kept and for how long', () => {
		const t = text();
		expect(t).toContain('Every hike and route to follow saved to your account');
		expect(t).toContain('under the name "Former member"');
		expect(t).toContain('for as long as tax law requires');
		expect(t).toContain('gone within 30 days');
	});
});
