import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import PersonMenu from './PersonMenu.svelte';

const sam = { id: 'p1', displayName: 'Sam', initials: 'S', mutualFriends: 0, relation: 'NONE' as const };

function open(props: Record<string, unknown> = {}) {
	const onblock = vi.fn();
	const onreport = vi.fn();
	render(PersonMenu, { props: { person: sam, onblock, onreport, ...props } });
	return { onblock, onreport, more: screen.getByRole('button', { name: 'More about Sam' }) };
}

describe('PersonMenu', () => {
	it('opens with focus on the first item, and offers Block and Report', async () => {
		const { more } = open();
		expect(more.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(more);
		expect(more.getAttribute('aria-expanded')).toBe('true');
		const items = screen.getAllByRole('menuitem');
		expect(items.map((i) => i.textContent)).toEqual(['Block', 'Report']);
		expect(document.activeElement).toBe(items[0]);
	});

	it('offers Remove friend first only when asked to', async () => {
		open({ onremove: () => {} });
		await fireEvent.click(screen.getByRole('button', { name: 'More about Sam' }));
		expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Remove friend', 'Block', 'Report']);
	});

	it('hands the choice the "…" button, and closes', async () => {
		const { onreport, more } = open();
		await fireEvent.click(more);
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Report' }));
		expect(onreport).toHaveBeenCalledWith(more);
		expect(screen.queryByRole('menu')).toBeNull();
	});

	it('arrow keys move between items, wrapping', async () => {
		const { more } = open();
		await fireEvent.click(more);
		const [block, report] = screen.getAllByRole('menuitem');
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
		expect(document.activeElement).toBe(report);
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
		expect(document.activeElement).toBe(block);
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
		expect(document.activeElement).toBe(report);
	});

	it('Escape closes it and puts focus back on the button', async () => {
		const { more } = open();
		await fireEvent.click(more);
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
		expect(screen.queryByRole('menu')).toBeNull();
		expect(document.activeElement).toBe(more);
	});

	it('a click elsewhere closes it', async () => {
		const { more } = open();
		await fireEvent.click(more);
		await fireEvent.click(document.body);
		expect(screen.queryByRole('menu')).toBeNull();
	});
});
