import { get } from 'svelte/store';
import { progress } from './progress';

// Three small sounds, made here so the game ships no audio files. Off in Settings.
let ctx: AudioContext | null = null;
function tone(freq: number, at: number, len: number, gain = 0.07) {
  if (!get(progress).sound) return;
  try {
    ctx ??= new AudioContext();
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
    o.type = 'triangle'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len + 0.02);
  } catch { /* no audio: play on in silence */ }
}
export const sound = {
  pin: () => tone(620, 0, 0.07, 0.05),
  lift: () => tone(380, 0, 0.07, 0.04),
  stopped: () => { tone(220, 0, 0.18); tone(170, 0.12, 0.25); },
  home: (stars: number) => { [523, 659, 784].slice(0, stars).forEach((f, i) => tone(f, i * 0.11, 0.22)); }
};
export const buzz = (ms: number) => { try { navigator.vibrate?.(ms); } catch { /* not on this device */ } };
