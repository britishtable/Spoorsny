import { writable } from 'svelte/store';
import { RECORD_STEP_M } from '$lib/track/track';

/**
 * Battery saver: the breadcrumb records every 40 m instead of 5 m, and the live dot updates
 * every 30 s instead of 10 s. On Android the recorder reads the 40 m step as saver and asks the GPS
 * for a fix every 10 s instead of 2 s (GpsPlan.java). Remembered on the phone.
 */
const KEY = 'kaapspoor.batterySaver';

export function readStoredSaver(v: string | null): boolean {
  return v === '1';
}

function initial(): boolean {
  try {
    return readStoredSaver(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return false;
  }
}

export const batterySaver = writable<boolean>(initial());
batterySaver.subscribe((on) => {
  try {
    globalThis.localStorage?.setItem(KEY, on ? '1' : '0');
  } catch {
    /* not remembered */
  }
});

export const trackStepM = (saver: boolean) => (saver ? 40 : RECORD_STEP_M);
export const liveIntervalMs = (saver: boolean) => (saver ? 30_000 : 10_000);

/** Percent of battery used per hour between two readings; null below half an hour or while charging. */
export function drainPerHour(a: { level: number; at: number }, b: { level: number; at: number }): number | null {
  const hours = (b.at - a.at) / 3_600_000;
  if (hours < 0.5 || b.level > a.level) return null;
  return Math.round(((a.level - b.level) * 100) / hours);
}

type Reading = { level: number; at: number };

/**
 * Where battery use is measured from: the reading when recording began, kept while it records,
 * dropped when it stops, and begun again after a charge from a power bank.
 */
export function batteryBaseline(prev: Reading | null, recording: boolean, now: Reading): Reading | null {
  if (!recording) return null;
  if (!prev || now.level > prev.level) return now;
  return prev;
}
