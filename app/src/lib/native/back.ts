/**
 * What the phone's Back closes over the map (native/start.ts sends the event): the thing opened last,
 * and only that. Heard before the cards and the search beneath, which are for a later press.
 */
const open: { close: () => void }[] = [];

function onback(e: Event): void {
  const top = open.at(-1);
  if (!top) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  top.close();
}

/** Back calls `close` while this is the last thing opened. Call what is returned once it is closed. */
export function closeOnBack(close: () => void): () => void {
  if (open.length === 0) window.addEventListener('kaapspoor:back', onback, { capture: true });
  const entry = { close };
  open.push(entry);
  return () => {
    const at = open.indexOf(entry);
    if (at >= 0) open.splice(at, 1);
    if (open.length === 0) window.removeEventListener('kaapspoor:back', onback, { capture: true });
  };
}
