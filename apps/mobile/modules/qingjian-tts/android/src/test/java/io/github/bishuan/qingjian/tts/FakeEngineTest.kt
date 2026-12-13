package io.github.bishuan.qingjian.tts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** The E2E stand-in engine behaves as its marker file asks (maestro/listen-edge.yaml relies on it). */
class FakeEngineTest {
  private fun chunks(e: FakeEngine, text: String): List<Int> {
    val out = ArrayList<Int>()
    e.synthesize(text, 0, 1f) { out.add(it.size); true }
    return out
  }

  @Test
  fun aSlowEngineHandsOverASentenceAtATimeLate() {
    val e = FakeEngine.of("rtf=0.05")
    val t0 = System.nanoTime()
    val c = chunks(e, "第一句话。第二句话！")
    val took = (System.nanoTime() - t0) / 1e9
    assertEquals(2, c.size)
    // 0.4 s of audio each, at RTF 0.05: about 40 ms of work in all.
    assertTrue("took $took s", took >= 0.035)
  }

  @Test
  fun symbolsMakeNoSound() {
    assertEquals(emptyList<Int>(), chunks(FakeEngine.of(""), "※※※ ——"))
    assertEquals(emptyList<Int>(), chunks(FakeEngine.of("rtf=0.01"), "\u200b\u3000…"))
  }

  @Test
  fun aFailingEngineThrows() {
    try {
      chunks(FakeEngine.of(" FAIL\n"), "你好。")
      fail("no failure")
    } catch (_: IllegalStateException) {}
  }

  @Test
  fun anEmptyMarkerIsTheFastEngine() {
    val c = chunks(FakeEngine.of(""), "你好")
    assertTrue(c.isNotEmpty() && c.all { it <= 4000 })
  }
}
