// Per-source sliding-hour caps (TRG-6), and the telemetry throttle that keeps a flood of rejected
// deliveries from becoming a flood of spans.

export const HOUR_MS = 3_600_000;

/** Sliding-window log: at most `limit` admissions in any `windowMs`. Memory per key ≤ `limit` numbers. */
export class SlidingCap {
  private readonly log = new Map<string, number[]>();
  constructor(private readonly windowMs: number = HOUR_MS) {}

  /** Admits and records one event at `now` if fewer than `limit` happened in the last window. */
  admit(key: string, limit: number, now: number): boolean {
    const since = now - this.windowMs;
    const kept = (this.log.get(key) ?? []).filter((t) => t > since);
    if (kept.length >= limit) {
      this.log.set(key, kept);
      return false;
    }
    kept.push(now);
    this.log.set(key, kept);
    return true;
  }
}

/** "One notice is sent": at most one per key per window. */
export class OncePerWindow {
  private readonly last = new Map<string, number>();
  constructor(private readonly windowMs: number = HOUR_MS) {}

  take(key: string, now: number): boolean {
    const prev = this.last.get(key);
    if (prev !== undefined && now - prev < this.windowMs) return false;
    this.last.set(key, now);
    return true;
  }
}
