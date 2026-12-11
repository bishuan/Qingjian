package io.github.bishuan.qingjian.archive

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import io.github.bishuan.qingjian.archive.qjarchive.Qjarchive

/**
 * CBR / CB7 comics on the phone: repacks a RAR or 7z archive as a ZIP with
 * the server's pure-Go archive code (go/, bound with gomobile), so the
 * importer reads it like a CBZ. Runs off the main thread (AsyncFunction).
 */
class QingjianArchiveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QingjianArchive")

    AsyncFunction("toZip") { src: String, dst: String ->
      try {
        Qjarchive.toZip(src, dst).toInt()
      } catch (e: Exception) {
        // The Go error starts with its code (encrypted: / toolarge: / unsupported: / damaged:).
        throw CodedException("ERR_ARCHIVE", e.message ?: e.toString(), e)
      }
    }
  }
}
