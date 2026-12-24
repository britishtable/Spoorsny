import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ reportContent: vi.fn(), blockPerson: vi.fn() }));
vi.mock('$lib/friends/friends', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/friends/friends')>()),
	reportContent: mocks.reportContent,
	blockPerson: mocks.blockPerson
}));

import ReportDialog from './ReportDialog.svelte';
import { FriendsError } from '$lib/friends/friends';

const target = { type: 'USER' as const, id: 'p1', label: 'Sam van Wyk' };

beforeEach(() => {
	mocks.reportContent.mockReset().mockResolvedValue(undefined);
	mocks.blockPerson.mockReset().mockResolvedValue(undefined);
});

const send = () => screen.getByRole('button', { name: 'Send report' }) as HTMLButtonElement;

describe('ReportDialog', () => {
	it('is titled with who or what is reported', () => {
		render(ReportDialog, { props: { target, onclose: () => {} } });
		expect(screen.getByRole('heading', { name: 'Report Sam van Wyk' })).toBeTruthy();
	});

	it('offers the five reasons in order, as a labelled group, and focuses the first', () => {
		render(ReportDialog, { props: { target, onclose: () => {} } });
		const group = screen.getByRole('group');
		expect(group.querySelector('legend')?.textContent).toBe('Why are you reporting this?');
		const radios = screen.getAllByRole('radio');
		expect(radios.map((r) => r.closest('label')?.textContent?.trim())).toEqual([
			'Spam', 'Abuse or harassment', 'Inappropriate photo', "Reveals someone's location", 'Something else'
		]);
		expect(document.activeElement).toBe(radios[0]);
	});

	it('cannot be sent until a reason is chosen', async () => {
		render(ReportDialog, { props: { target, onclose: () => {} } });
		expect(send().disabled).toBe(true);
		await fireEvent.click(screen.getByRole('radio', { name: 'Abuse or harassment' }));
		expect(send().disabled).toBe(false);
	});

	it('sends the target, the reason and the note, then thanks them without saying who was told', async () => {
		render(ReportDialog, { props: { target, onclose: () => {} } });
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.input(screen.getByLabelText('Anything we should know? (optional)'), { target: { value: 'sells things' } });
		await fireEvent.click(send());
		await screen.findByText("Thanks. We'll look at this. They won't be told who reported it.");
		expect(mocks.reportContent).toHaveBeenCalledWith(target, 'SPAM', 'sells things');
		expect(mocks.blockPerson).not.toHaveBeenCalled();
		expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
	});

	it('shows the note counter only from 900 characters and caps the note at 1,000', async () => {
		render(ReportDialog, { props: { target, onclose: () => {} } });
		const note = screen.getByLabelText('Anything we should know? (optional)') as HTMLTextAreaElement;
		expect(note.maxLength).toBe(1000);
		await fireEvent.input(note, { target: { value: 'a'.repeat(899) } });
		expect(screen.queryByText(/of 1,000/)).toBeNull();
		await fireEvent.input(note, { target: { value: 'a'.repeat(900) } });
		expect(screen.getByText('900 of 1,000')).toBeTruthy();
	});

	it('offers no block box without a person to block', () => {
		render(ReportDialog, { props: { target: { type: 'HIKE', id: 'h1', label: "Sam's review" }, onclose: () => {} } });
		expect(screen.queryByRole('checkbox')).toBeNull();
	});

	it('also blocks, after the report has gone through, when the box is ticked', async () => {
		render(ReportDialog, { props: { target, blockUserId: 'p1', onclose: () => {} } });
		const box = screen.getByRole('checkbox', { name: 'Also block this person' }) as HTMLInputElement;
		expect(box.checked).toBe(false);
		const what = "What each of you said on the other's hikes is removed for good.";
		expect(screen.queryByText(what)).toBeNull();
		await fireEvent.click(box);
		expect(screen.getByText(what)).toBeTruthy();
		await fireEvent.click(screen.getByRole('radio', { name: 'Abuse or harassment' }));
		await fireEvent.click(send());
		await screen.findByText(/Thanks/);
		expect(mocks.blockPerson).toHaveBeenCalledWith('p1');
		expect(mocks.reportContent.mock.invocationCallOrder[0]).toBeLessThan(mocks.blockPerson.mock.invocationCallOrder[0]);
	});

	it('does not block with the box left off', async () => {
		render(ReportDialog, { props: { target, blockUserId: 'p1', onclose: () => {} } });
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.click(send());
		await screen.findByText(/Thanks/);
		expect(mocks.blockPerson).not.toHaveBeenCalled();
	});

	it('a refused report is shown, blocks nobody, and keeps the dialog open with the note', async () => {
		mocks.reportContent.mockRejectedValue(new FriendsError("You've sent a lot of reports today. Try again tomorrow."));
		const onclose = vi.fn();
		render(ReportDialog, { props: { target, blockUserId: 'p1', onclose } });
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Also block this person' }));
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.input(screen.getByLabelText('Anything we should know? (optional)'), { target: { value: 'my note' } });
		await fireEvent.click(send());
		expect((await screen.findByRole('alert')).textContent).toBe("You've sent a lot of reports today. Try again tomorrow.");
		expect(mocks.blockPerson).not.toHaveBeenCalled();
		expect((screen.getByLabelText('Anything we should know? (optional)') as HTMLTextAreaElement).value).toBe('my note');
		expect(onclose).not.toHaveBeenCalled();
		expect(send().disabled).toBe(false);
	});

	it('when the report went through but the block did not, says so and still thanks them', async () => {
		mocks.blockPerson.mockRejectedValue(new FriendsError('We couldn\u2019t find that person.'));
		render(ReportDialog, { props: { target, blockUserId: 'p1', onclose: () => {} } });
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Also block this person' }));
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.click(send());
		await screen.findByText(/Thanks/);
		expect((await screen.findByRole('alert')).textContent).toBe('We couldn\u2019t find that person.');
	});

	it('afterSendingFocusMovesToDoneAndTheThanksIsAStatus', async () => {
		render(ReportDialog, { props: { target, onclose: () => {} } });
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.click(send());
		const thanks = await screen.findByRole('status');
		expect(thanks.textContent).toBe("Thanks. We'll look at this. They won't be told who reported it.");
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' })));
	});

	it('Escape closes it, and Done closes it after sending', async () => {
		const onclose = vi.fn();
		render(ReportDialog, { props: { target, onclose } });
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
		expect(onclose).toHaveBeenCalledTimes(1);
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.click(send());
		await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
		await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
		expect(onclose).toHaveBeenCalledTimes(2);
	});

	it('while a report is sending, Escape and Cancel keep the dialog open', async () => {
		let finish: () => void = () => {};
		mocks.reportContent.mockReturnValue(new Promise<void>((r) => { finish = r; }));
		const onclose = vi.fn();
		render(ReportDialog, { props: { target, onclose } });
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.click(send());
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
		await fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onclose).not.toHaveBeenCalled();
		finish();
		expect(await screen.findByRole('status')).toBeTruthy();
	});

	it('for a photo, offers "Inappropriate photo" first', () => {
		render(ReportDialog, { props: { target: { type: 'PHOTO' as const, id: 'ph1', label: 'this photo' }, onclose: () => {} } });
		expect(screen.getByRole('heading', { name: 'Report this photo' })).toBeTruthy();
		expect(screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent?.trim())).toEqual([
			'Inappropriate photo', 'Spam', 'Abuse or harassment', "Reveals someone's location", 'Something else'
		]);
	});
});
