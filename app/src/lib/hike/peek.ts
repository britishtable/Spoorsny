/** The whole map is shown for a moment: back to the hike after this long without a touch. */
export const PEEK_RETURN_MS = 30_000;

/**
 * Times a whole-map peek. `back` is called once the time is up with no touch on the map; a card
 * open then holds it until the card closes. Starts on creation.
 */
export function peekReturn(back: () => void, ms: number = PEEK_RETURN_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = false;
  let cardOpen = false;
  let stopped = false;
  const arm = () => {
    clearTimeout(timer);
    due = false;
    timer = setTimeout(() => {
      if (cardOpen) due = true;
      else back();
    }, ms);
  };
  arm();
  return {
    /** A touch on the map: the time starts again. */
    touch(): void {
      if (!stopped) arm();
    },
    card(open: boolean): void {
      cardOpen = open;
      if (!open && due && !stopped) {
        due = false;
        back();
      }
    },
    stop(): void {
      stopped = true;
      clearTimeout(timer);
    }
  };
}
