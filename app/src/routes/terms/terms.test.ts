import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import Page from './+page.svelte';

describe('terms of use', () => {
	const text = () => (render(Page).container.textContent ?? '').replace(/\s+/g, ' ');

	it('names who makes Spoorsny and how to reach them', () => {
		render(Page);
		expect(screen.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeTruthy();
		expect(screen.getAllByRole('link', { name: 'developer@studenttrove.co.za' })[0].getAttribute('href')).toBe('mailto:developer@studenttrove.co.za');
		expect(screen.getByRole('link', { name: 'privacy policy' }).getAttribute('href')).toMatch(/\/privacy$/);
	});

	it('keeps what a hiker posts theirs, shown only to those they chose', () => {
		const t = text();
		expect(t).toContain('The hikes, photos, notes, comments, reviews and reports you post stay yours.');
		expect(t).toContain("We don't sell what you post, use it in adverts, or pass it on for training AI.");
		expect(t).toContain('it ends when you delete the thing or your account');
	});

	it('says what Premium costs, how it is stopped and refunded, and that nothing is deleted when it ends', () => {
		const t = text();
		expect(t).toContain('R49 a month or R399 a year');
		expect(t).toContain('cancelled in Google Play');
		expect(t).toContain('a full refund within 7 days of any payment');
		expect(t).toContain('Nothing of yours is deleted.');
		expect(t).toContain('National Consumer Commission');
	});
});
