export const FRAME_RATE_LIMIT_OPTIONS = Object.freeze([0, 30, 60, 90, 120, 144, 165, 240]);

export function normalizeFrameRateLimit(value) {
  const fps = typeof value === 'string' ? Number(value) : value;
  return FRAME_RATE_LIMIT_OPTIONS.includes(fps) ? fps : 0;
}

// Accommodate rounding and small variations in browser rAF timestamps.
const EARLY_TOLERANCE_MS = 0.5;

/** Select which display ticks run a frame. Times are rAF timestamps in ms. */
export class FrameLimiter {
  constructor(limit = 0) {
    this.limit = 0;
    this.intervalMs = 0;
    this.reset();
    this.setLimit(limit);
  }

  setLimit(value) {
    const limit = normalizeFrameRateLimit(value);
    if (this.limit !== limit) {
      this.limit = limit;
      this.intervalMs = limit > 0 ? 1000 / limit : 0;
      this.reset();
    }
    return this.limit;
  }

  reset() {
    this._nextAt = null;
  }

  shouldRun(now) {
    const interval = this.intervalMs;
    if (interval === 0) return true;
    if (this._nextAt === null) {
      this._nextAt = now + interval;
      return true;
    }
    const elapsed = now - this._nextAt + EARLY_TOLERANCE_MS;
    if (elapsed < 0) return false;
    // Preserve the phase on refresh rates that are not multiples of the cap.
    // Drop any missed slots after a stall instead of running catch-up frames.
    this._nextAt += (1 + Math.floor(elapsed / interval)) * interval;
    return true;
  }
}
