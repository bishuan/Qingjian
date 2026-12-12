package io.github.bishuan.qingjian.tts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.file.Files

class PcmTest {
  private fun wav(rate: Int, channels: Int, samples: ShortArray, extraChunk: Boolean = false): ByteArray {
    val data = samples.size * 2
    val extra = if (extraChunk) 8 + 4 else 0
    val b = ByteBuffer.allocate(44 + extra + data).order(ByteOrder.LITTLE_ENDIAN)
    b.put("RIFF".toByteArray()).putInt(36 + extra + data).put("WAVE".toByteArray())
    b.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(channels.toShort()).putInt(rate)
      .putInt(rate * channels * 2).putShort((channels * 2).toShort()).putShort(16)
    if (extraChunk) b.put("LIST".toByteArray()).putInt(4).put("INFO".toByteArray())
    b.put("data".toByteArray()).putInt(data)
    for (s in samples) b.putShort(s)
    return b.array()
  }

  @Test
  fun readsA16BitMonoWav() {
    val m = Pcm.wav(wav(8000, 1, shortArrayOf(0, 16384, -32768)))!!
    assertEquals(8000, m.rate)
    assertEquals(3, m.samples.size)
    assertEquals(0.5f, m.samples[1], 1e-4f)
    assertEquals(-1f, m.samples[2], 1e-4f)
  }

  @Test
  fun mixesStereoDownAndSkipsOtherChunks() {
    val m = Pcm.wav(wav(24000, 2, shortArrayOf(16384, 0, -16384, -16384), extraChunk = true))!!
    assertEquals(2, m.samples.size)
    assertEquals(0.25f, m.samples[0], 1e-4f)
    assertEquals(-0.5f, m.samples[1], 1e-4f)
  }

  @Test
  fun anythingElseIsNotAWav() {
    // An MP3 frame header, and the fake speech service's "broken" answer.
    assertNull(Pcm.wav(ByteArray(64) { if (it == 0) 0xFF.toByte() else 0xFB.toByte() }))
    assertNull(Pcm.wav("not audio at all, really not audio at all, no".toByteArray()))
  }

  @Test
  fun resamplesToThePlayerRate() {
    val src = FloatArray(8000) { 0.25f }
    val out = Pcm.resample(src, 8000, 24000)
    assertEquals(24000, out.size)
    assertEquals(0.25f, out[12345], 1e-6f)
    assertTrue(Pcm.resample(src, 24000, 24000) === src)
    assertEquals(4000, Pcm.resample(src, 48000, 24000).size)
  }

  @Test
  fun mixesInterleavedDecoderOutput() {
    assertEquals(0.25f, Pcm.mono16(shortArrayOf(16384, 0), 2)[0], 1e-4f)
    assertEquals(0.5f, Pcm.monoFloat(floatArrayOf(1f, 0f), 2)[0], 1e-6f)
  }

  @Test
  fun cacheKeysDependOnEverythingThatChangesTheAudio() {
    val k = CloudEngine.cacheKey("http://s", "1", 1f, "你好")
    assertEquals(64, k.length)
    assertEquals(k, CloudEngine.cacheKey("http://s", "1", 1f, "你好"))
    assertNotEquals(k, CloudEngine.cacheKey("http://s", "2", 1f, "你好"))
    assertNotEquals(k, CloudEngine.cacheKey("http://s", "1", 1.5f, "你好"))
    assertNotEquals(k, CloudEngine.cacheKey("http://t", "1", 1f, "你好"))
    assertNotEquals(k, CloudEngine.cacheKey("http://s", "1", 1f, "你好。"))
  }

  @Test
  fun trimDropsTheLeastRecentlyHeard() {
    val dir = Files.createTempDirectory("tts-cloud").toFile()
    try {
      for (i in 0 until 10) {
        File(dir, "f$i").apply {
          writeBytes(ByteArray(100))
          setLastModified(1_000_000L + i * 1000)
        }
      }
      CloudEngine.trim(dir, 500)
      val left = dir.listFiles()!!.map { it.name }.sorted()
      assertEquals(listOf("f6", "f7", "f8", "f9"), left)
    } finally {
      dir.deleteRecursively()
    }
  }
}
