package io.github.bishuan.qingjian.tts

/**
 * How the built-in engine keeps 听书 smooth (技术方案 §10): synthesis runs
 * on its own thread ahead of playback, measured in seconds of audio rather
 * than a fixed number of sentences, and deeper the slower the engine is on
 * this phone (its real-time factor, RTF: seconds of work per second of
 * audio). A sentence starts only when the audio already made will last
 * until the rest of it is made, so a phone that cannot keep up pauses a
 * little longer between sentences instead of stuttering inside one.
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

  /** The RTF assumed for an engine not measured yet. */
  const val PRIOR_RTF = 1.0

  /** Seconds per character at speed 1 assumed before a voice is measured (Chinese reads 4–5 characters a second). */
  const val PRIOR_SEC_PER_CHAR = 0.22

  /** Synthesis is assumed this much slower than measured (it varies with the clause, heat and the rest of the phone). */
  const val SAFETY = 1.15

  /** The engine hands over audio a clause at a time; one is about this long. */
  const val CLAUSE_S = 2.5

  /** Pieces longer than this many characters are cut at punctuation before synthesis. */
  const val MAX_PIECE = 60

  /** Seconds to keep ready ahead of the sentence playing, for an engine with this RTF. */
  fun aheadTarget(rtf: Double): Double =
    (BASE_AHEAD_S + maxOf(0.0, rtf - 0.5) * 60.0).coerceAtMost(MAX_AHEAD_S)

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
   * Whether a sentence may start: it is all made, or the `made` seconds of
   * it already there play for as long as making the rest (`total`, an
   * estimate) takes. Made at `rtf`, the rest arrives a clause at a time.
   */
  fun canStart(made: Double, done: Boolean, total: Double, rtf: Double): Boolean {
    if (done) return true
    if (made <= 0.0) return false
    val rest = total - made
    if (rest <= 0.0) return true
    val slow = rtf * SAFETY
    return made >= rest * maxOf(0.0, slow - 1.0) + minOf(rest, CLAUSE_S) * slow
  }

  /** The estimated length of a sentence of `chars` characters. */
  fun estimate(chars: Int, secPerChar: Double, speed: Float): Double =
    chars * secPerChar / speed.coerceAtLeast(0.1f)

  /**
   * Threads for the engine: one per big core (the cores with the highest
   * clock; a thread on a little core holds the others up), 2 to 4. `maxFreqs`
   * are the cores' top clocks (kHz) where the phone tells them.
   */
  fun threads(cores: Int, maxFreqs: List<Long>): Int {
    val known = maxFreqs.filter { it > 0 }
    val big = if (known.size == cores && cores > 0) {
      val top = known.max()
      known.count { it * 10 >= top * 8 }
    } else {
      cores / 2
    }
    return big.coerceIn(2, 4).coerceAtMost(maxOf(1, cores))
  }

  /**
   * Text cut into pieces of at most `max` characters for the engine: after
   * the last sentence or clause punctuation that fits, or hard at `max`.
   * Short text is one piece. Joined, the pieces are the text.
   */
  fun pieces(text: String, max: Int = MAX_PIECE): List<String> {
    if (text.length <= max) return listOf(text)
    val out = ArrayList<String>()
    var start = 0
    while (text.length - start > max) {
      var cut = -1
      // Sentence ends first, then clause marks; not in the first third (no tiny pieces).
      for (marks in arrayOf("。！？!?…；;", "，,、：:—")) {
        for (i in start + max - 1 downTo start + max / 3) {
          if (text[i] in marks) {
            cut = i + 1
            break
          }
        }
        if (cut > 0) break
      }
      if (cut < 0) cut = start + max
      // Closing quotes and brackets stay with the piece they close.
      while (cut < text.length && text[cut] in "”’」』）)》】\"'") cut++
      out.add(text.substring(start, cut))
      start = cut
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
      if (audio <= 0.05 || work < 0) return
      val sample = work / audio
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
      if (chars < 4 || audio <= 0.2) return
      val sample = audio * speed / chars
      if (!paced) {
        secPerChar = sample
        paced = true
      } else {
        secPerChar += 0.2 * (sample - secPerChar)
      }
    }
  }
}
