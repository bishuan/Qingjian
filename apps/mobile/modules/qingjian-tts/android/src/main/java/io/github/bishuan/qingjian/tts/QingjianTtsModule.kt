package io.github.bishuan.qingjian.tts

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The 听书 native module (apps/mobile/modules/qingjian-tts/index.ts): the
 * player (TtsPlayer: built-in sherpa-onnx engine, the system voice or the
 * cloud voice through the sync server, media session, foreground service)
 * and the voice packs (VoicePacks).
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

    Function("start") { items: List<String>, index: Int, options: Map<String, Any?> ->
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

    Function("append") { items: List<String> -> TtsPlayer.append(items) }

    Function("play") { TtsPlayer.play() }

    Function("pause") { TtsPlayer.pause() }

    Function("seek") { index: Int -> TtsPlayer.seek(index) }

    Function("stop") { TtsPlayer.stop() }

    Function("setSpeed") { speed: Double -> TtsPlayer.setSpeed(speed.toFloat()) }

    Function("setVoice") { voice: Map<String, Any?> -> TtsPlayer.setVoice(voiceOf(voice)) }

    Function("setMeta") { title: String, chapter: String -> TtsPlayer.setMeta(title, chapter) }

    Function("setStopAfter") { index: Int -> TtsPlayer.setStopAfter(index) }

    Function("setSleep") { at: Double -> TtsPlayer.setSleep(at.toLong()) }

    Function("status") { TtsPlayer.status() }

    Function("packStatus") { id: String -> VoicePacks.status(context, id) }

    Function("downloadPack") { spec: Map<String, Any?> ->
      val s = PackSpec(
        id = spec["id"] as String,
        url = spec["url"] as String,
        sha256 = spec["sha256"] as String,
        size = (spec["size"] as Number).toLong(),
        skip = (spec["skip"] as? List<*>)?.filterIsInstance<String>() ?: emptyList(),
      )
      VoicePacks.download(context, s) { body -> sendEvent("onDownload", body) }
    }

    Function("cancelDownload") { id: String -> VoicePacks.cancel(id) }

    Function("deletePack") { id: String -> VoicePacks.delete(context, id) }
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
      ruleFsts = m["ruleFsts"] as? String ?: "",
      sid = (m["sid"] as? Number)?.toInt() ?: 0,
    )
  }
}
