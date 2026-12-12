package io.github.bishuan.qingjian.tts

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteOrder
import java.security.MessageDigest

/**
 * Why the cloud voice could not read a sentence. `reason` is what the App
 * tells the user (tts.cloudReasons.<reason>): offline (the sync server did
 * not answer), auth (its login expired), notConfigured (no speech endpoint
 * on the server), decode (audio the phone cannot play), or the server's own
 * reason for the speech service (key, quota, rate, timeout, model, server,
 * bad_response, network, unknown).
 */
class CloudException(val reason: String, message: String) : IOException(message)

/**
 * The cloud voice: each sentence is read by the speech endpoint the user set
 * up on their sync server (POST {server}/api/tts/speak, which holds the API
 * key and caches the audio there). The phone only sends the sync login's
 * bearer token; no AI key ever reaches it. The audio (MP3 from most
 * services, WAV from some) is decoded to PCM and resampled to one rate, so
 * it goes through the same AudioTrack path, prefetch and pause / seek
 * handling as the built-in engine. Recently heard sentences are kept in a
 * small cache in the App's cache folder (`cacheDir`).
 */
class CloudEngine(private val voice: VoiceSpec, private val cacheDir: File) : PcmEngine {
  override val sampleRate = RATE

  override fun synthesize(text: String, sid: Int, speed: Float, onChunk: (FloatArray) -> Boolean) {
    val key = cacheKey(voice.server, voice.tag, speed, text)
    val cached = File(cacheDir, key)
    val bytes = if (cached.isFile) {
      cached.setLastModified(System.currentTimeMillis())
      cached.readBytes()
    } else {
      fetch(text, speed)
    }
    val pcm = try {
      decode(bytes)
    } catch (t: Throwable) {
      cached.delete()
      throw CloudException("decode", "cannot decode the audio (${bytes.size} bytes): ${t.message ?: t}")
    }
    if (!cached.isFile) store(cached, bytes)
    var off = 0
    while (off < pcm.size) {
      val n = minOf(CHUNK, pcm.size - off)
      if (!onChunk(pcm.copyOfRange(off, off + n))) return
      off += n
    }
  }

  override fun release() {}

  private fun fetch(text: String, speed: Float): ByteArray {
    val conn = try {
      (URL("${voice.server}/api/tts/speak").openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 8000
        // The server waits up to its own upstream timeout on a cache miss.
        readTimeout = 45000
        doOutput = true
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Accept", "audio/*, application/problem+json")
        if (voice.token.isNotEmpty()) setRequestProperty("Authorization", "Bearer ${voice.token}")
      }
    } catch (e: Exception) {
      throw CloudException("offline", "bad server address: ${e.message}")
    }
    try {
      val body = JSONObject().put("text", text).put("speed", speed.toDouble()).toString()
      conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
      val code = conn.responseCode
      if (code == 200) {
        val bytes = conn.inputStream.use { it.readBytes() }
        if (bytes.isEmpty()) throw CloudException("bad_response", "empty audio")
        return bytes
      }
      val problem = try {
        conn.errorStream?.use { String(it.readBytes(), Charsets.UTF_8) } ?: ""
      } catch (_: IOException) {
        ""
      }
      throw CloudException(reasonOf(code, problem), "HTTP $code ${problem.take(200)}")
    } catch (e: CloudException) {
      throw e
    } catch (e: IOException) {
      throw CloudException("offline", e.message ?: e.toString())
    } finally {
      conn.disconnect()
    }
  }

  private fun store(file: File, bytes: ByteArray) {
    try {
      cacheDir.mkdirs()
      val tmp = File(cacheDir, "${file.name}.tmp")
      tmp.writeBytes(bytes)
      tmp.renameTo(file)
      trim(cacheDir, CACHE_BYTES)
    } catch (t: Throwable) {
      Log.w(TAG, "cloud cache: $t")
    }
  }

  /** Any audio Android can decode (MP3, AAC, Opus, FLAC…) or a WAV, as mono floats at RATE. */
  private fun decode(bytes: ByteArray): FloatArray {
    Pcm.wav(bytes)?.let { return Pcm.resample(it.samples, it.rate, RATE) }
    cacheDir.mkdirs()
    val scratch = File(cacheDir, "decode.tmp")
    scratch.writeBytes(bytes)
    try {
      val m = decodeWithMediaCodec(scratch)
      return Pcm.resample(m.samples, m.rate, RATE)
    } finally {
      scratch.delete()
    }
  }

  private fun decodeWithMediaCodec(file: File): Pcm.Mono {
    val ex = MediaExtractor()
    try {
      ex.setDataSource(file.absolutePath)
      val track = (0 until ex.trackCount).firstOrNull {
        ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: throw IOException("no audio track")
      ex.selectTrack(track)
      val format = ex.getTrackFormat(track)
      var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      var floatPcm = false
      val codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
      val out = ArrayList<FloatArray>()
      var total = 0
      try {
        codec.configure(format, null, null, 0)
        codec.start()
        val info = MediaCodec.BufferInfo()
        var inputDone = false
        var outputDone = false
        var idle = 0
        while (!outputDone) {
          if (!inputDone) {
            val i = codec.dequeueInputBuffer(10_000)
            if (i >= 0) {
              val buf = codec.getInputBuffer(i)!!
              val n = ex.readSampleData(buf, 0)
              if (n < 0) {
                codec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                inputDone = true
              } else {
                codec.queueInputBuffer(i, 0, n, ex.sampleTime, 0)
                ex.advance()
              }
            }
          }
          when (val o = codec.dequeueOutputBuffer(info, 10_000)) {
            MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
              val f = codec.outputFormat
              rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
              channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
              floatPcm = f.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
                f.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
            }
            MediaCodec.INFO_TRY_AGAIN_LATER -> {
              // A decoder that never ends the stream: give up after ~5 s of nothing.
              if (inputDone && ++idle > 500) throw IOException("decoder stalled")
            }
            else -> if (o >= 0) {
              idle = 0
              val buf = codec.getOutputBuffer(o)
              if (buf != null && info.size > 0) {
                buf.position(info.offset)
                buf.limit(info.offset + info.size)
                val ordered = buf.order(ByteOrder.nativeOrder())
                val mono = if (floatPcm) {
                  val floats = FloatArray(info.size / 4)
                  ordered.asFloatBuffer().get(floats)
                  Pcm.monoFloat(floats, channels)
                } else {
                  val shorts = ShortArray(info.size / 2)
                  ordered.asShortBuffer().get(shorts)
                  Pcm.mono16(shorts, channels)
                }
                out.add(mono)
                total += mono.size
              }
              codec.releaseOutputBuffer(o, false)
              if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
            }
          }
        }
      } finally {
        try {
          codec.stop()
        } catch (_: Throwable) {}
        codec.release()
      }
      if (total == 0) throw IOException("no samples decoded")
      val all = FloatArray(total)
      var at = 0
      for (c in out) {
        c.copyInto(all, at)
        at += c.size
      }
      return Pcm.Mono(all, rate)
    } finally {
      ex.release()
    }
  }

  companion object {
    private const val TAG = "QingjianTts"

    /** Every cloud sentence is played at this rate (what OpenAI's MP3s use). */
    const val RATE = 24000
    private const val CHUNK = RATE / 5

    /** The App's own cache of heard sentences (the server keeps a bigger one). */
    private const val CACHE_BYTES = 48L * 1024 * 1024

    /**
     * The server's problem details carry the reason in `detail` (the AI
     * error kinds); a 401 is an expired sync login, a 404 a server too old
     * to have cloud voices.
     */
    fun reasonOf(code: Int, problem: String): String {
      if (code == 401 || code == 403) return "auth"
      if (code == 404 || code == 405) return "notConfigured"
      val detail = try {
        JSONObject(problem).optString("detail", "")
      } catch (_: Exception) {
        ""
      }
      return when (detail) {
        "not_configured" -> "notConfigured"
        "key", "quota", "rate", "timeout", "model", "server", "bad_response", "network", "unknown" -> detail
        else -> if (code == 429) "rate" else if (code == 504) "timeout" else "server"
      }
    }

    /**
     * One file per sentence, server, speed and server settings (`tag`, the
     * time they were saved, so a changed voice is fetched again).
     */
    fun cacheKey(server: String, tag: String, speed: Float, text: String): String {
      val md = MessageDigest.getInstance("SHA-256")
      md.update("$server\n$tag\n$speed\n$text".toByteArray(Charsets.UTF_8))
      return md.digest().joinToString("") { "%02x".format(it) }
    }

    /** Deletes the least recently heard sentences until the cache is under `max` bytes. */
    fun trim(dir: File, max: Long) {
      val files = dir.listFiles { f -> f.isFile && !f.name.endsWith(".tmp") } ?: return
      var size = files.sumOf { it.length() }
      if (size <= max) return
      for (f in files.sortedBy { it.lastModified() }) {
        if (size <= max * 9 / 10) break
        size -= f.length()
        f.delete()
      }
    }
  }
}
