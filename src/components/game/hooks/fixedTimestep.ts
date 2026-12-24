/** Gameplay constants (speeds, cooldowns, smelting time) are tuned for this rate. */
export const TICKS_PER_SECOND = 60;
const STEP_MS = 1000 / TICKS_PER_SECOND;

/** Limits catch-up after a stall or a hidden tab; full speed holds down to 12 fps. */
export const MAX_STEPS_PER_FRAME = 5;

/** Frame timestamps jitter around the refresh interval; treat near-60 Hz as exact. */
const SNAP_MS = 1;

/**
 * Converts animation-frame timestamps into a number of fixed simulation steps,
 * so game speed does not depend on the display's refresh rate.
 */
export function createFixedTimestep(startTime: number): (now: number) => number {
  let last = startTime;
  let accumulated = 0;

  return (now: number) => {
    let elapsed = Math.max(0, now - last);
    last = now;
    if (Math.abs(elapsed - STEP_MS) < SNAP_MS) elapsed = STEP_MS;

    accumulated += elapsed;
    // The epsilon keeps floating-point error from dropping a step that is due.
    const due = Math.floor(accumulated / STEP_MS + 1e-6);
    if (due > MAX_STEPS_PER_FRAME) {
      accumulated = 0;
      return MAX_STEPS_PER_FRAME;
    }
    accumulated = Math.max(0, accumulated - due * STEP_MS);
    return due;
  };
}
