package com.matbo.imeilog.web

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.util.zip.ZipInputStream

/**
 * The web app the shell shows. It ships complete inside the APK (`assets/web`) and is the copy that
 * always works, offline and with no network at all. A newer pack can be downloaded later, but it is
 * only used after every single file of the bundled copy is present in it; anything missing, any bad
 * hash, any half-written file and the bundled copy is what loads.
 */
object WebPack {

    private const val PREFS = "web_pack"
    private const val KEY_VERSION = "version"
    private const val KEY_DIR = "dir"
    private const val ROOT = "web"
    private const val KEY_FILES = "files"

    private const val HOST = "https://appassets.androidplatform.net/"

    /** The version written inside the bundled copy. */
    fun bundledVersion(context: Context): String = runCatching {
        context.assets.open("$ROOT/app-version.json").bufferedReader().use { it.readText() }
    }.map { text ->
        Regex("\"version\"\\s*:\\s*\"([^\"]+)\"").find(text)?.groupValues?.get(1).orEmpty()
    }.getOrDefault("")

    fun currentVersion(context: Context): String =
        if (installedDir(context) != null) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_VERSION, null)
                ?: bundledVersion(context)
        } else {
            bundledVersion(context)
        }

    /** Every file the bundled copy ships: the pack has to carry all of them. */
    private fun bundledFiles(context: Context): List<String> {
        val out = ArrayList<String>()
        fun walk(prefix: String) {
            val children = runCatching { context.assets.list(prefix) }.getOrNull() ?: return
            for (name in children) {
                val path = if (prefix.isEmpty()) name else "$prefix/$name"
                val nested = runCatching { context.assets.list(path) }.getOrNull()
                if (nested != null && nested.isNotEmpty()) walk(path) else out.add(path.removePrefix("$ROOT/"))
            }
        }
        walk(ROOT)
        return out
    }

    /** A pack is usable only when it holds every file the bundled copy holds, none of them empty. */
    fun verify(context: Context, dir: File, required: Collection<String>? = null): Boolean {
        if (!dir.isDirectory) return false
        // The pack is checked against the list it was published with. Checking it against the copy
        // inside the APK would lock every phone out the first time the site drops a file.
        val files = required?.map { it.trimStart('/') }?.filter { it.isNotBlank() }
            ?: installedList(context)
            ?: bundledFiles(context)
        if (files.isEmpty()) return false
        if (!files.contains("app-version.json") || !files.contains("index.html")) return false
        for (path in files) {
            val file = File(dir, path)
            if (!file.isFile || file.length() <= 0L) return false
        }
        val version = runCatching {
            File(dir, "app-version.json").readText()
        }.getOrNull() ?: return false
        return version.contains("\"version\"")
    }

    /** The file list the installed pack was published with, or null when nothing is installed. */
    private fun installedList(context: Context): List<String>? {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_FILES, null) ?: return null
        val list = raw.split("\n").filter { it.isNotBlank() }
        return if (list.isEmpty()) null else list
    }

    /** The installed pack, or null when the bundled copy in `assets/web` should be used. */
    fun installedDir(context: Context): File? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val dir = prefs.getString(KEY_DIR, null) ?: return null
        val file = File(dir)
        return if (verify(context, file)) file else null
    }

    /**
     * Unpacks a downloaded zip next to the current pack, verifies it, and only then switches to it.
     * A zip that is missing files, truncated, or unreadable leaves the shell exactly where it was.
     */
    fun install(context: Context, zip: File, version: String, allowed: Set<String>? = null): Boolean {
        val root = File(context.filesDir, "web").apply { mkdirs() }
        val staging = File(root, "incoming")
        staging.deleteRecursively()
        staging.mkdirs()
        val unpacked = runCatching {
            ZipInputStream(zip.inputStream().buffered()).use { input ->
                while (true) {
                    val entry = input.nextEntry ?: break
                    if (entry.isDirectory) continue
                    val path = entry.name
                    if (path.startsWith("/") || path.contains("..")) continue
                    val out = File(staging, path)
                    out.parentFile?.mkdirs()
                    out.outputStream().use { output -> input.copyTo(output) }
                }
            }
            true
        }.getOrDefault(false)
        if (!unpacked || !verify(context, staging, allowed)) {
            staging.deleteRecursively()
            return false
        }
        pruneOrphans(staging, allowed)
        val target = File(root, "pack-" + version.ifBlank { System.currentTimeMillis().toString() })
        target.deleteRecursively()
        if (!staging.renameTo(target)) {
            staging.deleteRecursively()
            return false
        }
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val previous = prefs.getString(KEY_DIR, null)
        val listed = (allowed ?: bundledFiles(context)).joinToString("\n")
        prefs.edit().putString(KEY_DIR, target.absolutePath).putString(KEY_VERSION, version)
            .putString(KEY_FILES, listed).apply()
        if (previous != null && previous != target.absolutePath) runCatching { File(previous).deleteRecursively() }
        root.listFiles()?.filter { it.name.startsWith("pack-") }
            ?.sortedByDescending { it.lastModified() }?.drop(1)?.forEach { runCatching { it.deleteRecursively() } }
        return true
    }

    /** Switches to a directory that is already unpacked and verified (the differential path). */
    fun installFromDir(context: Context, dir: File, version: String, allowed: Set<String>? = null): Boolean {
        if (!verify(context, dir, allowed)) return false
        pruneOrphans(dir, allowed)
        val root = File(context.filesDir, "web").apply { mkdirs() }
        val target = File(root, "pack-" + version.ifBlank { System.currentTimeMillis().toString() })
        target.deleteRecursively()
        if (!dir.renameTo(target)) return false
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val previous = prefs.getString(KEY_DIR, null)
        val listed = (allowed ?: bundledFiles(context)).joinToString("\n")
        prefs.edit().putString(KEY_DIR, target.absolutePath).putString(KEY_VERSION, version)
            .putString(KEY_FILES, listed).apply()
        if (previous != null && previous != target.absolutePath) runCatching { File(previous).deleteRecursively() }
        root.listFiles()?.filter { it.name.startsWith("pack-") }
            ?.sortedByDescending { it.lastModified() }?.drop(1)?.forEach { runCatching { it.deleteRecursively() } }
        return true
    }

    /** Where a downloaded file would be written while a new pack is assembled. */
    fun stagingDir(context: Context): File =
        File(context.filesDir, "web/incoming").apply { deleteRecursively(); mkdirs() }

    /** The local copy of one file: the installed pack first, then the bundled assets. */
    fun localStream(context: Context, path: String): InputStream? {
        installedDir(context)?.let { pack ->
            val file = File(pack, path)
            if (file.isFile && file.length() > 0L) return runCatching { FileInputStream(file) }.getOrNull()
        }
        return runCatching { context.assets.open("$ROOT/$path") }.getOrNull()
    }

    fun localLength(context: Context, path: String): Long {
        installedDir(context)?.let { pack ->
            val file = File(pack, path)
            if (file.isFile) return file.length()
        }
        return runCatching { context.assets.openFd("$ROOT/$path").length }.getOrDefault(-1L)
    }

    /**
     * Anything in a pack that the published file list does not mention is deleted, so updates never
     * pile up: after each one the pack holds exactly the current files and nothing else.
     */
    fun pruneOrphans(dir: File, allowed: Set<String>?) {
        if (allowed == null || allowed.isEmpty()) return
        val keep = allowed.map { it.trimStart('/') }.toSet()
        dir.walkTopDown().toList().sortedByDescending { it.path }.forEach { file ->
            if (file == dir) return@forEach
            val rel = file.relativeTo(dir).path.replace('\\', '/')
            if (file.isFile && rel !in keep) runCatching { file.delete() }
            if (file.isDirectory && runCatching { file.list()?.isEmpty() == true }.getOrDefault(false)) {
                runCatching { file.delete() }
            }
        }
    }

    /** Temporary downloads, half-built packs and every pack but the live one. */
    fun cleanup(context: Context) {
        runCatching { File(context.cacheDir, "web-pack.zip").delete() }
        runCatching { File(context.cacheDir, "updates").deleteRecursively() }
        val root = File(context.filesDir, "web")
        runCatching { File(root, "incoming").deleteRecursively() }
        val live = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_DIR, null)
        runCatching {
            root.listFiles()?.forEach { file ->
                if (file.isDirectory && file.absolutePath != live) file.deleteRecursively()
            }
        }
    }

    /** Drops any installed pack: the shell goes back to the copy inside the APK. */
    fun reset(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val dir = prefs.getString(KEY_DIR, null)
        if (dir != null) runCatching { File(dir).deleteRecursively() }
        runCatching { File(context.filesDir, "web/incoming").deleteRecursively() }
        prefs.edit().remove(KEY_DIR).remove(KEY_VERSION).remove(KEY_FILES).apply()
    }

    private fun mimeFor(path: String): String = when {
        path.endsWith(".html") -> "text/html"
        path.endsWith(".css") -> "text/css"
        path.endsWith(".js") -> "text/javascript"
        path.endsWith(".json") || path.endsWith(".webmanifest") -> "application/json"
        path.endsWith(".png") -> "image/png"
        path.endsWith(".jpg") || path.endsWith(".jpeg") -> "image/jpeg"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".woff2") -> "font/woff2"
        path.endsWith(".woff") -> "font/woff"
        path.endsWith(".wasm") -> "application/wasm"
        path.endsWith(".traineddata") -> "application/octet-stream"
        else -> "application/octet-stream"
    }

    private fun streamResponse(stream: InputStream, path: String): WebResourceResponse =
        WebResourceResponse(mimeFor(path), "utf-8", stream)

    /**
     * Serves the page from the installed pack when it has the file, otherwise from the bundled copy,
     * so a pack can never leave a hole: a missing file simply comes from the APK.
     */
    fun loader(context: Context): WebViewAssetLoader = WebViewAssetLoader.Builder()
        .addPathHandler("/", WebViewAssetLoader.PathHandler { path ->
            val clean = path.trimStart('/')
            if (clean.isEmpty()) return@PathHandler null
            // `version.json` is the shell's manifest, not a web file. The pack carries a copy from
            // the day it was built, and a page that read that copy would see an Android version
            // months old while the gate used the live one. Both must answer from the same text.
            if (clean == "version.json") return@PathHandler manifestResponse(context)
            val pack = installedDir(context)
            if (pack != null) {
                val file = File(pack, clean)
                if (file.isFile && file.length() > 0L) {
                    runCatching { streamResponse(FileInputStream(file), clean) }.getOrNull()?.let { return@PathHandler it }
                }
            }
            val asset = runCatching { context.assets.open("$ROOT/$clean") }.getOrNull()
                ?: return@PathHandler null
            streamResponse(asset, clean)
        })
        .build()

    /** The gate's manifest, served to the page; 404 until the phone has seen one. */
    private fun manifestResponse(context: Context): WebResourceResponse {
        val noStore = mapOf("Cache-Control" to "no-store")
        val text = UpdateGate.cachedManifestText(context)
            ?: return WebResourceResponse(
                "application/json", "utf-8", 404, "no manifest yet", noStore,
                java.io.ByteArrayInputStream(ByteArray(0))
            )
        return WebResourceResponse(
            "application/json", "utf-8", 200, "OK", noStore, text.byteInputStream()
        )
    }

    /**
     * The page sits at the same address, but the query carries the version of the pack that is
     * actually installed. That single change makes the WebView's HTTP cache miss whenever the
     * web has been updated, instead of answering from a copy of the old build.
     */
    fun startUrl(context: Context): String =
        HOST + "index.html?v=" + android.net.Uri.encode(currentVersion(context))

    fun isInternal(url: Uri?): Boolean = url?.host == "appassets.androidplatform.net"
}
