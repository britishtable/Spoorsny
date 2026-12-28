import { expect, it, vi } from 'vitest';

const getStatus = vi.hoisted(() => vi.fn());
const addListener = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/network', () => ({ Network: { getStatus, addListener } }));

import { connection, onConnectionChange } from './connection';

it.each([
  [{ connected: true, connectionType: 'wifi' }, 'wifi'],
  [{ connected: true, connectionType: 'cellular' }, 'cellular'],
  [{ connected: false, connectionType: 'none' }, 'none'],
  [{ connected: false, connectionType: 'wifi' }, 'none'],
  [{ connected: true, connectionType: 'unknown' }, 'unknown'],
  [{ connected: true, connectionType: 'ethernet' }, 'unknown']
])('reads %o as %s', async (status, expected) => {
  getStatus.mockResolvedValueOnce(status);
  await expect(connection()).resolves.toBe(expected);
});

it('is unknown when the phone will not say', async () => {
  getStatus.mockRejectedValueOnce(new Error('no plugin'));
  await expect(connection()).resolves.toBe('unknown');
});

it('says when the connection changes, until told to stop', async () => {
  const remove = vi.fn();
  addListener.mockResolvedValue({ remove });
  const then = vi.fn();
  const stop = onConnectionChange(then);
  expect(addListener.mock.calls[0][0]).toBe('networkStatusChange');
  addListener.mock.calls[0][1]({ connected: true, connectionType: 'cellular' });
  expect(then).toHaveBeenCalledTimes(1);
  stop();
  await vi.waitFor(() => expect(remove).toHaveBeenCalled());
});
