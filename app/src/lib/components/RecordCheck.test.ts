import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import RecordCheck from './RecordCheck.svelte';
import type { RecordingHealth } from '$lib/track/health';

const ok: RecordingHealth = { notifications: true, batteryUnrestricted: true, powerSave: false };
function show(health: RecordingHealth) {
  const on = { record: vi.fn(), cancel: vi.fn(), allow: vi.fn(), battery: vi.fn() };
  const view = render(RecordCheck, { health, onrecord: on.record, oncancel: on.cancel, onallow: on.allow, onbattery: on.battery });
  return { on, view };
}

describe('the check before recording', () => {
  it('says why notifications matter and offers to allow them', async () => {
    const { on } = show({ ...ok, notifications: false });
    expect(screen.getByText(/so you can see that Spoorsny is recording/i)).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Allow notifications' }));
    expect(on.allow).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Open battery settings' })).toBeNull();
    expect(screen.queryByText(/power saving is on/i)).toBeNull();
  });

  it('says what restricted battery use does and opens the settings for it', async () => {
    const { on } = show({ ...ok, batteryUnrestricted: false });
    expect(screen.getByText(/your phone may pause Spoorsny with the screen off and leave gaps in the line/i)).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Open battery settings' }));
    expect(on.battery).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Allow notifications' })).toBeNull();
  });

  it('says so when power saving is on', () => {
    show({ ...ok, powerSave: true });
    expect(screen.getByText(/Power saving is on\. It can pause location with the screen off\./)).toBeTruthy();
  });

  it('always lets the hiker record anyway, or cancel', async () => {
    const { on } = show({ notifications: false, batteryUnrestricted: false, powerSave: true });
    await fireEvent.click(screen.getByRole('button', { name: 'Record anyway' }));
    expect(on.record).toHaveBeenCalledOnce();
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(on.cancel).toHaveBeenCalledOnce();
  });

  it('keeps an item in view, marked done, once it has been put right', async () => {
    const { view } = show({ ...ok, notifications: false, batteryUnrestricted: false });
    await view.rerender({ health: { ...ok, batteryUnrestricted: false } });
    expect(screen.getByText(/Notifications are allowed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow notifications' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Record anyway' })).toBeTruthy();
    await view.rerender({ health: ok });
    expect(screen.getByText(/Battery use is unrestricted/)).toBeTruthy();
    // Nothing left to warn about: the button no longer says "anyway".
    expect(screen.getByRole('button', { name: 'Record' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record anyway' })).toBeNull();
  });
});
