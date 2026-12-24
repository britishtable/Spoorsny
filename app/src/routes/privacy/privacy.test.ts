import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import Page from './+page.svelte';

describe('privacy policy', () => {
	it('names who is responsible and how to reach them', () => {
		render(Page);
		expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeTruthy();
		expect(screen.getAllByText(/Student Trove/).length).toBeGreaterThan(0);
		const mail = screen.getAllByRole('link', { name: 'developer@studenttrove.co.za' })[0];
		expect(mail.getAttribute('href')).toBe('mailto:developer@studenttrove.co.za');
	});

	it('says what is public, where data is kept, and how to delete and complain', () => {
		const { container } = render(Page);
		const text = container.textContent ?? '';
		expect(text).toMatch(/Former member/);
		expect(text).toMatch(/Frankfurt/);
		expect(text).toMatch(/Delete account/);
		expect(text).toMatch(/Information Regulator/);
		expect(screen.getByRole('link', { name: /account page/i }).getAttribute('href')).toMatch(/\/account$/);
	});
	it("covers the places you've been: how they are ticked, who sees them, and that they go with the account", () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain("The places you've been. When you finish a hike with a track, we tick the described places its line passes within about 50 metres (100 for peaks and viewpoints). You can also tick a place yourself, with a date, a few words and photos, and remove any tick. Your ticks are kept with your account. For now only you can see them. When friends can see the hikes you share with them, they'll see the places on those hikes too, and this page will say so before that happens.");
		expect(text).toMatch(/Your account, every hike saved to it and the places you've ticked are removed/);
		expect(text).toContain('Last updated 24 December 2026');
	});
	it('says each hike is shared as you choose, Friends by default, and your notes stay private', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/Each hike is shared as you choose: "Just me", "Friends" \(the default for new hikes\) or "Everyone"/);
		expect(text).toMatch(/Your notes are always private/);
		expect(text).not.toMatch(/These are private to you/);
		expect(text).not.toMatch(/your hike log and your private notes are never shown/);
	});
	it('covers friends, name search, invite links, blocking and reporting', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(screen.getByRole('heading', { level: 2, name: 'Friends, search and invite links' })).toBeTruthy();
		expect(screen.getByRole('heading', { level: 2, name: 'Blocking and reporting' })).toBeTruthy();
		expect(text).toMatch(/It starts off/);
		expect(text).toMatch(/Declining is silent/);
		expect(text).toMatch(/stops working after 7 days or when you reset it/);
		expect(text).toMatch(/The person you report isn't told who reported them/);
		expect(text).toMatch(/Your friends can see your display name/);
		expect(text).toMatch(/Deleting your account also removes your friendships, requests, blocks and invite links/);
		expect(text).toMatch(/kept on your phone or browser/);
		expect(text).toMatch(/No email addresses are included\./);
		expect(text).toMatch(/keeps the link for up to an hour/);
		expect(text).toMatch(/are no longer linked to you/);
		expect(text).toMatch(/Reports are the exception/);
	});
	it('says a block hides their reviews from you, not that it hides you from them', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/neither of you can find the other, and you stop seeing their reviews/);
		expect(text).not.toMatch(/find or see the other/);
	});
	it('lists friends among what needs an account', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/You can use everything except syncing, friends, reviews and reports without an account/);
	});
	it('says an invite link makes friends only when the person who opens it agrees', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/An invite link makes anyone who opens it and agrees your friend at once/);
	});
	it('says what crash reports carry, where they go and how to turn them off', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(screen.getByRole('heading', { level: 2, name: 'Crash reports' })).toBeTruthy();
		expect(text).toMatch(/Sentry/);
		expect(text).toMatch(/Google Play/);
		expect(text).toMatch(/Settings.{0,40}"Send crash reports"/);
		expect(text).toMatch(/we strip out positions, tracks, notes, .{0,80}before sending/);
		expect(text).toMatch(/the app version if it came from the app/);
		expect(text).toMatch(/details of the phone such as .{0,120}storage.{0,80}time zone/);
		expect(text).toMatch(/a trail of recent app and phone events/);
		expect(text).toMatch(/send anything just because you open or use the app/);
		expect(text).toMatch(/keeps them for 30 days/);
		expect(text).toMatch(/Usage & diagnostics/);
		expect(text).not.toMatch(/then nothing about you is sent to us/);
	});

	it('says how photos are kept, and who sees them for now', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/only that copy is uploaded/);
		expect(text).toMatch(/For now only you can see them\./);
		// What is kept with each photo, and that the device's copies are the device's.
		expect(text).toMatch(/the time it was taken, its description, its pin/);
		expect(text).toMatch(/copies on your phone or in your browser stay there until you delete them there/);
		expect(text.indexOf('Your photos.')).toBeGreaterThan(text.indexOf('Your tracks.'));
	});
});
