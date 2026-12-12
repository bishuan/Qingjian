package io.github.bishuan.qingjian.tts

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Plain PCM helpers for the cloud voice (CloudEngine): reading a WAV file,
 * mixing down to mono and resampling to the player's rate. No Android
 * classes, so they are unit-tested on the JVM (PcmTest).
 */
object Pcm {
  /** Audio as float samples in [-1, 1], mono, at `rate` Hz. */
  class Mono(val samples: FloatArray, val rate: Int)

  /**
   * Reads a RIFF/WAVE file with 8-, 16-, 24- or 32-bit integer PCM or
   * 32-bit float samples; null when it is not one (an MP3, a broken file).
   */
  fun wav(bytes: ByteArray): Mono? {
    if (bytes.size < 44) return null
    val b = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    if (ascii(bytes, 0) != "RIFF" || ascii(bytes, 8) != "WAVE") return null
    var pos = 12
    var format = -1
    var channels = 0
    var rate = 0
    var bits = 0
    while (pos + 8 <= bytes.size) {
      val id = ascii(bytes, pos)
      // Streamed WAVs may carry 0 or 0xFFFFFFFF as the data size: up to the end then.
      var size = b.getInt(pos + 4).toLong() and 0xFFFFFFFFL
      val body = pos + 8
      if (size <= 0 || body + size > bytes.size) size = (bytes.size - body).toLong()
      when (id) {
        "fmt " -> {
          if (size < 16) return null
          format = b.getShort(body).toInt() and 0xFFFF
          channels = b.getShort(body + 2).toInt() and 0xFFFF
          rate = b.getInt(body + 4)
          bits = b.getShort(body + 14).toInt() and 0xFFFF
          // WAVE_FORMAT_EXTENSIBLE: the real format is the sub-format GUID's first two bytes.
          if (format == 0xFFFE && size >= 26) format = b.getShort(body + 24).toInt() and 0xFFFF
        }
        "data" -> {
          if (channels <= 0 || rate <= 0) return null
          val frame = channels * (bits / 8)
          if (frame <= 0) return null
          val frames = (size / frame).toInt()
          val out = FloatArray(frames)
          for (f in 0 until frames) {
            var sum = 0f
            for (c in 0 until channels) sum += sample(b, body + f * frame + c * (bits / 8), format, bits) ?: return null
            out[f] = sum / channels
          }
          return Mono(out, rate)
        }
      }
      pos = body + size.toInt() + (size.toInt() and 1)
    }
    return null
  }

  private fun sample(b: ByteBuffer, at: Int, format: Int, bits: Int): Float? = when {
    format == 1 && bits == 8 -> ((b.get(at).toInt() and 0xFF) - 128) / 128f
    format == 1 && bits == 16 -> b.getShort(at) / 32768f
    format == 1 && bits == 24 -> {
      val v = (b.get(at).toInt() and 0xFF) or ((b.get(at + 1).toInt() and 0xFF) shl 8) or (b.get(at + 2).toInt() shl 16)
      v / 8388608f
    }
    format == 1 && bits == 32 -> b.getInt(at) / 2147483648f
    format == 3 && bits == 32 -> b.getFloat(at)
    else -> null
  }

  private fun ascii(bytes: ByteArray, at: Int): String =
    if (at + 4 > bytes.size) "" else String(bytes, at, 4, Charsets.US_ASCII)

  /** Interleaved 16-bit samples (what MediaCodec decoders put out) mixed down to mono floats. */
  fun mono16(pcm: ShortArray, channels: Int): FloatArray {
    val ch = channels.coerceAtLeast(1)
    val frames = pcm.size / ch
    val out = FloatArray(frames)
    for (f in 0 until frames) {
      var sum = 0f
      for (c in 0 until ch) sum += pcm[f * ch + c] / 32768f
      out[f] = sum / ch
    }
    return out
  }

  /** Interleaved float samples mixed down to mono. */
  fun monoFloat(pcm: FloatArray, channels: Int): FloatArray {
    val ch = channels.coerceAtLeast(1)
    if (ch == 1) return pcm
    val frames = pcm.size / ch
    val out = FloatArray(frames)
    for (f in 0 until frames) {
      var sum = 0f
      for (c in 0 until ch) sum += pcm[f * ch + c]
      out[f] = sum / ch
    }
    return out
  }

  /** Linear-interpolation resampling: plenty for speech going into the player's AudioTrack. */
  fun resample(src: FloatArray, from: Int, to: Int): FloatArray {
    if (from == to || src.isEmpty() || from <= 0 || to <= 0) return src
    val n = (src.size.toLong() * to / from).toInt().coerceAtLeast(1)
    val out = FloatArray(n)
    val step = from.toDouble() / to
    for (i in 0 until n) {
      val x = i * step
      val j = x.toInt()
      val k = minOf(j + 1, src.size - 1)
      val t = (x - j).toFloat()
      out[i] = src[minOf(j, src.size - 1)] * (1 - t) + src[k] * t
    }
    return out
  }
}
