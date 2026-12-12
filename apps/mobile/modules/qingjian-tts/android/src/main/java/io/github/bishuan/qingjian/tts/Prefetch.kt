package io.github.bishuan.qingjian.tts

/**
 * When playback stops on its own (F-TT-04). How far synthesis runs ahead
 * of the sentence playing is Buffering's. Pure, so it is unit-tested on the JVM.
 */
object Prefetch {
  /**
   * Whether playback stops before sentence `index` starts: the sleep timer
   * (`sleepAt`, epoch ms, 0 = off) has run out, or the sentence after
   * `stopAfter` (the end of the chapter, -1 = off) is next.
   */
  fun stopsBefore(index: Int, stopAfter: Int, now: Long, sleepAt: Long): Boolean =
    (sleepAt in 1..now) || (stopAfter in 0 until index)
}
