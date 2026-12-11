package io.github.bishuan.qingjian.tts

import android.content.Context
import android.util.Log
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/** A voice pack to download: a k2-fsa/sherpa-onnx `tts-models` archive (.tar.bz2). */
data class PackSpec(
  val id: String,
  val url: String,
  val sha256: String,
  val size: Long,
  /** Archive paths (below its top folder) not unpacked: `dir/` prefixes or exact names. */
  val skip: List<String>,
)

/**
 * Voice packs (音色包) are downloaded on demand, never shipped in the APK:
 * into the App's private files (`files/tts/<id>`), resumable (a `.part`
 * file and HTTP Range), checked against their SHA-256, then unpacked with
 * the files the engine does not use left out. Progress goes to JS as
 * `onDownload` events: download → verify → extract → done (or error /
 * cancelled; a failed download keeps its `.part` for the retry).
 */
object VoicePacks {
  private const val TAG = "QingjianTts"
  private const val MARKER = ".qingjian-pack.json"
  private val ID = Regex("^[a-z0-9][a-z0-9._-]{0,80}$")
  private val running = ConcurrentHashMap<String, AtomicBoolean>()

  fun root(context: Context): File = File(context.filesDir, "tts")

  fun dir(context: Context, id: String): File {
    require(ID.matches(id)) { "bad pack id: $id" }
    return File(root(context), id)
  }

  private fun part(context: Context, id: String) = File(root(context), "$id.tar.bz2.part")

  fun status(context: Context, id: String): Map<String, Any?> {
    val d = dir(context, id)
    val marker = File(d, MARKER)
    val installed = marker.isFile
    return mapOf(
      "installed" to installed,
      "bytes" to (if (installed) sizeOf(d).toDouble() else 0.0),
      "partial" to part(context, id).length().toDouble(),
      "downloading" to running.containsKey(id),
      "dir" to d.absolutePath,
    )
  }

  fun delete(context: Context, id: String) {
    cancel(id)
    dir(context, id).deleteRecursively()
    File(root(context), "$id.tmp").deleteRecursively()
    part(context, id).delete()
  }

  fun cancel(id: String) {
    running[id]?.set(true)
  }

  fun download(context: Context, spec: PackSpec, emit: (Map<String, Any?>) -> Unit) {
    dir(context, spec.id) // validates the id
    val cancelled = AtomicBoolean(false)
    if (running.putIfAbsent(spec.id, cancelled) != null) return
    Thread({
      try {
        run(context, spec, cancelled, emit)
      } catch (t: Cancelled) {
        emit(mapOf("id" to spec.id, "phase" to "cancelled"))
      } catch (t: Throwable) {
        Log.w(TAG, "voice pack ${spec.id}: $t")
        emit(mapOf("id" to spec.id, "phase" to "error", "message" to (t.message ?: t.toString())))
      } finally {
        running.remove(spec.id)
      }
    }, "qj-tts-pack-${spec.id}").start()
  }

  private class Cancelled : Exception()

  private class Progress(val id: String, val emit: (Map<String, Any?>) -> Unit) {
    private var last = 0L

    fun report(phase: String, done: Long, total: Long, force: Boolean = false) {
      val now = System.currentTimeMillis()
      if (!force && now - last < 300) return
      last = now
      emit(mapOf("id" to id, "phase" to phase, "received" to done.toDouble(), "total" to total.toDouble()))
    }
  }

  private fun run(context: Context, spec: PackSpec, cancelled: AtomicBoolean, emit: (Map<String, Any?>) -> Unit) {
    val root = root(context).apply { mkdirs() }
    val part = part(context, spec.id)
    val progress = Progress(spec.id, emit)
    fetch(spec, part, cancelled, progress)
    if (part.length() != spec.size) {
      if (part.length() > spec.size) part.delete()
      throw IOException("size ${part.length()} ≠ ${spec.size}")
    }
    progress.report("verify", 0, spec.size, force = true)
    val sha = sha256(part, cancelled) { progress.report("verify", it, spec.size) }
    if (!sha.equals(spec.sha256, ignoreCase = true)) {
      part.delete()
      throw IOException("checksum mismatch (sha256 $sha)")
    }
    val tmp = File(root, "${spec.id}.tmp")
    tmp.deleteRecursively()
    tmp.mkdirs()
    progress.report("extract", 0, spec.size, force = true)
    extract(part, tmp, spec.skip, cancelled) { progress.report("extract", it, spec.size) }
    val dest = dir(context, spec.id)
    dest.deleteRecursively()
    if (!tmp.renameTo(dest)) throw IOException("cannot move the pack into place")
    val bytes = sizeOf(dest)
    File(dest, MARKER).writeText("""{"id":"${spec.id}","sha256":"${spec.sha256}","bytes":$bytes}""")
    part.delete()
    emit(mapOf("id" to spec.id, "phase" to "done", "bytes" to bytes.toDouble()))
  }

  /** Downloads into `part`, continuing a previous attempt (HTTP Range). */
  private fun fetch(spec: PackSpec, part: File, cancelled: AtomicBoolean, progress: Progress) {
    var url = spec.url
    var redirects = 0
    while (true) {
      val have = part.length()
      if (have == spec.size) return
      val c = URL(url).openConnection() as HttpURLConnection
      c.instanceFollowRedirects = false
      c.connectTimeout = 20_000
      c.readTimeout = 30_000
      c.setRequestProperty("User-Agent", "Qingjian-Android")
      c.setRequestProperty("Accept-Encoding", "identity")
      if (have > 0) c.setRequestProperty("Range", "bytes=$have-")
      try {
        val code = c.responseCode
        if (code in 300..399) {
          val to = c.getHeaderField("Location") ?: throw IOException("HTTP $code without a location")
          url = URL(URL(url), to).toString()
          if (++redirects > 8) throw IOException("too many redirects")
          continue
        }
        if (code == 416 && have > 0) {
          // The server has nothing after what we have: start over.
          part.delete()
          continue
        }
        if (code != 200 && code != 206) throw IOException("HTTP $code")
        val append = code == 206 && have > 0
        if (!append) part.delete()
        val start = if (append) have else 0L
        progress.report("download", start, spec.size, force = true)
        c.inputStream.use { input ->
          FileOutputStream(part, append).use { out ->
            val buf = ByteArray(64 * 1024)
            var done = start
            while (true) {
              if (cancelled.get()) throw Cancelled()
              val n = input.read(buf)
              if (n < 0) break
              out.write(buf, 0, n)
              done += n
              if (done > spec.size) throw IOException("more data than expected")
              progress.report("download", done, spec.size)
            }
          }
        }
        progress.report("download", part.length(), spec.size, force = true)
        return
      } finally {
        c.disconnect()
      }
    }
  }

  private fun sha256(file: File, cancelled: AtomicBoolean, onProgress: (Long) -> Unit): String {
    val md = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buf = ByteArray(256 * 1024)
      var done = 0L
      while (true) {
        if (cancelled.get()) throw Cancelled()
        val n = input.read(buf)
        if (n < 0) break
        md.update(buf, 0, n)
        done += n
        onProgress(done)
      }
    }
    return md.digest().joinToString("") { "%02x".format(it) }
  }

  /** Counts the compressed bytes read (extraction progress). */
  private class Counting(input: InputStream, val onRead: (Long) -> Unit) : FilterInputStream(input) {
    private var count = 0L

    override fun read(): Int = super.read().also { if (it >= 0) onRead(++count) }

    override fun read(b: ByteArray, off: Int, len: Int): Int =
      super.read(b, off, len).also {
        if (it > 0) {
          count += it
          onRead(count)
        }
      }
  }

  /** Unpacks the archive below its top folder into `dest`, leaving out `skip`. */
  private fun extract(archive: File, dest: File, skip: List<String>, cancelled: AtomicBoolean, onProgress: (Long) -> Unit) {
    val base = dest.canonicalPath + File.separator
    val input = Counting(BufferedInputStream(FileInputStream(archive), 256 * 1024), onProgress)
    TarArchiveInputStream(BZip2CompressorInputStream(input)).use { tar ->
      val buf = ByteArray(64 * 1024)
      while (true) {
        if (cancelled.get()) throw Cancelled()
        val e = tar.nextEntry ?: break
        val path = packPath(e.name) ?: continue
        if (skipped(path, skip)) continue
        val out = File(dest, path)
        if (!out.canonicalPath.startsWith(base)) throw IOException("bad path in archive: ${e.name}")
        when {
          e.isDirectory -> out.mkdirs()
          e.isFile -> {
            out.parentFile?.mkdirs()
            FileOutputStream(out).use { o ->
              while (true) {
                val n = tar.read(buf)
                if (n < 0) break
                o.write(buf, 0, n)
              }
            }
          }
          else -> {} // links and the like: not needed by any pack
        }
      }
    }
  }

  /** The path below the archive's top folder; null for the folder itself. */
  fun packPath(name: String): String? {
    val parts = name.removePrefix("./").split('/').filter { it.isNotEmpty() && it != "." }
    if (parts.size < 2 || parts.any { it == ".." }) return null
    return parts.drop(1).joinToString("/")
  }

  /** Whether a pack path is left out: `dir/` prefixes or exact names. */
  fun skipped(path: String, skip: List<String>): Boolean =
    skip.any { s -> if (s.endsWith("/")) path == s.dropLast(1) || path.startsWith(s) else path == s }

  private fun sizeOf(f: File): Long = if (f.isDirectory) (f.listFiles() ?: emptyArray()).sumOf { sizeOf(it) } else f.length()
}
