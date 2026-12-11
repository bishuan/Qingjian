package io.github.bishuan.qingjian.tts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PrefetchTest {
  @Test
  fun synthesizesTheCurrentSentenceThenTheNextThree() {
    assertEquals(0, Prefetch.next(0, 10, emptySet()))
    assertEquals(1, Prefetch.next(0, 10, setOf(0)))
    assertEquals(3, Prefetch.next(0, 10, setOf(0, 1, 2)))
    // Current and three ahead are ready: nothing to do.
    assertEquals(-1, Prefetch.next(0, 10, setOf(0, 1, 2, 3)))
    // A gap is filled first.
    assertEquals(5, Prefetch.next(4, 10, setOf(4, 6)))
  }

  @Test
  fun stopsAtTheEndOfTheQueue() {
    assertEquals(9, Prefetch.next(8, 10, setOf(8)))
    assertEquals(-1, Prefetch.next(8, 10, setOf(8, 9)))
    assertEquals(-1, Prefetch.next(10, 10, emptySet()))
    assertEquals(-1, Prefetch.next(0, 0, emptySet()))
  }

  @Test
  fun dropsAudioBehindOrTooFarAhead() {
    assertEquals(listOf(1, 2, 9), Prefetch.evict(3, setOf(1, 2, 3, 4, 6, 9)))
    assertEquals(emptyList<Int>(), Prefetch.evict(0, setOf(0, 1, 2, 3)))
  }

  @Test
  fun stopsForTheSleepTimerAndTheEndOfTheChapter() {
    val now = 1_000_000L
    assertFalse(Prefetch.stopsBefore(5, -1, now, 0))
    assertTrue(Prefetch.stopsBefore(5, -1, now, now - 1))
    assertFalse(Prefetch.stopsBefore(5, -1, now, now + 60_000))
    // 本章结束: the chapter's last sentence is 7.
    assertFalse(Prefetch.stopsBefore(7, 7, now, 0))
    assertTrue(Prefetch.stopsBefore(8, 7, now, 0))
  }

  @Test
  fun unpacksBelowTheTopFolderLeavingOutUnusedFiles() {
    assertEquals("model.onnx", VoicePacks.packPath("vits-melo-tts-zh_en/model.onnx"))
    assertEquals("dict/jieba.dict.utf8", VoicePacks.packPath("./vits-melo-tts-zh_en/dict/jieba.dict.utf8"))
    assertNull(VoicePacks.packPath("vits-melo-tts-zh_en/"))
    assertNull(VoicePacks.packPath("pack/../../etc/passwd"))
    val skip = listOf("dict/", "espeak-ng-data/", "rule.far", "model.int8.onnx")
    assertTrue(VoicePacks.skipped("dict/jieba.dict.utf8", skip))
    assertTrue(VoicePacks.skipped("dict", skip))
    assertTrue(VoicePacks.skipped("espeak-ng-data/voices/!v/m4", skip))
    assertTrue(VoicePacks.skipped("rule.far", skip))
    assertFalse(VoicePacks.skipped("model.onnx", skip))
    assertFalse(VoicePacks.skipped("dictionary.txt", skip))
    assertFalse(VoicePacks.skipped("lexicon.txt", skip))
  }
}
