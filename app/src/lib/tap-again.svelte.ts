/**
 * A button that throws something away on a second tap. The second tap lands where the first did, so for a
 * moment it does not count: a double tap, or a shaking hand, is not an answer. Then it is asked for a few
 * seconds, and the button is as it was.
 */
export const QUIET_MS = 700;
export const RESET_MS = 4000;

export function tapAgain() {
  let asking = $state(false);
  let quiet = $state(false);
  let timers: ReturnType<typeof setTimeout>[] = [];
  function reset(): void {
    timers.forEach(clearTimeout);
    timers = [];
    asking = quiet = false;
  }
  return {
    /** The next tap is the answer: the button says so. */
    get asking() { return asking; },
    /** It is not yet: the button is `aria-disabled`. */
    get quiet() { return quiet; },
    reset,
    /** A tap; true for the one that answers. */
    tap(): boolean {
      if (quiet) return false;
      if (asking) {
        reset();
        return true;
      }
      asking = quiet = true;
      timers = [setTimeout(() => (quiet = false), QUIET_MS), setTimeout(reset, RESET_MS)];
      return false;
    }
  };
}
