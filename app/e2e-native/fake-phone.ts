import type { Page } from '@playwright/test';

/**
 * The phone under the app's page: Capacitor as Android has it, with the track recorder
 * (TrackRecorderPlugin.java) kept in local storage, so that it outlives the page as the service does.
 * Every other plugin is its web version. Nothing but this computer is reached.
 */
export async function fakePhone(page: Page): Promise<void> {
  await page.route((url) => url.hostname !== 'localhost', (route) => route.abort());
  await page.addInitScript(() => {
    type Stored = { seq: number; at: number; lat: number; lon: number; accuracy: number; alt?: number };
    const KEY = 'fake-recorder';
    const read = () => JSON.parse(localStorage.getItem(KEY) ?? '{"recording":false,"points":[]}') as { recording: boolean; points: Stored[] };
    const write = (s: ReturnType<typeof read>) => localStorage.setItem(KEY, JSON.stringify(s));
    const heard = new Map<string, { event: string; fn: (data: object) => void }>();
    const tell = (event: string, data: object) => [...heard.values()].filter((h) => h.event === event).forEach((h) => h.fn(data));
    const methods: Record<string, (o: Record<string, number>) => unknown> = {
      start: () => write({ ...read(), recording: true }),
      stop: () => write({ ...read(), recording: false }),
      status: () => ({ recording: read().recording, count: read().points.length, lastSeq: read().points.length }),
      pointsAfter: ({ seq }) => ({ points: read().points.filter((p) => p.seq > seq) }),
      clear: () => write({ ...read(), points: [] }),
      health: () => ({ notifications: true, batteryUnrestricted: true, powerSave: false, location: 'granted' }),
      battery: () => ({ level: 80, charging: false }),
      setStep: () => {}, mark: () => {}, setAlerts: () => {}, clearAlerts: () => {}
    };
    let n = 0;
    Object.assign(window, {
      CapacitorCustomPlatform: { name: 'android' },
      Capacitor: {
        PluginHeaders: [{
          name: 'TrackRecorder',
          methods: [
            ...[...Object.keys(methods), 'removeListener'].map((name) => ({ name, rtype: 'promise' })),
            { name: 'addListener', rtype: 'callback' }
          ]
        }, {
          // Without a native side its Android half calls itself for ever. Empty: nobody is signed in.
          name: 'SecureStorage',
          methods: ['internalGetItem', 'internalSetItem', 'internalRemoveItem', 'internalClearItemsWithPrefix', 'internalGetPrefixedKeys', 'setSynchronizeKeychain']
            .map((name) => ({ name, rtype: 'promise' }))
        }],
        nativePromise: async (plugin: string, method: string, options: never) => {
          if (plugin === 'SecureStorage') return { data: null, keys: [] };
          if (method === 'removeListener') return void heard.delete((options as { callbackId: string }).callbackId);
          return methods[method](options);
        },
        nativeCallback: async (_plugin: string, _method: string, options: { eventName: string }, fn: (data: object) => void) => {
          heard.set(`${++n}`, { event: options.eventName, fn });
          return `${n}`;
        }
      },
      fakeRecorder: {
        fix(lat: number, lon: number, at: number, alt?: number) {
          const s = read();
          if (!s.recording) return;
          s.points.push({ seq: s.points.length + 1, at, lat, lon, accuracy: 5, alt });
          write(s);
          tell('points', { lastSeq: s.points.length });
        },
        notificationPause() {
          write({ ...read(), recording: false });
          tell('stopped', {});
        }
      }
    });
  });
}

declare global {
  interface Window {
    fakeRecorder: { fix(lat: number, lon: number, at: number, alt?: number): void; notificationPause(): void };
  }
}

const START = { lat: -33.9735, lon: 18.399 };
/**
 * The phone's recorder hears a fix `northM` metres north of the start, `min` minutes from when the test
 * began to walk. Not kept while it is paused.
 */
export async function walk(page: Page, northM: number, min: number): Promise<void> {
  await page.evaluate(
    ([lat, lon, at]) => window.fakeRecorder.fix(lat, lon, at),
    [START.lat + northM / 111_195, START.lon, Date.now() + min * 60_000] as const
  );
}

/** Pause, tapped on the recording's notification. */
export async function pauseFromNotification(page: Page): Promise<void> {
  await page.evaluate(() => window.fakeRecorder.notificationPause());
}
