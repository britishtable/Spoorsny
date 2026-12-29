/**
 * The switch that hides where a hike starts and ends, in a form. Until the hiker moves it, it is as the hike is
 * now: a change from another phone that lands while the form is open shows on it, and saving the form says
 * nothing of it. Showing hidden ends is only ever the hiker's own doing, and says so to the account
 * (showEndsChosen), which keeps them hidden otherwise.
 */
export class EndsChoice {
  #picked = $state<boolean | null>(null);
  #stored: () => boolean;

  /** `stored`: whether the hike hides its ends now; false for a new one. */
  constructor(stored: () => boolean) {
    this.#stored = stored;
  }

  get hidden(): boolean {
    return this.#picked ?? this.#stored();
  }
  /** Moved back to where the hike has it, it was not moved. */
  set hidden(on: boolean) {
    this.#picked = on === this.#stored() ? null : on;
  }

  /** What to save of it: nothing, unless the hiker changed it. */
  get patch(): { hideEnds?: boolean; showEndsChosen?: true } {
    if (this.hidden === this.#stored()) return {};
    return this.hidden ? { hideEnds: true } : { hideEnds: false, showEndsChosen: true };
  }

  /** For a form that opens again. */
  reset(): void {
    this.#picked = null;
  }
}
