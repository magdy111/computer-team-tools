package com.matbo.imeilog.web

import android.content.Context
import android.webkit.WebView

/**
 * Sending a report by itself when something went wrong, so a problem is seen before anyone has to
 * complain about it.
 *
 * The page owns the account and the upload path, so the shell asks it: `window.__dlSendLog(reason)`.
 * The shell never sends anything of its own, and it never asks more than once every ten minutes,
 * nor the same problem more than once a day.
 */
object AutoReport {

    private const val PREFS = "auto_report"
    private const val KEY_LAST_SENT = "last_sent"
    private const val KEY_SEEN = "seen"
    private const val KEY_PREV_ERROR = "prev_error"
    private const val MIN_GAP_MS = 10 * 60 * 1000L
    private const val SEEN_KEEP_MS = 24 * 60 * 60 * 1000L

    private const val HOOK = "__dlSendLog"

    /** True when the page said it has a hook to send its log. */
    fun hookAvailable(web: WebView?): Boolean = web != null

    /**
     * Asks the page to send its log now, within the limits. Returns what happened, in one word, so
     * the caller can put it in the event log.
     */
    fun trigger(context: Context, reason: String, signature: String = reason, web: WebView? = WebShellActivity.currentWebView): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        if (now - prefs.getLong(KEY_LAST_SENT, 0L) < MIN_GAP_MS) {
            EventLog.add(context, "auto_report", "log", reason + " skipped: too soon")
            return "too-soon"
        }
        val seen = prefs.getString(KEY_SEEN, "").orEmpty()
        val hit = seen.split(";").firstOrNull { it.startsWith(signature + "@") }
        if (hit != null) {
            val at = hit.substringAfter('@').toLongOrNull() ?: 0L
            if (now - at < SEEN_KEEP_MS) {
                EventLog.add(context, "auto_report", "log", reason + " skipped: already sent today")
                return "already-sent"
            }
        }
        if (web == null) {
            EventLog.add(context, "auto_report", "log", reason + " skipped: no page")
            ReportFallback.onServerFailure(context, reason + "/no-page", LogReport.build(context, "", ""))
            return "no-page"
        }
        val script = "(function(){try{if(typeof window." + HOOK + "==='function'){window." + HOOK +
            "('" + reason.replace("'", "") + "');return 'sent';}return 'no-hook';}catch(e){return 'error';}})()"
        // The page answers on its own thread: a refusal or a failure keeps the report and, after
        // three of them, opens WhatsApp with it.
        web.evaluateJavascript(script) { raw ->
            val answer = raw.orEmpty().trim('"')
            EventLog.add(context, "auto_report_result", "log", reason + " → " + answer)
            if (answer == "sent") {
                ReportFallback.onServerSuccess(context)
            } else {
                ReportFallback.onServerFailure(context, reason + "/" + answer, LogReport.build(context, "", ""))
            }
        }
        val kept = (seen.split(";").filter { it.isNotBlank() && now - (it.substringAfter('@').toLongOrNull() ?: 0L) < SEEN_KEEP_MS } +
            (signature + "@" + now)).joinToString(";")
        prefs.edit()
            .putString(KEY_SEEN, kept)
            .putLong(KEY_LAST_SENT, now)
            .apply()
        EventLog.add(context, "auto_report", "log", reason + " → asked the page")
        return "asked"
    }

    /** A session that ended badly is reported once, at the next start, and then forgotten. */
    fun noteSessionError(context: Context, signature: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_PREV_ERROR, signature).apply()
    }

    fun reportPreviousSession(context: Context, web: WebView?) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val previous = prefs.getString(KEY_PREV_ERROR, null) ?: return
        prefs.edit().remove(KEY_PREV_ERROR).apply()
        trigger(context, "previous-session-error", "prev:" + previous, web)
    }
}
