/**
 * Hybrid logical clock (技术方案 §8), the same as the server's
 * internal/hlc: unix milliseconds that never go backwards and always order
 * after every timestamp seen from another device. The logical counter is
 * folded into the milliseconds, so stored values stay readable as times.
 */
export const MAX_DRIFT_MS = 5 * 60_000

export class Hlc {
  // Plain fields: the Android app's JS engine gets this code untranspiled.
  last = 0
  private readonly wall: () => number

  constructor(wall: () => number = Date.now) {
    this.wall = wall
  }

  /** A timestamp later than every one returned or observed before. */
  now(): number {
    const w = this.wall()
    this.last = w > this.last ? w : this.last + 1
    return this.last
  }

  /** Moves past a remote timestamp (ignored beyond MAX_DRIFT_MS ahead of the wall clock). */
  observe(ts: number | null | undefined): void {
    if (!ts || ts > this.wall() + MAX_DRIFT_MS) return
    if (ts > this.last) this.last = ts
  }
}
