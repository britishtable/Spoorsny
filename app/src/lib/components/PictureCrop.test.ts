import { render, screen, fireEvent } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PictureCrop from './PictureCrop.svelte';

const photo = { blob: new Blob(['x'], { type: 'image/jpeg' }), width: 2000, height: 1200 };
const frame = () => screen.getByRole('application', { name: /^Your photo/ });
const slider = () => screen.getByRole('slider', { name: 'Zoom' }) as HTMLInputElement;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
});
const open = (props: Record<string, unknown> = {}) => {
  const onuse = vi.fn(), oncancel = vi.fn();
  const r = render(PictureCrop, { props: { photo, onuse, oncancel, ...props } });
  const used = async () => { await fireEvent.click(screen.getByRole('button', { name: 'Use this part' })); return onuse.mock.lastCall![0]; };
  return { ...r, used, onuse, oncancel };
};
const finger = (type: string, id: number, x: number, y: number) =>
  fireEvent(frame(), Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }), { pointerId: id, pointerType: 'touch' }));

describe('PictureCrop', () => {
  it('starts on the middle, with the photo in hand for the keyboard', async () => {
    const { used } = open();
    expect(document.activeElement).toBe(frame());
    expect(await used()).toEqual({ x: 400, y: 0, side: 1200 });
  });

  it('a finger drags the photo, two pinch it, and one that leaves lets go', async () => {
    const { used } = open();
    await finger('pointerdown', 1, 100, 100);
    await finger('pointermove', 1, 150, 100);
    expect(await used()).toEqual({ x: 100, y: 0, side: 1200 });
    await finger('pointerdown', 2, 50, 100);
    await finger('pointermove', 2, 0, 100); // 100 px apart becomes 150
    const pinched = await used();
    expect(pinched.side).toBeCloseTo(800);
    await finger('pointerup', 1, 150, 100);
    await finger('pointercancel', 2, 0, 100);
    await finger('pointermove', 1, 10, 10);
    expect(await used()).toEqual(pinched);
  });

  it('the arrow, plus and minus keys move and zoom it; other keys are left alone', async () => {
    const { used } = open();
    await fireEvent.keyDown(frame(), { key: 'ArrowRight' });
    expect(await used()).toEqual({ x: 340, y: 0, side: 1200 });
    await fireEvent.keyDown(frame(), { key: '+' });
    expect((await used()).side).toBeCloseTo(1200 / 1.1);
    await fireEvent.keyDown(frame(), { key: '-' });
    expect((await used()).side).toBeCloseTo(1200);
    expect(await fireEvent.keyDown(frame(), { key: 'Tab' })).toBe(true); // not prevented
  });

  it('the slider goes from the whole width to as close as makes a picture, and follows the wheel', async () => {
    const { used } = open();
    expect(slider().value).toBe('0');
    await fireEvent.input(slider(), { target: { value: '100' } });
    expect((await used()).side).toBeCloseTo(240);
    await fireEvent.wheel(frame(), { deltaY: 5000, clientX: 100, clientY: 100 });
    expect(slider().value).toBe('0');
    expect((await used()).side).toBe(1200);
  });

  it('opens where it was left, and cancels', async () => {
    const from = { x: 700, y: 300, side: 600 };
    const { used, oncancel, unmount } = open({ from });
    expect(await used()).toEqual(from);
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(oncancel).toHaveBeenCalled();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });

  it('while it is sent nothing can be moved; a photo too small to zoom has no slider', async () => {
    const { unmount } = open({ busy: true });
    expect((screen.getByRole('button', { name: 'Use this part' }) as HTMLButtonElement).disabled).toBe(true);
    unmount();
    open({ photo: { ...photo, width: 200, height: 150 } });
    expect(screen.queryByRole('slider')).toBeNull();
  });
});
