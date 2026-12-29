package com.matbo.imeilog.web

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * The report path that does not depend on anything: no sign-in, no pull, no page. A report that the
 * main server would not take is written to the phone's own queue, and keeps trying - first the
 * stand-by endpoint the config names, then the queue again - until it lands.
 *
 * The queue survives closing the app: it is a file, and it is read again on the next start.
 */
object ReportFallback {

    private const val CONFIG = "https://magdy111.github.io/computer-team-tools/ml-config.json"
    private const val PREFS = "report_fallback"
    private const val KEY_URL = "fallback_url"
    private const val KEY_URL_AT = "fallback_url_at"
    private const val MAX_QUEUE = 20
    private const val CONFIG_TTL = 60 * 60 * 1000L
    private const val MAX_LOG = 1_500_000

    /** Minutes to wait before the next attempt; after the last one it repeats every 30 minutes. */
    private val BACKOFF_MINUTES = longArrayOf(1, 2, 5, 15, 30)

    private class Item(
        val file: File,
        val reason: String,
        val text: String,
        val attempts: Int,
        val nextAt: Long
    )

    private fun queueDir(context: Context): File = File(context.filesDir, "reports").apply { mkdirs() }

    /** The stand-by endpoint, or "" when the switch is off (an empty value in the config). */
    fun fallbackUrl(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val at = prefs.getLong(KEY_URL_AT, 0L)
        if (System.currentTimeMillis() - at > CONFIG_TTL) {
            val value = runCatching {
                val connection = URL(CONFIG).openConnection() as HttpURLConnection
                connection.connectTimeout = 8000
                connection.readTimeout = 8000
                connection.setRequestProperty("Cache-Control", "no-cache")
                val text = connection.inputStream.bufferedReader().use { it.readText() }
                connection.disconnect()
                JSONObject(text).optString("reportFallbackUrl").trim()
            }.getOrNull()
            if (value != null) {
                prefs.edit().putString(KEY_URL, value).putLong(KEY_URL_AT, System.currentTimeMillis()).apply()
            }
        }
        return prefs.getString(KEY_URL, "").orEmpty()
    }

    /** The main server would not take it: keep it, and try the stand-by endpoint straight away. */
    fun onServerFailure(context: Context, reason: String, text: String) {
        EventLog.add(context, "report_failed", "log", "primary | " + reason)
        enqueue(context, reason, text)
        flush(context, force = true)
    }

    /** A report the main server takes ends the episode and empties the queue. */
    fun onServerSuccess(context: Context) {
        runCatching { queueDir(context).listFiles()?.forEach { it.delete() } }
        EventLog.add(context, "report_ok", "log", "primary | queue cleared")
    }

    /**
     * Works through the queue: everything whose wait is over is sent to the stand-by endpoint. Called
     * when the app starts, when it comes back to the screen, and on the update tick.
     */
    fun flush(context: Context, force: Boolean = false) {
        val items = load(context)
        if (items.isEmpty()) return
        EventLog.add(context, "report_queued", "log", items.size.toString())
        val url = fallbackUrl(context)
        if (url.isBlank()) {
            EventLog.add(context, "report_failed", "log", "fallback | reportFallbackUrl is empty")
            return
        }
        val now = System.currentTimeMillis()
        for (item in items) {
            if (!force && item.nextAt > now) continue
            EventLog.add(context, "report_try", "log", "fallback | attempt=" + (item.attempts + 1) + " | " + item.reason)
            val ok = post(context, url, item.reason, item.text)
            if (ok) {
                item.file.delete()
                EventLog.add(context, "report_ok", "log", "fallback | " + item.reason)
            } else {
                val attempt = item.attempts + 1
                val wait = BACKOFF_MINUTES.getOrElse(attempt - 1) { BACKOFF_MINUTES.last() }
                write(item.file, item.reason, item.text, attempt, now + wait * 60_000L)
                EventLog.add(context, "report_failed", "log", "fallback | attempt=" + attempt + " | next in " + wait + "min")
            }
        }
        EventLog.add(context, "report_queued", "log", pendingCount(context).toString())
    }

    /** Sends one report now: the stand-by endpoint first, the queue if that does not work. */
    fun sendNow(context: Context, reason: String, text: String): Boolean {
        val url = fallbackUrl(context)
        if (url.isNotBlank() && post(context, url, reason, text)) return true
        enqueue(context, reason, text)
        return false
    }

    fun pendingCount(context: Context): Int = queueDir(context).listFiles()?.size ?: 0

    private fun load(context: Context): List<Item> = runCatching {
        queueDir(context).listFiles()?.sortedBy { it.lastModified() }?.mapNotNull { file ->
            runCatching {
                val json = JSONObject(file.readText())
                Item(
                    file = file,
                    reason = json.optString("reason"),
                    text = json.optString("text"),
                    attempts = json.optInt("attempts", 0),
                    nextAt = json.optLong("nextAt", 0L)
                )
            }.getOrNull()
        }.orEmpty()
    }.getOrDefault(emptyList())

    private fun enqueue(context: Context, reason: String, text: String) {
        runCatching {
            val dir = queueDir(context)
            val files = dir.listFiles()?.sortedBy { it.lastModified() }.orEmpty()
            while (files.size >= MAX_QUEUE) files.first().delete()
            write(
                File(
                dir,
                System.currentTimeMillis().toString() + "-" + java.util.UUID.randomUUID().toString().take(8) + "-" +
                    reason.replace(Regex("[^a-zA-Z0-9_-]"), "_") + ".json"
            ),
                reason,
                text,
                0,
                0L
            )
        }
    }

    private fun write(file: File, reason: String, text: String, attempts: Int, nextAt: Long) {
        val json = JSONObject()
            .put("reason", reason)
            .put("attempts", attempts)
            .put("nextAt", nextAt)
            .put("text", text.take(MAX_LOG))
        runCatching { file.writeText(json.toString()) }
    }

    /** A random id for this install: enough to group reports, and nothing that names the phone. */
    private fun deviceId(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val known = prefs.getString("device_id", null)
        if (known != null) return known
        val made = java.util.UUID.randomUUID().toString()
        prefs.edit().putString("device_id", made).apply()
        return made
    }

    private fun post(context: Context, url: String, reason: String, text: String): Boolean = runCatching {
        val payload = JSONObject().apply {
            put("deviceId", deviceId(context))
            put("reportId", java.util.UUID.randomUUID().toString())
            put("kind", "auto")
            put("appVersion", com.matbo.imeilog.BuildConfig.VERSION_NAME + " (" + com.matbo.imeilog.BuildConfig.VERSION_CODE + ")")
            put("platform", "android " + android.os.Build.VERSION.RELEASE)
            put("os", "android")
            put("deviceBrand", android.os.Build.BRAND)
            put("deviceModel", android.os.Build.MODEL)
            put("report", JSONObject().put("reason", reason))
            put("log", text)
        }.toString().toByteArray()
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.connectTimeout = 10_000
        connection.readTimeout = 20_000
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        connection.setFixedLengthStreamingMode(payload.size)
        connection.outputStream.use { it.write(payload) }
        val code = connection.responseCode
        runCatching { connection.inputStream.close() }
        connection.disconnect()
        code in 200..299
    }.getOrDefault(false)
}
