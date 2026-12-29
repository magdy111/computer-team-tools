package com.matbo.imeilog.web

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Web updates are files, not APKs, and they are differential: the shell reads the published file
 * list, downloads only the files whose hash it does not already have, and assembles the new copy
 * from the old one plus those downloads. The heavy things (tesseract, fonts, the TAC table) are
 * downloaded once in their life, never again.
 *
 * A phone with limited data must never pull 5 MB to change one script, and a broken update must
 * never leave the app with nothing to show: every failure falls back, first to the full zip, then
 * to the copy inside the APK.
 */
object WebUpdater {

    private const val BASE = "https://magdy111.github.io/computer-team-tools/downloads/web"
    private const val MANIFEST = "$BASE/web-version.json"
    private const val FILE_LIST = "$BASE/latest.json"
    private const val PREFS = "web_pack"
    private const val KEY_LAST_CHECK = "last_check"
    private const val KEY_ETAGS = "etags"

    /** After a failed attempt, fifteen minutes - not six hours - before trying again. */
    private const val RETRY_MS = 15 * 60 * 1000L

    data class Manifest(val version: String, val sha256: String, val size: Long, val zipUrl: String)

    data class Entry(val path: String, val size: Long, val sha256: String)

    /** What happened, in a line the app can show and the log can keep. */
    data class Result(val updated: Boolean, val version: String, val note: String, val bytes: Long = 0L)

    private fun sha256(stream: java.io.InputStream): String {
        val digest = MessageDigest.getInstance("SHA-256")
        stream.use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun sha256(file: File): String = sha256(file.inputStream())

    private fun fetch(url: String, timeoutMs: Int = 20_000): String? = runCatching {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 15_000
        connection.readTimeout = timeoutMs
        connection.setRequestProperty("Cache-Control", "no-cache")
        val text = connection.inputStream.bufferedReader().use { it.readText() }
        connection.disconnect()
        text
    }.getOrNull()

    private fun readManifest(): Manifest? = runCatching {
        val json = JSONObject(fetch(MANIFEST, 20_000) ?: return null)
        val version = json.optString("version").ifBlank { return null }
        val sha = json.optString("sha256").ifBlank { json.optString("sha") }.ifBlank { return null }
        val size = json.optLong("size", 0L)
        val zip = json.optString("zip").ifBlank { json.optString("url").ifBlank { "latest.zip" } }
        Manifest(version, sha.lowercase(), size, if (zip.startsWith("http")) zip else "$BASE/$zip")
    }.getOrNull()

    /** The published file list: paths, or objects carrying path, size and hash. */
    private fun readFileList(): List<Entry>? = runCatching {
        val text = fetch(FILE_LIST, 20_000) ?: return null
        val json = JSONObject(text)
        val array = json.optJSONArray("files") ?: return null
        val out = ArrayList<Entry>(array.length())
        for (i in 0 until array.length()) {
            when (val item = array.opt(i)) {
                is JSONObject -> {
                    val path = item.optString("path").ifBlank { item.optString("name") }.trimStart('/')
                    val sha = item.optString("sha256").ifBlank { item.optString("sha") }.lowercase()
                    if (path.isNotBlank()) out.add(Entry(path, item.optLong("size", 0L), sha))
                }
                is String -> {
                    val path = item.trimStart('/')
                    if (path.isNotBlank()) out.add(Entry(path, 0L, ""))
                }
            }
        }
        if (out.isEmpty()) null else out
    }.getOrNull()

    /**
     * Checks for a newer web copy and installs it. Differential first, the full zip if the file list
     * is missing or anything about the differential route fails.
     */
    fun check(context: Context, force: Boolean = false): Result {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val current = WebPack.currentVersion(context)
        val manifest = readManifest() ?: return Result(false, current, "تعذر الوصول لملف التحديث")
        if (manifest.version == current) {
            prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
            return Result(false, current, "النسخة محدثة")
        }
        // A different version on the site is the reason to try, not a clock: waiting six hours after
        // a failure is how a phone stays on an old copy for days.
        val last = prefs.getLong(KEY_LAST_CHECK, 0L)
        if (!force && System.currentTimeMillis() - last < RETRY_MS) {
            EventLog.add(context, "web_update", "shell", "waiting | have=" + current + " site=" + manifest.version)
            return Result(false, current, "تم الفحص قريبًا")
        }
        prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()

        val files = readFileList()
        if (files != null) {
            val byFiles = updateByFiles(context, manifest, files)
            if (byFiles != null) return byFiles
            EventLog.add(context, "web_update_files_failed", "shell", "have=" + current + " site=" + manifest.version)
        }
        return updateByZip(context, manifest, files?.map { it.path }?.toSet())
    }

    /**
     * Builds the new copy from the files already on the phone plus the ones that changed.
     *
     * Where the published list carries a hash, a local file is reused only when its hash matches.
     * Where it carries paths only, each file is checked with a HEAD request (a few hundred bytes)
     * against the copy on the phone, and only the files that really changed are downloaded. That is
     * what keeps a normal update in the kilobytes on a phone with limited data.
     */
    private fun updateByFiles(context: Context, manifest: Manifest, files: List<Entry>): Result? {
        val staging = WebPack.stagingDir(context)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val known = runCatching { JSONObject(prefs.getString(KEY_ETAGS, "{}") ?: "{}") }.getOrDefault(JSONObject())
        val tags = JSONObject()
        var downloaded = 0L

        for (entry in files) {
            val target = File(staging, entry.path)
            target.parentFile?.mkdirs()
            val localLength = WebPack.localLength(context, entry.path)
            val knownTag = known.optString(entry.path, "")
            var reused = false

            if (entry.sha256.isNotBlank() && entry.size > 0 && localLength == entry.size) {
                val local = WebPack.localStream(context, entry.path)
                if (local != null && sha256(local) == entry.sha256) reused = copyLocal(context, entry.path, target)
            } else if (entry.sha256.isBlank() && localLength > 0) {
                val meta = head("$BASE/" + entry.path)
                val remoteLength = meta?.first ?: -1L
                val etag = meta?.second.orEmpty()
                if (remoteLength == localLength && (knownTag.isBlank() || etag.isBlank() || knownTag == etag)) {
                    reused = copyLocal(context, entry.path, target)
                }
                if (etag.isNotBlank()) tags.put(entry.path, etag)
            }

            if (!reused) {
                val got = downloadFile(context, "$BASE/" + entry.path, target, entry, knownTag)
                if (got == null) {
                    staging.deleteRecursively()
                    return null
                }
                downloaded += got.first
                if (got.second.isNotBlank()) tags.put(entry.path, got.second)
            }
        }
        if (!WebPack.installFromDir(context, staging, manifest.version, files.map { it.path }.toSet())) {
            staging.deleteRecursively()
            return null
        }
        prefs.edit().putString(KEY_ETAGS, tags.toString()).apply()
        val kb = (downloaded + 1023) / 1024
        return Result(true, manifest.version, "تم تحديث الويب (" + kb + " ك.ب)", downloaded)
    }

    private fun copyLocal(context: Context, path: String, target: File): Boolean {
        val input = WebPack.localStream(context, path) ?: return false
        return runCatching {
            input.use { source -> target.outputStream().use { source.copyTo(it) } }
            target.length() > 0L
        }.getOrDefault(false)
    }

    /** Length and ETag of a file on the site from a HEAD request: headers only, no body. */
    private fun head(url: String): Pair<Long, String>? = runCatching {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.requestMethod = "HEAD"
        connection.connectTimeout = 15_000
        connection.readTimeout = 20_000
        val length = connection.getHeaderField("Content-Length")?.toLongOrNull() ?: -1L
        val etag = connection.getHeaderField("ETag").orEmpty().trim('"')
        connection.disconnect()
        length to etag
    }.getOrNull()

    /** One file: conditional when we know its tag, verified when the list carries a hash. */
    private fun downloadFile(context: Context, url: String, target: File, entry: Entry, knownTag: String): Pair<Long, String>? =
        runCatching {
            val connection = URL(url).openConnection() as HttpURLConnection
            connection.connectTimeout = 15_000
            connection.readTimeout = 60_000
            connection.instanceFollowRedirects = true
            if (knownTag.isNotBlank()) connection.setRequestProperty("If-None-Match", "\"" + knownTag + "\"")
            if (connection.responseCode == 304) {
                connection.disconnect()
                return@runCatching if (copyLocal(context, entry.path, target)) 0L to knownTag else null
            }
            val bytes = connection.inputStream.use { it.readBytes() }
            val etag = connection.getHeaderField("ETag").orEmpty().trim('"')
            connection.disconnect()
            if (entry.size > 0 && bytes.size.toLong() != entry.size) return@runCatching null
            if (entry.sha256.isNotBlank()) {
                val digest = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
                if (digest != entry.sha256) return@runCatching null
            }
            target.writeBytes(bytes)
            bytes.size.toLong() to etag
        }.getOrNull()

    /** The whole zip: the first install, or the fallback when the file list is not usable. */
    private fun updateByZip(context: Context, manifest: Manifest, allowed: Set<String>? = null): Result {
        val current = WebPack.currentVersion(context)
        val target = File(context.cacheDir, "web-pack.zip")
        val downloaded = runCatching {
            val connection = URL(manifest.zipUrl).openConnection() as HttpURLConnection
            connection.connectTimeout = 15_000
            connection.readTimeout = 60_000
            connection.instanceFollowRedirects = true
            connection.inputStream.use { input -> target.outputStream().use { input.copyTo(it) } }
            connection.disconnect()
            true
        }.getOrDefault(false)
        if (!downloaded) {
            target.delete()
            return Result(false, current, "تعذر تنزيل التحديث")
        }
        if (manifest.size > 0 && target.length() != manifest.size) {
            target.delete()
            return Result(false, current, "حجم الملف غير مطابق")
        }
        if (sha256(target) != manifest.sha256) {
            target.delete()
            return Result(false, current, "بصمة الملف غير مطابقة")
        }
        val size = target.length()
        val installed = WebPack.install(context, target, manifest.version, allowed)
        target.delete()
        return if (installed) {
            Result(true, manifest.version, "تم تحديث الويب", size)
        } else {
            Result(false, current, "تعذر فك ضغط التحديث")
        }
    }
}
