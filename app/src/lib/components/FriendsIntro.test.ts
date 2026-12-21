import { render, screen, fireEvent } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ calls: [] as string[], fail: null as Error | null }));
vi.mock('$lib/account/session', () => ({
	setSearchable: vi.fn(async (v: boolean) => { h.calls.push(`setSearchable(${v})`); if (h.fail) throw h.fail; }),
	markFriendsIntroSeen: vi.fn(async () => { h.calls.push('markFriendsIntroSeen()'); })
}));

import FriendsIntro from './FriendsIntro.svelte';

beforeEach(() => { h.calls = []; h.fail = null; });

describe('FriendsIntro', () => {
	it('asks the question, with the switch off', () => {
		render(FriendsIntro);
		expect(screen.getByRole('heading', { name: 'Can people find you by name?' })).toBeTruthy();
		expect(screen.getByText(/^If you switch this on, other hikers can search for your name and ask to be your friend\. If you leave it off, only people you give your invite link to can add you\. You can change this in Settings at any time\.$/)).toBeTruthy();
		expect((screen.getByRole('switch', { name: 'Let people find me by name' }) as HTMLInputElement).checked).toBe(false);
	});

	it('Continue with the switch off saves "off", then marks the intro seen', async () => {
		render(FriendsIntro);
		await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		await vi.waitFor(() => expect(h.calls).toEqual(['setSearchable(false)', 'markFriendsIntroSeen()']));
	});

	it('Continue with the switch on saves "on"', async () => {
		render(FriendsIntro);
		await fireEvent.click(screen.getByRole('switch', { name: 'Let people find me by name' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		await vi.waitFor(() => expect(h.calls).toEqual(['setSearchable(true)', 'markFriendsIntroSeen()']));
	});

	it('says why when it cannot save, and does not mark the intro seen', async () => {
		h.fail = new Error("Can't reach Spoorsny right now. Check your signal and try again.");
		render(FriendsIntro);
		await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		expect((await screen.findByRole('alert')).textContent).toContain("Can't reach Spoorsny");
		expect(h.calls).toEqual(['setSearchable(false)']);
	});
});
