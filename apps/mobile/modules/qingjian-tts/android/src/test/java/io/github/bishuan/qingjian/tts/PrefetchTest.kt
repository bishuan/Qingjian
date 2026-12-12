package io.github.bishuan.qingjian.tts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PrefetchTest {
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
