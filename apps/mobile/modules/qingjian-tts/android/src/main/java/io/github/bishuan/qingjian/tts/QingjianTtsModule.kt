package io.github.bishuan.qingjian.tts

import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The 听书 native module (apps/mobile/modules/qingjian-tts/index.ts): the
 * player (TtsPlayer: built-in sherpa-onnx engine, the system voice or the
 * cloud voice through the sync server, media session, foreground service)
 * and the voice packs (VoicePacks).
 *
 * The player's commands are AsyncFunctions: they run in order on Expo's
 * module queue, never on the JS thread, so whatever the player is doing
 * (its lock, a binder call to the system voice or the audio service) the
 * App's UI stays responsive. They never reject: a failure is logged.
 */
class QingjianTtsModule : Module() {
  private val context
    get() = requireNotNull(appContext.reactContext) { "React context is gone" }

  override fun definition() = ModuleDefinition {
    Name("QingjianTts")

    Events("onSentence", "onState", "onError", "onQueueEnd", "onSleep", "onDownload")

    OnCreate {
      TtsPlayer.init(context)
      TtsPlayer.listener = { name, body -> sendEvent(name, body) }
    }

    OnDestroy {
      TtsPlayer.listener = null
    }

    Function("engineAvailable") { SherpaEngine.available() }

    AsyncFunction("start") { items: List<String>, index: Int, options: Map<String, Any?> ->
      quietly("start") {
        TtsPlayer.start(
          items,
          index,
          voiceOf(options["voice"]),
          (options["speed"] as? Number)?.toFloat() ?: 1f,
          options["title"] as? String ?: "",
          options["chapter"] as? String ?: "",
          options["cover"] as? String,
          options["autoplay"] as? Boolean ?: true,
        )
      }
    }

    AsyncFunction("append") { items: List<String> -> quietly("append") { TtsPlayer.append(items) } }

    AsyncFunction("play") { quietly("play") { TtsPlayer.play() } }

    AsyncFunction("pause") { quietly("pause") { TtsPlayer.pause() } }

    AsyncFunction("seek") { index: Int -> quietly("seek") { TtsPlayer.seek(index) } }

    AsyncFunction("stop") { quietly("stop") { TtsPlayer.stop() } }

    AsyncFunction("setSpeed") { speed: Double -> quietly("setSpeed") { TtsPlayer.setSpeed(speed.toFloat()) } }

    AsyncFunction("setVoice") { voice: Map<String, Any?> -> quietly("setVoice") { TtsPlayer.setVoice(voiceOf(voice)) } }

    AsyncFunction("setMeta") { title: String, chapter: String -> quietly("setMeta") { TtsPlayer.setMeta(title, chapter) } }

    AsyncFunction("setStopAfter") { index: Int -> quietly("setStopAfter") { TtsPlayer.setStopAfter(index) } }

    AsyncFunction("setSleep") { at: Double -> quietly("setSleep") { TtsPlayer.setSleep(at.toLong()) } }

    Function("status") { TtsPlayer.status() }

    Function("packStatus") { id: String -> VoicePacks.status(context, id) }

    Function("downloadPack") { spec: Map<String, Any?> ->
      fun urls(m: Map<*, *>): List<String> =
        (m["urls"] as? List<*>)?.filterIsInstance<String>()?.takeIf { it.isNotEmpty() }
          ?: listOfNotNull(m["url"] as? String)
      val s = PackSpec(
        id = spec["id"] as String,
        urls = urls(spec),
        sha256 = spec["sha256"] as String,
        size = (spec["size"] as Number).toLong(),
        skip = (spec["skip"] as? List<*>)?.filterIsInstance<String>() ?: emptyList(),
        extras = (spec["extras"] as? List<*>)?.filterIsInstance<Map<*, *>>()?.map {
          PackFile(
            name = it["name"] as String,
            urls = urls(it),
            sha256 = it["sha256"] as String,
            size = (it["size"] as Number).toLong(),
          )
        } ?: emptyList(),
      )
      VoicePacks.download(context, s) { body -> sendEvent("onDownload", body) }
    }

    Function("cancelDownload") { id: String -> VoicePacks.cancel(id) }

    Function("deletePack") { id: String -> VoicePacks.delete(context, id) }
  }

  private inline fun quietly(what: String, f: () -> Unit) {
    try {
      f()
    } catch (t: Throwable) {
      Log.e("QingjianTts", "$what failed", t)
    }
  }

  private fun voiceOf(v: Any?): VoiceSpec {
    val m = v as? Map<*, *> ?: return VoiceSpec.SYSTEM
    if (m["engine"] == "cloud") {
      val server = (m["server"] as? String)?.trimEnd('/') ?: ""
      // The fallback is always an offline voice.
      val fallback = voiceOf(m["fallback"]).takeIf { !it.cloud } ?: VoiceSpec.SYSTEM
      if (!server.startsWith("http://") && !server.startsWith("https://")) return fallback
      return VoiceSpec(
        engine = "cloud",
        server = server,
        token = m["token"] as? String ?: "",
        tag = m["tag"] as? String ?: "",
        fallback = fallback,
      )
    }
    if (m["engine"] != "sherpa") return VoiceSpec.SYSTEM
    val pack = m["pack"] as? String ?: return VoiceSpec.SYSTEM
    return VoiceSpec(
      engine = "sherpa",
      dir = VoicePacks.dir(context, pack).absolutePath,
      kind = m["kind"] as? String ?: "",
      model = m["model"] as? String ?: "",
      tokens = m["tokens"] as? String ?: "",
      lexicon = m["lexicon"] as? String ?: "",
      voices = m["voices"] as? String ?: "",
      vocoder = m["vocoder"] as? String ?: "",
      ruleFsts = m["ruleFsts"] as? String ?: "",
      sid = (m["sid"] as? Number)?.toInt() ?: 0,
    )
  }
}
