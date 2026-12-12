package io.github.bishuan.qingjian.tts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BufferingTest {
  @Test
  fun keepsMoreAudioAheadTheSlowerTheEngine() {
    assertEquals(15.0, Buffering.aheadTarget(0.1), 1e-9)
    assertEquals(15.0, Buffering.aheadTarget(0.5), 1e-9)
    assertEquals(45.0, Buffering.aheadTarget(1.0), 1e-9)
    assertEquals(Buffering.MAX_AHEAD_S, Buffering.aheadTarget(5.0), 1e-9)
  }

  @Test
  fun synthesizesAheadBySecondsNotBySentences() {
    // Nothing made: the current sentence first.
    assertEquals(0, Buffering.next(0, 10, emptyMap(), 0.2))
    // Gaps are filled in order.
    assertEquals(1, Buffering.next(0, 10, mapOf(0 to 3.0), 0.2))
    assertEquals(5, Buffering.next(4, 10, mapOf(4 to 3.0, 6 to 3.0), 0.2))
    // Short sentences: three ahead are not enough (6 s < 15 s), keep going.
    assertEquals(4, Buffering.next(0, 10, mapOf(0 to 2.0, 1 to 2.0, 2 to 2.0, 3 to 2.0), 0.2))
    // 15 s ready after the one playing: stop.
    assertEquals(-1, Buffering.next(0, 10, mapOf(0 to 2.0, 1 to 8.0, 2 to 7.0), 0.2))
    // A slow engine wants 45 s: the same audio is not enough.
    assertEquals(3, Buffering.next(0, 10, mapOf(0 to 2.0, 1 to 8.0, 2 to 7.0), 1.0))
  }

  @Test
  fun stopsAtTheEndOfTheQueueAndTheSentenceCap() {
    assertEquals(9, Buffering.next(8, 10, mapOf(8 to 1.0), 1.0))
    assertEquals(-1, Buffering.next(8, 10, mapOf(8 to 1.0, 9 to 1.0), 1.0))
    assertEquals(-1, Buffering.next(10, 10, emptyMap(), 1.0))
    assertEquals(-1, Buffering.next(0, 0, emptyMap(), 1.0))
    val tiny = (0..Buffering.MAX_AHEAD_SENTENCES).associateWith { 0.1 }
    assertEquals(-1, Buffering.next(0, 500, tiny, 1.0))
  }

  @Test
  fun dropsAudioBehindOrBeyondTheCap() {
    val far = 3 + Buffering.MAX_AHEAD_SENTENCES + 1
    assertEquals(listOf(1, 2, far), Buffering.evict(3, setOf(1, 2, 3, 4, 6, far)))
    assertEquals(emptyList<Int>(), Buffering.evict(0, setOf(0, 1, 2, 3)))
  }

  @Test
  fun startsASentenceOnlyWhenItPlaysThrough() {
    // All made: go.
    assertTrue(Buffering.canStart(5.0, true, 5.0, 3.0))
    // Nothing made yet: wait.
    assertFalse(Buffering.canStart(0.0, false, 5.0, 0.1))
    // A fast engine starts on its first clause.
    assertTrue(Buffering.canStart(1.2, false, 6.0, 0.1))
    // A slower one waits until the next clause will be there in time.
    assertFalse(Buffering.canStart(1.2, false, 6.0, 0.8))
    assertTrue(Buffering.canStart(2.4, false, 6.0, 0.8))
    // Slower than real time: what is made must cover the shortfall.
    assertFalse(Buffering.canStart(3.0, false, 10.0, 1.5))
    assertTrue(Buffering.canStart(8.0, false, 10.0, 1.5))
    // More made than estimated: the rest is about to come.
    assertTrue(Buffering.canStart(6.5, false, 6.0, 2.0))
  }

  @Test
  fun estimatesByCharactersAndSpeed() {
    assertEquals(4.4, Buffering.estimate(20, 0.22, 1f), 1e-6)
    assertEquals(2.2, Buffering.estimate(20, 0.22, 2f), 1e-6)
  }

  @Test
  fun runsOneThreadPerBigCore() {
    // 4 big + 4 little.
    assertEquals(4, Buffering.threads(8, listOf(1800000L, 1800000, 1800000, 1800000, 2600000, 2600000, 2600000, 2600000)))
    // 2 big + 6 little: two threads, not a little core holding them up.
    assertEquals(2, Buffering.threads(8, listOf(2000000L, 2000000, 2000000, 2000000, 2000000, 2000000, 2600000, 2600000)))
    // 1 prime + 3 big + 4 little.
    assertEquals(4, Buffering.threads(8, listOf(1800000L, 1800000, 1800000, 1800000, 2400000, 2400000, 2400000, 3000000)))
    // Clocks unknown: half the cores, 2 to 4.
    assertEquals(4, Buffering.threads(8, emptyList()))
    assertEquals(3, Buffering.threads(6, emptyList()))
    assertEquals(2, Buffering.threads(4, emptyList()))
    assertEquals(2, Buffering.threads(2, emptyList()))
    assertEquals(1, Buffering.threads(1, emptyList()))
    // All cores alike.
    assertEquals(4, Buffering.threads(8, List(8) { 2200000L }))
  }

  @Test
  fun cutsLongTextAtPunctuation() {
    assertEquals(listOf("短句。"), Buffering.pieces("短句。"))
    val text = "第一句很长很长很长很长很长很长很长很长很长，" + "第二句也不短不短不短不短不短不短不短不短。" + "第三句收尾收尾收尾收尾收尾收尾收尾收尾收尾。"
    val p = Buffering.pieces(text, 30)
    assertEquals(text, p.joinToString(""))
    assertTrue(p.all { it.length <= 30 })
    assertTrue(p.size >= 3)
    // Sentence ends are preferred to commas.
    val q = Buffering.pieces("甲乙丙丁戊己庚辛，壬癸。子丑寅卯辰巳午未，申酉戌亥。", 20)
    assertEquals("甲乙丙丁戊己庚辛，壬癸。", q[0])
    // No punctuation: hard cuts.
    val r = Buffering.pieces("字".repeat(130), 60)
    assertEquals(listOf(60, 60, 10), r.map { it.length })
    // A closing quote stays with its sentence.
    val s = Buffering.pieces("他说：“今天下雨了，我们晚点再走吧。”她点点头说好的好的好的好的好的。", 20)
    assertEquals("他说：“今天下雨了，我们晚点再走吧。”", s[0])
  }

  @Test
  fun measuresTheEngine() {
    val m = Buffering.Meter()
    assertEquals(Buffering.PRIOR_RTF, m.rtf, 1e-9)
    m.work(0.6, 1.2)
    assertEquals(0.5, m.rtf, 1e-9)
    m.work(2.4, 2.0)
    assertTrue(m.rtf > 0.5 && m.rtf < 1.2)
    // Too short to tell.
    val before = m.rtf
    m.work(5.0, 0.01)
    assertEquals(before, m.rtf, 1e-9)
    m.pace(20, 4.0, 1f)
    assertEquals(0.2, m.secPerChar, 1e-9)
    m.pace(20, 2.0, 2f)
    assertEquals(0.2, m.secPerChar, 1e-9)
  }

  /**
   * The player end to end, in simulated time: one synthesis thread making
   * clauses at `rtf`, one playback thread starting sentences when
   * Buffering allows. Returns (stalls inside a sentence, seconds waited
   * between sentences after the first).
   */
  private fun simulate(rtf: Double, sentences: List<List<Double>>): Pair<Int, Double> {
    val meter = Buffering.Meter()
    val made = HashMap<Int, Double>() // seconds made of each sentence
    val done = HashSet<Int>()
    val chars = sentences.map { s -> (s.sum() / Buffering.PRIOR_SEC_PER_CHAR).toInt() }
    var t = 0.0
    var synthIdx = -1
    var synthClause = 0
    var synthBusyUntil = 0.0
    var playing = -1
    var playPos = 0.0 // seconds into the sentence playing
    var current = 0
    var stalls = 0
    var waited = 0.0
    val dt = 0.01
    var wasStalled = false
    while (current < sentences.size) {
      // Synthesis.
      if (t >= synthBusyUntil) {
        if (synthIdx >= 0) {
          val c = sentences[synthIdx][synthClause]
          made[synthIdx] = (made[synthIdx] ?: 0.0) + c
          meter.work(c * rtf, c)
          synthClause++
          if (synthClause >= sentences[synthIdx].size) {
            done.add(synthIdx)
            meter.pace(chars[synthIdx], sentences[synthIdx].sum(), 1f)
            synthIdx = -1
          }
        }
        if (synthIdx < 0) {
          val secs = HashMap<Int, Double>()
          for ((k, v) in made) {
            if (k < current) continue
            secs[k] = if (k in done) v else maxOf(v, Buffering.estimate(chars[k], meter.secPerChar, 1f))
          }
          val n = Buffering.next(current, sentences.size, secs, meter.rtf)
          if (n >= 0) {
            synthIdx = n
            synthClause = 0
            made[n] = 0.0
          }
        }
        if (synthIdx >= 0) synthBusyUntil = t + sentences[synthIdx][synthClause] * rtf
      }
      // Playback.
      if (playing < 0) {
        val m = made[current]
        val total = sentences[current].sum()
        if (m != null && Buffering.canStart(m, current in done, maxOf(m, Buffering.estimate(chars[current], meter.secPerChar, 1f)), meter.rtf)) {
          playing = current
          playPos = 0.0
        } else if (current > 0) {
          waited += dt
        }
        if (total <= 0) current++
      } else {
        val avail = made[playing] ?: 0.0
        if (playPos + dt <= avail + 1e-9) {
          playPos += dt
          wasStalled = false
        } else if (playPos < sentences[playing].sum() - 1e-9) {
          if (!wasStalled) stalls++
          wasStalled = true
        }
        if (playPos >= sentences[playing].sum() - 1e-9) {
          playing = -1
          current++
        }
      }
      t += dt
    }
    return stalls to waited
  }

  private val chapter: List<List<Double>> =
    (0 until 40).map { i -> if (i % 5 == 0) listOf(0.8) else listOf(1.3, 2.1, 1.7, 0.9).take(1 + i % 4) }

  @Test
  fun aFastEngineNeverStalls() {
    val (stalls, waited) = simulate(0.3, chapter)
    assertEquals(0, stalls)
    assertEquals(0.0, waited, 0.05)
  }

  @Test
  fun aNearRealTimeEngineNeverStallsInsideASentence() {
    val (stalls, _) = simulate(0.95, chapter)
    assertEquals(0, stalls)
  }

  @Test
  fun aSlowEngineWaitsBetweenSentencesNotInsideThem() {
    val (stalls, waited) = simulate(1.4, chapter)
    assertEquals(0, stalls)
    // Slower than real time costs waiting, but between sentences.
    assertTrue(waited > 0)
  }
}
