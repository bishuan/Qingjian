package io.github.bishuan.qingjian.tts

/**
 * How the built-in engine keeps 听书 smooth (技术方案 §10): synthesis runs
 * on its own thread ahead of playback, measured in seconds of audio rather
 * than a fixed number of sentences, and deeper the slower the engine is on
 * this phone (its real-time factor, RTF: seconds of work per second of
 * audio). A sentence starts when the audio already made will last until
 * the next few seconds of it are made, so a phone that cannot keep up
 * pauses a little between sentences instead of stuttering inside one; but
 * never for long: once some of it is there, a sentence starts after at
 * most [FIRST_WAIT_S] (the first after a start or a seek) or [MAX_WAIT_S],
 * whatever the text (v0.3.1 waited for a long sentence to be all but made,
 * minutes on a slow phone, and 听书 looked frozen).
 *
 * Pure (no Android classes), so it is unit-tested on the JVM (BufferingTest).
 */
object Buffering {
  /** Seconds of audio kept ready ahead of the sentence playing when the engine is fast. */
  const val BASE_AHEAD_S = 15.0

  /** At most this much audio ahead (90 s of 44.1 kHz float PCM is about 16 MB). */
  const val MAX_AHEAD_S = 90.0

  /** At most this many sentences ahead, however short they are. */
  const val MAX_AHEAD_SENTENCES = 48

  /** The RTF assumed for an engine not measured yet (conservative: as slow as real time). */
  const val PRIOR_RTF = 1.0

  /** Measurements are kept within these bounds (a stall of the phone is not the engine's speed). */
  const val MIN_RTF = 0.05
  const val MAX_RTF = 4.0

  /** Seconds per character at speed 1 assumed before a voice is measured (Chinese reads 4–5 characters a second). */
  const val PRIOR_SEC_PER_CHAR = 0.22

  /** Synthesis is assumed this much slower than measured (it varies with the clause, heat and the rest of the phone). */
  const val SAFETY = 1.15

  /** The engine hands over audio a clause at a time; one is about this long. */
  const val CLAUSE_S = 2.5

  /**
   * Pieces longer than this many characters are cut at punctuation before
   * synthesis: a piece is one engine call that cannot be stopped, so a
   * seek waits for it (40 characters are 6–9 s of audio, at RTF 4 about
   * half a minute; 60 in v0.3.1).
   */
  const val MAX_PIECE = 40

  /** The first piece of a long sentence is at most this long, so its first sound comes sooner. */
  const val FIRST_PIECE = 24

  /** The play-through rule looks this far into a sentence (a long one would otherwise wait to be all but made). */
  const val HORIZON_S = 12.0

  /** Once some of it is made, the first sentence after a start or a seek waits at most this long. */
  const val FIRST_WAIT_S = 2.0

  /** Once some of it is made, any later sentence waits at most this long. */
  const val MAX_WAIT_S = 4.0

  /** Seconds to keep ready ahead of the sentence playing, for an engine with this RTF. */
  fun aheadTarget(rtf: Double): Double =
    (BASE_AHEAD_S + maxOf(0.0, sane(rtf) - 0.5) * 60.0).coerceAtMost(MAX_AHEAD_S)

  /**
   * The next sentence to synthesize: the first one from `current` on that
   * is not ready or being made (`seconds` has the length of those that are,
   * known or estimated), as long as less than [aheadTarget] seconds are
   * ready after the one playing; -1 when there is nothing to do.
   */
  fun next(current: Int, count: Int, seconds: Map<Int, Double>, rtf: Double): Int {
    if (current < 0 || current >= count) return -1
    val target = aheadTarget(rtf)
    var ahead = 0.0
    for (i in current until count) {
      if (i - current > MAX_AHEAD_SENTENCES) return -1
      val s = seconds[i] ?: return i
      if (i > current) {
        ahead += s
        if (ahead >= target) return -1
      }
    }
    return -1
  }

  /** Sentences to drop: behind the one playing, or further ahead than we ever keep. */
  fun evict(current: Int, have: Set<Int>): List<Int> =
    have.filter { it < current || it > current + MAX_AHEAD_SENTENCES }.sorted()

  /**
   * Whether a sentence may start: it is all made; or `waited` seconds have
   * passed since it was due and some of it is there (at most [FIRST_WAIT_S]
   * for the `first` sentence after a start or a seek, [MAX_WAIT_S] after
   * that); or the `made` seconds already there play for as long as making
   * the next [HORIZON_S] seconds of the rest (`total`, an estimate) takes.
   * Made at `rtf` (unknown or nonsense: [PRIOR_RTF]), the rest arrives a
   * clause at a time.
   */
  fun canStart(
    made: Double,
    done: Boolean,
    total: Double,
    rtf: Double,
    waited: Double = 0.0,
    first: Boolean = false,
  ): Boolean {
    if (done) return true
    if (!(made > 0.0)) return false
    if (waited >= if (first) FIRST_WAIT_S else MAX_WAIT_S) return true
    val rest = if (total.isFinite()) minOf(total - made, HORIZON_S) else HORIZON_S
    if (!(rest > 0.0)) return true
    val slow = sane(rtf) * SAFETY
    return made >= rest * maxOf(0.0, slow - 1.0) + minOf(rest, CLAUSE_S) * slow
  }

  /** An RTF fit to plan with: within [MIN_RTF]..[MAX_RTF], [PRIOR_RTF] when unknown. */
  fun sane(rtf: Double): Double = if (rtf.isFinite() && rtf > 0.0) rtf.coerceIn(MIN_RTF, MAX_RTF) else PRIOR_RTF

  /** The estimated length of a sentence of `chars` characters. */
  fun estimate(chars: Int, secPerChar: Double, speed: Float): Double {
    val spc = if (secPerChar.isFinite() && secPerChar > 0.0) secPerChar else PRIOR_SEC_PER_CHAR
    val v = if (speed.isFinite()) speed.coerceAtLeast(0.1f) else 1f
    return maxOf(0, chars) * spc / v
  }

  /**
   * Threads for the engine: one per big core, 2 to 4 (a thread on a little
   * core holds the others up, and every core taken is one the App's UI
   * cannot use). Big cores are told apart by `capacities` (the kernel's
   * cpu_capacity, which sees an A76 from an A55 at the same clock), else by
   * `maxFreqs` (top clocks, kHz), each where the phone tells them for every
   * core. When neither tells the cores apart, half of them, 2 to 3.
   */
  fun threads(cores: Int, maxFreqs: List<Long>, capacities: List<Long> = emptyList()): Int {
    if (cores <= 1) return 1
    fun big(values: List<Long>): Int? {
      val known = values.filter { it > 0 }
      if (known.size != cores) return null
      val top = known.max()
      val n = known.count { it * 10 >= top * 8 }
      // Every core alike: nothing told apart (or a phone of equal cores).
      return if (n == cores && cores > 4) null else n
    }
    val n = big(capacities) ?: big(maxFreqs) ?: (cores / 2).coerceIn(2, 3)
    return n.coerceIn(2, 4).coerceAtMost(cores)
  }

  /**
   * Text cut into pieces of at most `max` characters for the engine (the
   * first at most `first`, so a long sentence starts sounding sooner):
   * after the last sentence or clause punctuation that fits, else after a
   * space, else hard at the limit, never between the two halves of a
   * surrogate pair (an emoji, a rare character). Text of at most `max` is
   * one piece, empty text none. Joined, the pieces are the text; none is empty.
   */
  fun pieces(text: String, max: Int = MAX_PIECE, first: Int = FIRST_PIECE): List<String> {
    if (text.isEmpty()) return emptyList()
    if (text.length <= max) return listOf(text)
    val out = ArrayList<String>()
    var start = 0
    while (true) {
      val limit = maxOf(4, if (out.isEmpty()) minOf(first, max) else max)
      if (text.length - start <= limit) break
      var cut = -1
      // Sentence ends first, then clause marks, then spaces; not in the first third (no tiny pieces).
      for (marks in arrayOf("。！？!?…；;", "，,、：:—", " \u3000\t")) {
        for (i in start + limit - 1 downTo start + limit / 3) {
          if (text[i] in marks) {
            cut = i + 1
            break
          }
        }
        if (cut > 0) break
      }
      if (cut < 0) cut = start + limit
      // Closing quotes and brackets (two at most) stay with the piece they close.
      var closing = 0
      while (closing < 2 && cut < text.length && text[cut] in "”’」』）)》】\"'") {
        cut++
        closing++
      }
      if (cut < text.length && Character.isLowSurrogate(text[cut]) && Character.isHighSurrogate(text[cut - 1])) {
        cut = if (cut - 1 > start) cut - 1 else cut + 1
      }
      out.add(text.substring(start, cut))
      start = cut
      if (start >= text.length) break
    }
    if (start < text.length) out.add(text.substring(start))
    return out
  }

  /**
   * The measured speed of one voice: its RTF and how many seconds of audio
   * a character makes (at speed 1). The first measurement replaces the
   * prior; later ones move the average by how much audio they cover.
   */
  class Meter {
    var rtf = PRIOR_RTF
      private set
    var secPerChar = PRIOR_SEC_PER_CHAR
      private set
    var measured = false
      private set
    private var paced = false

    /** `work` seconds made `audio` seconds of audio. */
    fun work(work: Double, audio: Double) {
      if (!(audio > 0.05) || !(work >= 0) || !work.isFinite()) return
      val sample = (work / audio).coerceIn(MIN_RTF, MAX_RTF)
      if (!measured) {
        rtf = sample
        measured = true
      } else {
        val a = (audio / 10.0).coerceIn(0.05, 0.5)
        rtf += a * (sample - rtf)
      }
    }

    /** A whole sentence of `chars` characters made `audio` seconds at `speed`. */
    fun pace(chars: Int, audio: Double, speed: Float) {
      if (chars < 4 || !(audio > 0.2) || !speed.isFinite() || speed <= 0f) return
      // Text with little to say (numbers, symbols) still counts at least a fifth of the prior.
      val sample = (audio * speed / chars).coerceIn(PRIOR_SEC_PER_CHAR / 5, PRIOR_SEC_PER_CHAR * 3)
      if (!paced) {
        secPerChar = sample
        paced = true
      } else {
        secPerChar += 0.2 * (sample - secPerChar)
      }
    }
  }
}
