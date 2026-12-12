package io.github.bishuan.qingjian.tts

import android.os.Build
import android.util.Log
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import java.io.File

/**
 * A voice to read with. `system` is Android's own TextToSpeech (offline, no
 * download); `sherpa` is the built-in sherpa-onnx engine over a voice pack
 * unpacked in the App's files (`dir`), its model files named relative to it;
 * `cloud` is the speech endpoint configured on the user's sync server
 * (`server`, signed in with the sync login's `token`; `tag` changes when the
 * server's settings do), read through CloudEngine, with `fallback` the
 * offline voice it hands over to when the server cannot read.
 */
data class VoiceSpec(
  val engine: String,
  val dir: String = "",
  val kind: String = "",
  val model: String = "",
  val tokens: String = "",
  val lexicon: String = "",
  val voices: String = "",
  val ruleFsts: String = "",
  val sid: Int = 0,
  val server: String = "",
  val token: String = "",
  val tag: String = "",
  val fallback: VoiceSpec? = null,
) {
  val builtIn: Boolean get() = engine == "sherpa"

  val cloud: Boolean get() = engine == "cloud"

  /** Voices the player plays as PCM through its AudioTrack (not TextToSpeech). */
  val pcm: Boolean get() = builtIn || cloud

  /** Voices sharing one loaded model differ only in `sid`. */
  val modelKey: String get() = if (cloud) "cloud|$server|$tag|${token.hashCode()}" else "$kind|$dir|$model"

  // Never print the sync token.
  override fun toString(): String = if (cloud) "VoiceSpec(cloud, $server)" else "VoiceSpec($engine, $kind, $dir, $sid)"

  companion object {
    val SYSTEM = VoiceSpec(engine = "system")
  }
}

/** An engine that makes PCM (float, mono) for the player's AudioTrack. */
interface PcmEngine {
  val sampleRate: Int

  /**
   * Synthesizes `text`, handing over the audio as it is made (sherpa-onnx
   * calls back after each clause); stops early when `onChunk` returns false.
   */
  fun synthesize(text: String, sid: Int, speed: Float, onChunk: (FloatArray) -> Boolean)

  fun release()
}

/** sherpa-onnx (Apache-2.0), the built-in offline engine. */
class SherpaEngine(voice: VoiceSpec, threads: Int) : PcmEngine {
  private val tts: OfflineTts

  init {
    val dir = File(voice.dir)
    require(dir.isDirectory) { "voice pack not installed: ${voice.dir}" }
    // Comma-separated file lists, relative to the pack.
    fun files(list: String): String =
      list.split(',').map { it.trim() }.filter { it.isNotEmpty() }.joinToString(",") { File(dir, it).absolutePath }
    val model = when (voice.kind) {
      "kokoro" -> OfflineTtsModelConfig(
        kokoro = OfflineTtsKokoroModelConfig(
          model = files(voice.model),
          voices = files(voice.voices),
          tokens = files(voice.tokens),
          lexicon = files(voice.lexicon),
        ),
        numThreads = threads,
        provider = "cpu",
      )
      "vits" -> OfflineTtsModelConfig(
        vits = OfflineTtsVitsModelConfig(
          model = files(voice.model),
          lexicon = files(voice.lexicon),
          tokens = files(voice.tokens),
        ),
        numThreads = threads,
        provider = "cpu",
      )
      else -> throw IllegalArgumentException("unknown model kind: ${voice.kind}")
    }
    tts = OfflineTts(config = OfflineTtsConfig(model = model, ruleFsts = files(voice.ruleFsts), maxNumSentences = 1))
  }

  override val sampleRate: Int get() = tts.sampleRate()

  override fun synthesize(text: String, sid: Int, speed: Float, onChunk: (FloatArray) -> Boolean) {
    tts.generateWithCallback(text, sid, speed) { samples -> if (onChunk(samples.copyOf())) 1 else 0 }
  }

  override fun release() = tts.release()

  companion object {
    private const val TAG = "QingjianTts"

    @Volatile private var loaded: Boolean? = null

    /**
     * Whether the engine can run on this phone: the APK carries it for
     * arm64-v8a and x86_64 only (32-bit phones read with the system voice).
     */
    fun available(): Boolean {
      loaded?.let { return it }
      val ok = Build.SUPPORTED_ABIS.any { it == "arm64-v8a" || it == "x86_64" } &&
        try {
          System.loadLibrary("sherpa-onnx-jni")
          true
        } catch (t: Throwable) {
          Log.w(TAG, "sherpa-onnx is not available: $t")
          false
        }
      loaded = ok
      return ok
    }
  }
}

/**
 * The E2E stand-in for an engine (files/tts/FAKE_ENGINE on the emulator):
 * silence as long as the sentence would take to read, through the same
 * AudioTrack path as the built-in engine. Never used otherwise.
 */
class FakeEngine : PcmEngine {
  override val sampleRate = 16000

  override fun synthesize(text: String, sid: Int, speed: Float, onChunk: (FloatArray) -> Boolean) {
    val seconds = maxOf(0.6f, text.length * 0.08f) / speed.coerceAtLeast(0.5f)
    val total = (seconds * sampleRate).toInt()
    var made = 0
    while (made < total) {
      val n = minOf(sampleRate / 4, total - made)
      Thread.sleep(20)
      if (!onChunk(FloatArray(n))) return
      made += n
    }
  }

  override fun release() {}
}
