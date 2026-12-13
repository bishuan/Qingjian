package io.github.bishuan.qingjian.tts

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import java.io.File
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock

/** One sentence (`chars` long) of audio, filled in by the synthesis thread while it plays. */
class SentenceAudio(val sampleRate: Int, val chars: Int = 0) {
  private val chunks = ArrayList<FloatArray>()
  private var done = false
  @Volatile var failed: Throwable? = null
    private set

  /** Samples made so far. */
  @Volatile var frames = 0L
    private set

  /** All of it is made (or failed). */
  @Volatile var complete = false
    private set

  /** Seconds of audio made so far. */
  val seconds: Double get() = frames.toDouble() / sampleRate

  @Synchronized fun add(chunk: FloatArray) {
    if (chunk.isNotEmpty()) chunks.add(chunk)
    frames += chunk.size
    (this as Object).notifyAll()
  }

  @Synchronized fun finish(error: Throwable?) {
    done = true
    failed = error
    complete = true
    (this as Object).notifyAll()
  }

  /** Chunk `i`, waiting up to `waitMs` for it; null if it is not there (yet). */
  @Synchronized fun take(i: Int, waitMs: Long): FloatArray? {
    if (i >= chunks.size && !done) (this as Object).wait(waitMs)
    return chunks.getOrNull(i)
  }

  /** No chunk `i` will ever come. */
  @Synchronized fun endsAt(i: Int): Boolean = done && i >= chunks.size
}

/**
 * The 听书 player (PRD §4.5): a queue of sentences read one after another by
 * the built-in sherpa-onnx engine (PCM into an AudioTrack, the next sentences
 * synthesized ahead) or by the system voice (TextToSpeech), with a media
 * session for the lock screen and notification (TtsService keeps the
 * process in the foreground). Events go to JS through `listener`: the
 * sentence being read, the state, errors and the end of the queue.
 *
 * Threads: callers (the Expo module, media buttons) only change state under
 * `lock`; `synth` makes audio; `play` writes it to the AudioTrack. The
 * `epoch` counter invalidates audio and work started before a seek, a voice
 * or a speed change. Synthesis keeps seconds of audio ready ahead, more the
 * slower the engine is on this phone, and a sentence starts only once it
 * will play through without waiting for the engine (Buffering): one
 * AudioTrack plays sentence after sentence, so only the voice's own pause
 * lies between them.
 */
object TtsPlayer {
  private const val TAG = "QingjianTts"
  private const val PIECE = 2048

  /** The system voice has this long to start a sentence before listening pauses (no endless 准备中). */
  private const val SYSTEM_ANSWER_MS = 15_000L

  private lateinit var app: Context
  private val lock = ReentrantLock()
  private val changed = lock.newCondition()

  private val items = ArrayList<String>()
  private var index = 0
  private var active = false
  private var playing = false
  private var epoch = 0
  private var speed = 1f
  private var voice = VoiceSpec.SYSTEM
  private var fake = false
  private var fakeSpec = ""

  // No sentence has started since the last start, seek, voice or speed change.
  private var fresh = true
  private var stopAfter = -1
  private var sleepAt = 0L
  private var state = "idle"
  private var title = ""
  private var subtitle = ""
  private var cover: Bitmap? = null
  private val audio = HashMap<Int, SentenceAudio>()

  // How fast the loaded engine is on this phone (lock held to read or change).
  private var meter = Buffering.Meter()
  private var meterKey = ""

  private var engine: PcmEngine? = null
  private var engineKey = ""
  private var track: AudioTrack? = null
  private var trackRate = 0
  private var speaker: TextToSpeech? = null
  private var speakerReady = false
  private var speakerFailed = false

  private var session: MediaSession? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var focus: AudioFocusRequest? = null
  private var resumeOnFocus = false
  private var noisyRegistered = false
  private val main = Handler(Looper.getMainLooper())

  @Volatile var listener: ((String, Map<String, Any?>) -> Unit)? = null

  private fun emit(name: String, body: Map<String, Any?>) {
    try {
      listener?.invoke(name, body)
    } catch (t: Throwable) {
      Log.w(TAG, "event $name: $t")
    }
  }

  fun init(context: Context) {
    if (::app.isInitialized) return
    app = context.applicationContext
    // The engine's own worker threads start from the synthesis thread and
    // share its priority: ordinary, never above the App's UI and JS (in
    // v0.3.1 they ran at display priority and a slow phone's UI starved
    // while the engine worked); keeping audio ready ahead is what keeps
    // listening smooth. Playback (mostly asleep in AudioTrack.write) runs
    // at audio priority.
    Thread({
      android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DEFAULT)
      synthLoop()
    }, "qj-tts-synth").apply { isDaemon = true }.start()
    Thread({
      android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO)
      playLoop()
    }, "qj-tts-play").apply {
      isDaemon = true
      priority = Thread.MAX_PRIORITY
    }.start()
  }

  // ---- commands (any thread) ----

  /** Starts a new session: these sentences, from `start`. */
  fun start(
    sentences: List<String>,
    start: Int,
    v: VoiceSpec,
    spd: Float,
    bookTitle: String,
    chapter: String,
    coverPath: String?,
    autoplay: Boolean,
  ) {
    lock.lock()
    try {
      val marker = File(app.filesDir, "tts/FAKE_ENGINE")
      fake = marker.exists()
      fakeSpec = if (fake) (try { marker.readText().trim() } catch (_: Throwable) { "" }) else ""
      if (fake) Log.i(TAG, "E2E: the fake engine stands in for every voice ($fakeSpec)")
      items.clear()
      items.addAll(sentences)
      index = start.coerceIn(0, maxOf(0, items.size - 1))
      speed = spd
      voice = v
      stopAfter = -1
      sleepAt = 0
      title = bookTitle
      subtitle = chapter
      active = true
      restartLocked()
      playing = false
      if (autoplay) playLocked() else setState("paused")
    } finally {
      lock.unlock()
    }
    loadCover(coverPath)
    TtsService.start(app)
    emit("onSentence", mapOf("index" to index))
  }

  fun append(sentences: List<String>) = locked {
    val wasEnded = state == "ended"
    items.addAll(sentences)
    if (wasEnded && index < items.size) playLocked()
    changed.signalAll()
  }

  fun play() = locked { if (active) playLocked() }

  fun pause() = locked { pauseLocked("paused") }

  fun toggle() = locked { if (playing) pauseLocked("paused") else if (active) playLocked() }

  fun seek(to: Int) {
    val i = locked {
      if (!active || items.isEmpty()) return@locked -1
      index = to.coerceIn(0, items.size - 1)
      restartLocked()
      if (playing) resumeLocked()
      index
    }
    if (i >= 0) emit("onSentence", mapOf("index" to i))
  }

  fun next() = seek(locked { index } + 1)

  fun prev() = seek(locked { index } - 1)

  fun setSpeed(s: Float) = locked {
    if (s == speed) return@locked
    speed = s
    restartLocked()
    if (playing) resumeLocked()
  }

  fun setVoice(v: VoiceSpec) = locked {
    if (v == voice) return@locked
    voice = v
    restartLocked()
    if (playing) resumeLocked()
  }

  fun setMeta(bookTitle: String, chapter: String) {
    locked {
      title = bookTitle
      subtitle = chapter
    }
    updateSession()
  }

  fun setStopAfter(i: Int) = locked { stopAfter = i }

  fun setSleep(at: Long) = locked {
    sleepAt = at
    changed.signalAll()
  }

  /** Ends the session: stops, frees the engine, drops the notification. */
  fun stop() {
    locked {
      active = false
      playing = false
      items.clear()
      index = 0
      // Wakes the synthesis thread, which frees the model (only it uses the model).
      restartLocked()
      setState("idle")
    }
    releaseAudio()
    main.post {
      session?.isActive = false
      session?.release()
      session = null
    }
    TtsService.stop(app)
  }

  fun status(): Map<String, Any?> = locked {
    mapOf(
      "active" to active,
      "playing" to playing,
      "state" to state,
      "index" to index,
      "count" to items.size,
      "speed" to speed.toDouble(),
    )
  }

  // ---- internals (lock held unless noted) ----

  private inline fun <T> locked(f: () -> T): T {
    lock.lock()
    try {
      return f()
    } finally {
      lock.unlock()
    }
  }

  // The fake engine (E2E) stands in for the offline voices; the cloud voice
  // still goes to the server, so an E2E run can test it against a fake
  // speech service behind a real server.
  private val pcm: Boolean get() = fake || voice.pcm

  private fun setState(s: String) {
    if (s == state) return
    state = s
    val i = index
    main.post {
      emit("onState", mapOf("state" to s, "index" to i))
      updateSession()
    }
  }

  /** Throws away audio and work for the old position, voice or speed. */
  private fun restartLocked() {
    epoch++
    fresh = true
    audio.clear()
    track?.let {
      try {
        it.pause()
        it.flush()
      } catch (_: Throwable) {}
    }
    speaker?.stop()
    changed.signalAll()
  }

  private fun playLocked() {
    if (items.isEmpty()) return
    if (index >= items.size) index = items.size - 1
    playing = true
    acquireFocus()
    keepAwake(true)
    resumeLocked()
  }

  /** Starts (or continues) sound at the current sentence. */
  private fun resumeLocked() {
    if (pcm) {
      track?.play()
      setState("loading")
    } else {
      setState("loading")
      speakCurrentLocked()
    }
    changed.signalAll()
  }

  private fun pauseLocked(s: String) {
    playing = false
    track?.let {
      try {
        it.pause()
      } catch (_: Throwable) {}
    }
    if (!pcm) {
      // TextToSpeech cannot pause: the sentence starts over on resume.
      epoch++
      speaker?.stop()
    }
    keepAwake(false)
    setState(s)
    changed.signalAll()
  }

  // ---- built-in engine: synthesis thread ----

  private class Job(val epoch: Int, val index: Int, val text: String, val voice: VoiceSpec, val speed: Float)

  private fun synthLoop() {
    while (true) {
      try {
        synthStep()
      } catch (t: Throwable) {
        Log.e(TAG, "synthesis thread", t)
      }
    }
  }

  private fun synthStep() {
    val job = locked {
      var j: Job? = null
      while (j == null) {
        // The session ended: free the model (hundreds of MB) on this thread.
        if (!active && engine != null) return@locked null
        if (active && pcm) {
          val i = Buffering.next(index, items.size, aheadSecondsLocked(), meter.rtf)
          if (i >= 0) j = Job(epoch, i, items[i], voice, speed)
        }
        if (j == null) changed.await()
      }
      j
    }
    if (job == null) {
      val old = engine
      engine = null
      engineKey = ""
      old?.let { synchronizedRelease(it) }
      return
    }
    val eng = try {
      engineFor(job.voice)
    } catch (t: Throwable) {
      voiceFailed(job.epoch, t)
      return
    }
    val sa = SentenceAudio(eng.sampleRate, job.text.length)
    val current = locked {
      if (epoch != job.epoch) return@locked false
      if (meterKey != engineKey) {
        meter = Buffering.Meter()
        meterKey = engineKey
      }
      audio[job.index] = sa
      changed.signalAll()
      true
    }
    if (!current) return
    val started = System.nanoTime()
    var last = started
    var going = true
    try {
      // Long sentences go to the engine in pieces cut at punctuation, so
      // audio comes a clause at a time; the cloud voice reads (and caches)
      // whole sentences.
      val pieces = if (eng is CloudEngine) listOf(job.text) else Buffering.pieces(job.text)
      for (piece in pieces) {
        if (!going) break
        eng.synthesize(piece, job.voice.sid, job.speed) { chunk ->
          val now = System.nanoTime()
          val work = (now - last) / 1e9
          last = now
          sa.add(chunk)
          going = locked {
            if (epoch != job.epoch) return@locked false
            meter.work(work, chunk.size.toDouble() / eng.sampleRate)
            true
          }
          going
        }
      }
      sa.finish(null)
    } catch (t: Throwable) {
      sa.finish(t)
    }
    locked {
      if (epoch != job.epoch || sa.failed != null) return@locked
      meter.pace(job.text.length, sa.seconds, job.speed)
      val took = (System.nanoTime() - started) / 1e9
      Log.i(
        TAG,
        "sentence ${job.index}: %.1f s of audio in %.1f s (RTF %.2f, average %.2f), %.0f s ready ahead".format(
          sa.seconds, took, if (sa.seconds > 0) took / sa.seconds else 0.0, meter.rtf,
          aheadSecondsLocked().filterKeys { it > index }.values.sum(),
        ),
      )
    }
  }

  /** Seconds of each sentence ready or being made: known when made, estimated while it is. */
  private fun aheadSecondsLocked(): Map<Int, Double> {
    val out = HashMap<Int, Double>(audio.size * 2)
    for ((i, a) in audio) out[i] = if (a.complete) a.seconds else maxOf(a.seconds, estimateLocked(a))
    return out
  }

  private fun estimateLocked(a: SentenceAudio): Double = Buffering.estimate(a.chars, meter.secPerChar, speed)

  /** The engine for a voice, loading its model when it changes (seconds; not under the lock). */
  private fun engineFor(v: VoiceSpec): PcmEngine {
    if (v.cloud) {
      val key = v.modelKey
      engine?.let { if (engineKey == key) return it }
      engine?.let { synchronizedRelease(it) }
      return CloudEngine(v, File(app.cacheDir, "tts-cloud")).also {
        engine = it
        engineKey = key
      }
    }
    if (fake) {
      val key = "fake|$fakeSpec"
      engine?.takeIf { it is FakeEngine && engineKey == key }?.let { return it }
      return FakeEngine.of(fakeSpec).also {
        engine = it
        engineKey = key
      }
    }
    val key = v.modelKey
    engine?.let { if (engineKey == key) return it }
    locked { if (playing) setState("loading") }
    engine?.let { synchronizedRelease(it) }
    engine = null
    if (!SherpaEngine.available()) throw IllegalStateException("the built-in engine is not available on this phone")
    val t0 = System.currentTimeMillis()
    val cores = Runtime.getRuntime().availableProcessors()
    val threads = Buffering.threads(cores, perCore(cores, "cpufreq/cpuinfo_max_freq"), perCore(cores, "cpu_capacity"))
    val e = SherpaEngine(v, threads)
    Log.i(TAG, "loaded ${v.kind} ${File(v.dir).name} in ${System.currentTimeMillis() - t0} ms ($threads threads, ${e.sampleRate} Hz)")
    engine = e
    engineKey = key
    return e
  }

  /** A number each core's sysfs file tells (top clock, capacity), 0 where it does not; empty on any trouble. */
  private fun perCore(cores: Int, file: String): List<Long> = try {
    (0 until cores).map { c ->
      File("/sys/devices/system/cpu/cpu$c/$file").takeIf { it.canRead() }
        ?.readText()?.trim()?.toLongOrNull() ?: 0L
    }
  } catch (_: Throwable) {
    emptyList()
  }

  private fun synchronizedRelease(e: PcmEngine) {
    try {
      e.release()
    } catch (t: Throwable) {
      Log.w(TAG, "release: $t")
    }
  }

  /**
   * The voice failed: the built-in engine carries on with the system voice
   * (DRD §8); the cloud voice with its offline fallback (the built-in engine
   * or the system voice), so listening never depends on the network. JS
   * hears why (`reason` for the cloud voice).
   */
  private fun voiceFailed(e: Int, t: Throwable) {
    val result = locked {
      // `pcm`, not `voice.pcm`: the E2E stand-in engine reads for the system
      // voice too, and when it fails that voice has to take over for real
      // (checking the voice alone left the sentence at 准备中 for ever).
      if (epoch != e || !pcm) return@locked null
      val wasCloud = voice.cloud
      if (wasCloud) {
        Log.w(TAG, "cloud voice failed; falling back to ${voice.fallback ?: VoiceSpec.SYSTEM}: ${t.message}")
        voice = voice.fallback?.takeIf { !it.cloud } ?: VoiceSpec.SYSTEM
      } else {
        Log.e(TAG, "built-in engine failed; falling back to the system voice", t)
        voice = VoiceSpec.SYSTEM
        fake = false
      }
      restartLocked()
      if (playing) resumeLocked()
      wasCloud
    } ?: return
    if (result) {
      emit(
        "onError",
        mapOf(
          "code" to "cloud",
          "reason" to ((t as? CloudException)?.reason ?: "unknown"),
          "message" to (t.message ?: t.toString()),
          "fellBack" to true,
        ),
      )
    } else {
      emit("onError", mapOf("code" to "engine", "message" to (t.message ?: t.toString()), "fellBack" to true))
    }
  }

  // ---- built-in engine: playback thread ----

  private fun playLoop() {
    while (true) {
      try {
        playStep()
      } catch (t: Throwable) {
        Log.e(TAG, "playback thread", t)
        Thread.sleep(200)
      }
    }
  }

  private fun playStep() {
    // Wait for a sentence to play.
    val (e, i) = locked {
      while (!(active && playing && pcm && index < items.size)) changed.await()
      epoch to index
    }
    if (locked { Prefetch.stopsBefore(index, stopAfter, System.currentTimeMillis(), sleepAt) }) {
      stopOnItsOwn(e)
      return
    }
    // Its audio (the synthesis thread is on it), once enough is made to
    // play the next seconds of it through: a phone slower than real time
    // waits here, between sentences, rather than in the middle of one; but
    // only for a moment (Buffering.canStart: at most a few seconds once
    // there is sound, whatever the sentence).
    val due = System.nanoTime()
    val sa = locked {
      while (epoch == e && playing) {
        val a = audio[i]
        val waited = (System.nanoTime() - due) / 1e9
        if (a != null &&
          Buffering.canStart(a.seconds, a.complete, maxOf(a.seconds, estimateLocked(a)), meter.rtf, waited, fresh)
        ) {
          return@locked a
        }
        setState("loading")
        changed.await(100, TimeUnit.MILLISECONDS)
      }
      null
    } ?: return
    val t = trackFor(sa.sampleRate) ?: return
    var n = 0
    var announced = false
    while (true) {
      if (!waitWhilePaused(e)) return
      val chunk = sa.take(n, 100)
      if (chunk == null) {
        if (sa.endsAt(n)) break
        if (!announced) locked { if (epoch == e) setState("loading") }
        continue
      }
      if (!announced) {
        announced = true
        val ok = locked {
          if (epoch != e) return@locked false
          fresh = false
          setState("playing")
          true
        }
        if (!ok) return
        emit("onSentence", mapOf("index" to i))
      }
      if (!write(t, chunk, e)) return
      n++
    }
    sa.failed?.let { if (n == 0) return voiceFailed(e, it) }
    finished(e, i, sa.sampleRate)
  }

  /** Blocks while paused; false when the position changed meanwhile. */
  private fun waitWhilePaused(e: Int): Boolean = locked {
    while (epoch == e && active && !playing) changed.await()
    epoch == e && active
  }

  /** Writes a chunk in pieces, so a pause or seek takes effect quickly. */
  private fun write(t: AudioTrack, chunk: FloatArray, e: Int): Boolean {
    var off = 0
    while (off < chunk.size) {
      if (!waitWhilePaused(e)) return false
      val n = minOf(PIECE, chunk.size - off)
      val w = t.write(chunk, off, n, AudioTrack.WRITE_BLOCKING)
      if (w < 0) {
        Log.w(TAG, "AudioTrack.write: $w")
        return false
      }
      off += w
    }
    return true
  }

  /** A sentence has been handed to the AudioTrack: move on. */
  private fun finished(e: Int, i: Int, rate: Int) {
    val end = locked {
      if (epoch != e) return@locked false
      audio.remove(i)
      for (k in Buffering.evict(i + 1, audio.keys)) audio.remove(k)
      index = i + 1
      changed.signalAll()
      index >= items.size
    }
    if (end) {
      // Let the last sentence play out of the track's buffer.
      drain(rate)
      val ended = locked {
        if (epoch != e || index < items.size) return@locked false
        playing = false
        keepAwake(false)
        index = items.size - 1
        setState("ended")
        true
      }
      if (ended) emit("onQueueEnd", mapOf("count" to locked { items.size }))
    }
  }

  /** The sleep timer ran out, or the chapter ended (F-TT-04). */
  private fun stopOnItsOwn(e: Int) {
    drain(trackRate)
    val sleep = locked {
      if (epoch != e) return@locked null
      val bySleep = sleepAt in 1..System.currentTimeMillis()
      sleepAt = 0
      stopAfter = -1
      pauseLocked("paused")
      if (bySleep) "timer" else "chapter"
    } ?: return
    emit("onSleep", mapOf("reason" to sleep))
  }

  private fun drain(rate: Int) {
    val t = track ?: return
    if (rate <= 0) return
    val ms = (t.bufferSizeInFrames * 1000L / rate).coerceIn(50, 1500)
    Thread.sleep(ms)
  }

  private fun trackFor(rate: Int): AudioTrack? {
    track?.let { if (trackRate == rate) return it }
    track?.release()
    track = null
    val min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
    val t = AudioTrack.Builder()
      .setAudioAttributes(attributes)
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
          .setSampleRate(rate)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build(),
      )
      .setTransferMode(AudioTrack.MODE_STREAM)
      // Half a second of float samples: room for a hiccup on a busy phone
      // (pause and seek act on the track at once whatever its size).
      .setBufferSizeInBytes(maxOf(min, rate / 2 * 4))
      .build()
    if (t.state != AudioTrack.STATE_INITIALIZED) {
      t.release()
      Log.e(TAG, "AudioTrack at $rate Hz did not initialize")
      return null
    }
    t.play()
    track = t
    trackRate = rate
    return t
  }

  private val attributes: AudioAttributes =
    AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
      .build()

  private fun releaseAudio() {
    locked {
      track?.let {
        try {
          it.pause()
          it.flush()
          it.release()
        } catch (_: Throwable) {}
      }
      track = null
      trackRate = 0
      speaker?.shutdown()
      speaker = null
      speakerReady = false
      speakerFailed = false
      keepAwake(false)
      abandonFocus()
    }
  }

  // ---- system voice ----

  private fun speakCurrentLocked() {
    if (speakerFailed) {
      pauseLocked("paused")
      emit("onError", mapOf("code" to "system", "message" to "no system voice", "fellBack" to false))
      return
    }
    val sp = speaker ?: createSpeaker()
    val e = epoch
    val i = index
    main.postDelayed({ systemSilent(e, i) }, SYSTEM_ANSWER_MS)
    if (!speakerReady) return // speaks once it is ready
    if (index >= items.size) return
    sp.setSpeechRate(speed)
    sp.speak(items[index], TextToSpeech.QUEUE_FLUSH, Bundle(), "qj:$epoch:$index")
  }

  /**
   * The system voice never started sentence `i` (no engine answering, an
   * engine stuck starting up): pause rather than show 准备中 for ever, and
   * tell JS (the user can pick another voice or try again).
   */
  private fun systemSilent(e: Int, i: Int) {
    val stuck = locked {
      if (e != epoch || i != index || pcm || !playing || state != "loading") return@locked false
      Log.w(TAG, "the system voice did not start sentence $i within $SYSTEM_ANSWER_MS ms; pausing")
      pauseLocked("paused")
      true
    }
    if (stuck) emit("onError", mapOf("code" to "system", "message" to "the system voice did not answer", "fellBack" to false))
  }

  private fun createSpeaker(): TextToSpeech {
    lateinit var sp: TextToSpeech
    sp = TextToSpeech(app) { status ->
      locked {
        if (speaker !== sp) return@locked
        if (status == TextToSpeech.SUCCESS) {
          val zh = sp.setLanguage(Locale.SIMPLIFIED_CHINESE)
          if (zh < TextToSpeech.LANG_AVAILABLE) Log.w(TAG, "the system voice has no Chinese ($zh)")
          sp.setAudioAttributes(attributes)
          speakerReady = true
          if (playing && !pcm) speakCurrentLocked()
        } else {
          Log.e(TAG, "no system TextToSpeech engine ($status)")
          speakerFailed = true
          if (playing && !pcm) speakCurrentLocked()
        }
      }
    }
    sp.setOnUtteranceProgressListener(
      object : UtteranceProgressListener() {
        override fun onStart(id: String) {
          val (e, i) = parse(id) ?: return
          val ok = locked {
            if (e != epoch || i != index) return@locked false
            setState("playing")
            true
          }
          if (ok) emit("onSentence", mapOf("index" to i))
        }

        override fun onDone(id: String) {
          val (e, i) = parse(id) ?: return
          systemFinished(e, i)
        }

        @Deprecated("Deprecated in Java")
        override fun onError(id: String) = onError(id, -1)

        override fun onError(id: String, code: Int) {
          val (e, _) = parse(id) ?: return
          val failed = locked {
            if (e != epoch) return@locked false
            pauseLocked("paused")
            true
          }
          if (failed) emit("onError", mapOf("code" to "system", "message" to "TextToSpeech error $code", "fellBack" to false))
        }
      },
    )
    speaker = sp
    speakerReady = false
    return sp
  }

  private fun parse(id: String): Pair<Int, Int>? {
    val p = id.split(':')
    if (p.size != 3 || p[0] != "qj") return null
    return (p[1].toIntOrNull() ?: return null) to (p[2].toIntOrNull() ?: return null)
  }

  private fun systemFinished(e: Int, i: Int) {
    var sleepReason: String? = null
    val end = locked {
      if (e != epoch || i != index || pcm) return@locked false
      if (i + 1 >= items.size) {
        playing = false
        keepAwake(false)
        setState("ended")
        return@locked true
      }
      index = i + 1
      if (Prefetch.stopsBefore(index, stopAfter, System.currentTimeMillis(), sleepAt)) {
        sleepReason = if (sleepAt in 1..System.currentTimeMillis()) "timer" else "chapter"
        sleepAt = 0
        stopAfter = -1
        pauseLocked("paused")
      } else if (playing) {
        speakCurrentLocked()
      }
      false
    }
    if (end) emit("onQueueEnd", mapOf("count" to locked { items.size }))
    sleepReason?.let { emit("onSleep", mapOf("reason" to it)) }
  }

  // ---- focus, wake lock, headphones ----

  private fun keepAwake(on: Boolean) {
    val pm = app.getSystemService(Context.POWER_SERVICE) as PowerManager
    val wl = wakeLock ?: pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "qingjian:tts").also {
      it.setReferenceCounted(false)
      wakeLock = it
    }
    if (on) wl.acquire(TimeUnit.HOURS.toMillis(3)) else if (wl.isHeld) wl.release()
    main.post { if (on) registerNoisy() else unregisterNoisy() }
  }

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    when (change) {
      AudioManager.AUDIOFOCUS_LOSS -> {
        resumeOnFocus = false
        pause()
      }
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
        resumeOnFocus = locked { playing }
        pause()
      }
      AudioManager.AUDIOFOCUS_GAIN -> if (resumeOnFocus) {
        resumeOnFocus = false
        play()
      }
    }
  }

  private fun acquireFocus() {
    val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val req = focus ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(attributes)
        .setOnAudioFocusChangeListener(focusListener, main)
        .build()
        .also { focus = it }
      am.requestAudioFocus(req)
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
    }
  }

  private fun abandonFocus() {
    val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      focus?.let { am.abandonAudioFocusRequest(it) }
    } else {
      @Suppress("DEPRECATION")
      am.abandonAudioFocus(focusListener)
    }
  }

  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) pause()
    }
  }

  private fun registerNoisy() {
    if (noisyRegistered) return
    val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
    if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED)
    else app.registerReceiver(noisy, filter)
    noisyRegistered = true
  }

  private fun unregisterNoisy() {
    if (!noisyRegistered) return
    try {
      app.unregisterReceiver(noisy)
    } catch (_: Throwable) {}
    noisyRegistered = false
  }

  // ---- media session (lock screen, notification, headset buttons) ----

  fun mediaSession(): MediaSession {
    session?.let { return it }
    val s = MediaSession(app, "qingjian-tts")
    s.setCallback(
      object : MediaSession.Callback() {
        override fun onPlay() = play()
        override fun onPause() = pause()
        override fun onSkipToNext() = next()
        override fun onSkipToPrevious() = prev()
        override fun onStop() = stop()
      },
      main,
    )
    app.packageManager.getLaunchIntentForPackage(app.packageName)?.let {
      s.setSessionActivity(
        android.app.PendingIntent.getActivity(app, 0, it, android.app.PendingIntent.FLAG_IMMUTABLE),
      )
    }
    session = s
    return s
  }

  /** What the notification shows. */
  fun nowPlaying(): Triple<String, String, Boolean> = locked { Triple(title, subtitle, playing) }

  fun coverArt(): Bitmap? = cover

  private fun loadCover(path: String?) {
    Thread {
      cover = try {
        path?.removePrefix("file://")?.takeIf { File(it).isFile }?.let { p ->
          val o = BitmapFactory.Options().apply { inSampleSize = 2 }
          BitmapFactory.decodeFile(p, o)
        }
      } catch (_: Throwable) {
        null
      }
      main.post { updateSession() }
    }.start()
  }

  private fun updateSession() {
    if (!::app.isInitialized) return
    val (t, chapter, isPlaying, s) = locked { Quad(title, subtitle, playing, state) }
    if (!locked { active }) return
    val ms = mediaSession()
    val actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
      PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP
    val ps = when {
      s == "loading" && isPlaying -> PlaybackState.STATE_BUFFERING
      isPlaying -> PlaybackState.STATE_PLAYING
      else -> PlaybackState.STATE_PAUSED
    }
    ms.setPlaybackState(
      PlaybackState.Builder()
        .setActions(actions)
        .setState(ps, PlaybackState.PLAYBACK_POSITION_UNKNOWN, if (isPlaying) 1f else 0f)
        .build(),
    )
    val meta = MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, chapter.ifEmpty { t })
      .putString(MediaMetadata.METADATA_KEY_ARTIST, t)
      .putString(MediaMetadata.METADATA_KEY_ALBUM, t)
    cover?.let { meta.putBitmap(MediaMetadata.METADATA_KEY_ART, it) }
    ms.setMetadata(meta.build())
    ms.isActive = true
    TtsService.refresh()
  }

  private data class Quad(val a: String, val b: String, val c: Boolean, val d: String)
}
