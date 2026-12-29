package com.matbo.imeilog.web

import android.content.Context
import android.content.Intent
import android.net.Uri
import com.matbo.imeilog.BuildConfig
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * A newer APK exists. The shell only says so and opens the download in the browser: installing is
 * the phone's own business, so the app never asks for the install permission and never shows an
 * installer of its own.
 */
object ApkNotice {

    private const val MANIFEST = "https://magdy111.github.io/computer-team-tools/version.json"
    private const val FALLBACK =
        "https://raw.githubusercontent.com/magdy111/computer-team-tools/main/version.json"
    private const val PREFS = "apk_notice"
    private const val KEY_LAST_CHECK = "last_check"

    data class Info(
        val version: String,
        val versionCode: Int,
        val apkUrl: String,
        val size: Long,
        val minVersion: Int,
        val notes: String
    )

    private fun fetch(url: String): String? = runCatching {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 15_000
        connection.setRequestProperty("Cache-Control", "no-cache")
        val text = connection.inputStream.bufferedReader().use { it.readText() }
        connection.disconnect()
        text
    }.getOrNull()

    private fun parse(text: String): Info? = runCatching {
        val json = JSONObject(text)
        val version = json.optString("version").ifBlank { return null }
        val url = json.optString("apk").ifBlank { json.optString("url") }
            .ifBlank { json.optString("downloadUrl") }
        if (!url.startsWith("http", true)) return null
        Info(
            version = version,
            versionCode = json.optInt("versionCode", 0),
            apkUrl = url,
            size = json.optLong("size", 0L),
            minVersion = json.optInt("minVersion", 0),
            notes = json.optString("notes").ifBlank { json.optString("notes_en") }
        )
    }.getOrNull()

    /**
     * Returns the notice to show, or null when this build is current, the check is too soon, or the
     * network is not there. Never throws, never shows an error: a failed check is silence.
     */
    fun check(context: Context, force: Boolean = false): Info? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val last = prefs.getLong(KEY_LAST_CHECK, 0L)
        if (!force && System.currentTimeMillis() - last < 6 * 60 * 60 * 1000L) return null
        val info = (fetch(MANIFEST) ?: fetch(FALLBACK))?.let { parse(it) } ?: return null
        prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
        val installed = BuildConfig.VERSION_CODE
        if (info.versionCode <= installed) return null
        return info
    }

    /** The download opens where it belongs: the phone's browser. */
    fun openDownload(context: Context, url: String) {
        runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    fun sizeText(bytes: Long): String =
        if (bytes <= 0L) "" else String.format("%.1f", bytes / 1024.0 / 1024.0) + " م.ب"
}
