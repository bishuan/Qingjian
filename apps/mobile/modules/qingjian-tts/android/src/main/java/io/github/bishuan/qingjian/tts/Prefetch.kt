package io.github.bishuan.qingjian.tts

/**
 * Which sentences the built-in engine synthesizes ahead of the one playing
 * (PRD F-TT-03, 技术方案 §10: the current sentence plus the next few), and
 * when playback stops on its own. Pure, so it is unit-tested on the JVM.
 */
object Prefetch {
  /** Sentences synthesized ahead of the one playing. */
  const val AHEAD = 3

  /**
   * The next sentence to synthesize: the first of [current, current + ahead]
   * (within `count`) that is neither ready nor being made; -1 when there is
   * nothing to do.
   */
  fun next(current: Int, count: Int, have: Set<Int>, ahead: Int = AHEAD): Int {
    if (current < 0 || current >= count) return -1
    val last = minOf(count - 1, current + ahead)
    for (i in current..last) if (i !in have) return i
    return -1
  }

  /** Sentences to drop from the cache: behind the one playing, or too far ahead. */
  fun evict(current: Int, have: Set<Int>, ahead: Int = AHEAD): List<Int> =
    have.filter { it < current || it > current + ahead }.sorted()

  /**
   * Whether playback stops before sentence `index` starts: the sleep timer
   * (`sleepAt`, epoch ms, 0 = off) has run out, or the sentence after
   * `stopAfter` (the end of the chapter, -1 = off) is next.
   */
  fun stopsBefore(index: Int, stopAfter: Int, now: Long, sleepAt: Long): Boolean =
    (sleepAt in 1..now) || (stopAfter in 0 until index)
}
