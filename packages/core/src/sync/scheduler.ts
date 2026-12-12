/**
 * Runs a sync at most once at a time, after a quiet period: requests made
 * while one is waiting move nothing earlier than asked, requests made while
 * one runs schedule exactly one more run after it. Timers are injectable for
 * tests.
 */
export interface SyncScheduler {
  /** Run within `delayMs` (the earliest pending request wins). */
  request(delayMs?: number): void
  /** Drop a pending run (a running one finishes). */
  cancel(): void
  readonly running: boolean
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  now(): number
}

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
}

export function createSyncScheduler(run: () => Promise<unknown>, timers: Timers = realTimers): SyncScheduler {
  let timer: unknown = null
  let due = Infinity
  let running = false
  let again: number | null = null

  const fire = () => {
    timer = null
    due = Infinity
    running = true
    let done = false
    const finish = () => {
      if (done) return
      done = true
      running = false
      if (again !== null) {
        const d = again
        again = null
        schedule(d)
      }
    }
    try {
      void Promise.resolve(run()).then(finish, finish)
    } catch {
      finish()
    }
  }

  const schedule = (delayMs: number) => {
    const at = timers.now() + delayMs
    if (timer !== null && at >= due) return
    if (timer !== null) timers.clearTimeout(timer)
    due = at
    timer = timers.setTimeout(fire, Math.max(0, delayMs))
  }

  return {
    request(delayMs = 0) {
      if (running) {
        again = again === null ? delayMs : Math.min(again, delayMs)
        return
      }
      schedule(delayMs)
    },
    cancel() {
      if (timer !== null) timers.clearTimeout(timer)
      timer = null
      due = Infinity
      again = null
    },
    get running() {
      return running
    },
  }
}
