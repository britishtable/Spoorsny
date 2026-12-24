/**
 * Every page can be pinched larger to read it, except the map's: there a pinch is for the map. A
 * zoomed page with only the map in view would also have no way back, since the map takes every
 * touch. So the map page holds the zoom while it is shown; the limit also puts back a page that
 * was zoomed before the map was opened.
 */
const HOLD = ', maximum-scale=1, user-scalable=no';

/** Holds the page at its own size; returns how to let go. */
export function holdPageZoom(): () => void {
  const meta = document.querySelector('meta[name="viewport"]');
  const content = () => meta?.getAttribute('content') ?? '';
  if (meta && !content().includes(HOLD)) meta.setAttribute('content', content() + HOLD);
  // Taken out of what is there then: the Android app adds to the viewport too (native/start.ts).
  return () => meta?.setAttribute('content', content().replace(HOLD, ''));
}
