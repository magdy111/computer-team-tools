package com.matbo.imeilog.web

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Once a day, without being asked: the day's counters and the log go out on their own. The main
 * server takes it at `/log` as a `daily_report`; if that is not reachable the report waits in the
 * queue and leaves the moment there is a connection.
 */
object DailyReport {

    private const val PREFS = "daily_report"
    private const val KEY_LAST = "last"
    private const val DAY_MS = 24 * 60 * 60 * 1000L
    private const val PRIMARY = "https://devicelog-team.magdy-matbouly.workers.dev/log"

    /** The day's numbers, in the shape the server stores. What the page did not record is zero. */
    fun payload(context: Context, day: JSONObject?): String {
        val counters = JSONObject()
        counters.put("kind", "daily_report")
        counters.put("day", day?.optString("day").orEmpty().ifBlank { todayKey() })
        counters.put("ver", com.matbo.imeilog.BuildConfig.VERSION_NAME)
        counters.put("assetsVersion", WebPack.currentVersion(context))
        counters.put("platform", "android " + android.os.Build.VERSION.RELEASE)
        counters.put("shots", day?.optInt("shots", 0) ?: 0)
        counters.put("readOk", day?.optInt("readOk", 0) ?: 0)
        counters.put("readPartial", day?.optInt("readPartial", 0) ?: 0)
        counters.put("readFail", day?.optInt("readFail", 0) ?: 0)
        counters.put("saves", day?.optInt("saves", 0) ?: 0)
        val n = day?.optInt("msN", 0) ?: 0
        counters.put("avgMs", if (n > 0) (day!!.optLong("msSum", 0L) / n).toInt() else 0)
        val errors = JSONArray()
        val fails = day?.optJSONObject("fails")
        if (fails != null) {
            fails.keys().asSequence().take(12).forEach { key ->
                errors.put(JSONObject().put("k", key).put("n", fails.optInt(key)))
            }
        }
        counters.put("errors", errors)
        counters.put("log", LogReport.build(context, "", "").take(1_500_000))
        return counters.toString()
    }

    /** Sends at most one daily report in twenty-four hours, however often it is called. */
    fun maybeSend(context: Context, day: JSONObject? = null): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        if (now - prefs.getLong(KEY_LAST, 0L) < DAY_MS) return "too-soon"
        prefs.edit().putLong(KEY_LAST, now).apply()
        val body = payload(context, day)
        if (post(PRIMARY, body)) {
            EventLog.add(context, "daily_report_sent", "log", "primary")
            return "sent"
        }
        val elsewhere = ReportFallback.sendNow(context, "daily", body)
        if (elsewhere) {
            EventLog.add(context, "daily_report_sent", "log", "standby")
            return "sent"
        }
        EventLog.add(context, "daily_report_failed", "log", "primary+standby | queued=" + ReportFallback.pendingCount(context))
        return "queued"
    }

    fun due(context: Context): Boolean =
        System.currentTimeMillis() - context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_LAST, 0L) >= DAY_MS

    private fun todayKey(): String =
        java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(java.util.Date())

    private fun post(url: String, body: String): Boolean = runCatching {
        val bytes = body.toByteArray()
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.connectTimeout = 10_000
        connection.readTimeout = 20_000
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        connection.setFixedLengthStreamingMode(bytes.size)
        connection.outputStream.use { it.write(bytes) }
        val code = connection.responseCode
        runCatching { connection.inputStream.close() }
        connection.disconnect()
        code in 200..299
    }.getOrDefault(false)
}
