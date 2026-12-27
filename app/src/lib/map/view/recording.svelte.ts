import { get } from 'svelte/store';
import { startFromButton } from '$lib/hike/session.svelte';
import { NATIVE } from '$lib/native/flag';
import { needsAttention, type RecordingHealth } from '$lib/track/health';
import { clearProblem, sayNotStarted, trackState, waypoints } from '$lib/track/recorder';
import { toGpx } from '$lib/track/track';

/** Starting a recording, with the phone checked first, and sharing the track as GPX. */
export function recording() {
  // The check before recording (RecordCheck): shown only when something on the phone could
  // leave gaps in the track. Loaded in the app only: the website's bundle carries none of it.
  let recordCheck = $state<RecordingHealth | null>(null);
  async function phoneHealth(): Promise<typeof import('$lib/native/track-health')> {
    if (NATIVE) return import('$lib/native/track-health');
    throw new Error('recording is the phone app\'s');
  }
  async function record(): Promise<void> {
    if (NATIVE) {
      try {
        const h = await (await phoneHealth()).trackHealth();
        if (needsAttention(h)) {
          recordCheck = h;
          return;
        }
      } catch {
        // The check must never be what stops a recording.
      }
    }
    await startFromButton();
  }
  // What comes before the recorder can fail as well. All of it is said in the one place (trackState.problem),
  // so that the next recording to start, wherever it is started from, takes it away.
  async function attempt(start: () => Promise<void>): Promise<void> {
    clearProblem();
    try {
      await start();
    } catch (e) {
      console.warn('track: recording', e);
      sayNotStarted(e);
    }
  }
  async function recheck(): Promise<void> {
    if (!recordCheck) return;
    const h = await (await phoneHealth()).trackHealth().catch(() => null);
    if (h && recordCheck) recordCheck = h;
  }
  async function allowNotifications(): Promise<void> {
    const m = await phoneHealth();
    await m.askNotifications().catch(() => {});
    const h = await m.trackHealth().catch(() => null);
    if (!h) return;
    if (recordCheck) recordCheck = h;
    // Android stops asking after two refusals: then the switch is on Spoorsny's settings page.
    if (!h.notifications) await m.openAppSettings().catch(() => {});
  }

  async function exportTrack(): Promise<void> {
    const pts = get(trackState).points;
    const day = new Date(pts[0]?.at ?? Date.now()).toISOString().slice(0, 10);
    const name = `spoorsny-track-${day}.gpx`;
    const gpx = toGpx(pts, `Spoorsny track ${day}`, get(waypoints));
    if (NATIVE) {
      const { shareFile } = await import('$lib/native/export');
      await shareFile(name, gpx, 'Spoorsny track');
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  }

  return {
    /** What the phone needs put right before a recording, or null. */
    get check() { return recordCheck; },
    /** Runs what starts a recording; it never throws, and what went wrong is in trackState.problem. */
    attempt,
    record, recheck, allowNotifications, exportTrack,
    startAnyway(): void { recordCheck = null; void attempt(startFromButton); },
    cancel(): void { recordCheck = null; },
    openSettings(): void { void phoneHealth().then((m) => m.openAppSettings()).catch(() => {}); }
  };
}
