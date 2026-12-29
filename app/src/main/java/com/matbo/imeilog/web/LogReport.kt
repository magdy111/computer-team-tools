package com.matbo.imeilog.web

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import com.matbo.imeilog.BuildConfig

/**
 * The log that leaves the phone: who this build is, what the shell did, and what the page recorded,
 * in one text a person can read and act on.
 */
object LogReport {

    private val WHATSAPP_PACKAGES = listOf("com.whatsapp", "com.whatsapp.w4b")
    private const val MAX_SHARE = 40_000

    fun header(context: Context): String {
        val runtime = Runtime.getRuntime()
        val used = (runtime.totalMemory() - runtime.freeMemory()) / 1048576
        val total = runtime.totalMemory() / 1048576
        val max = runtime.maxMemory() / 1048576
        val pack = WebPack.installedDir(context)
        return listOf(
            "DeviceLog log",
            "app=" + BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")",
            "webRunning=" + WebPack.currentVersion(context) + (if (pack != null) " (downloaded)" else " (bundled)"),
            "webBundled=" + WebPack.bundledVersion(context),
            "os=android",
            "device=" + android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL,
            "deviceBrand=" + android.os.Build.BRAND,
            "deviceModel=" + android.os.Build.MODEL,
            "android=" + android.os.Build.VERSION.RELEASE + " (sdk " + android.os.Build.VERSION.SDK_INT + ")",
            "memory=" + used + "MB of " + total + "MB (max " + max + "MB)",
            "uptime=" + (SystemClock.elapsedRealtime() / 60000) + "min",
            "camera=" + if (WebShellActivity.liveCamera(context)) "live-stream" else "phone-camera",
            "events=" + EventLog.lineCount(context),
            ""
        ).joinToString("\n")
    }

    fun build(context: Context, diagnostics: String, webLog: String): String {
        val out = StringBuilder()
        out.append(header(context))
        out.append("\n=== shell events ===\n")
        out.append(EventLog.text(context).ifBlank { "(none)\n" })
        if (diagnostics.isNotBlank()) {
            out.append("\n=== diagnostics ===\n").append(diagnostics).append("\n")
        }
        if (webLog.isNotBlank()) {
            out.append("\n=== page log ===\n").append(webLog).append("\n")
        }
        return out.toString()
    }

    /** WhatsApp first, then WhatsApp Business, then whatever the phone offers. */
    fun share(context: Context, text: String) {
        val trimmed = if (text.length > MAX_SHARE) text.take(MAX_SHARE) + "\n… (اتقصّر)" else text
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "DeviceLog log")
            putExtra(Intent.EXTRA_TEXT, trimmed)
        }
        EventLog.add(context, "log_share", "diagnostics", "chars=" + trimmed.length)
        for (target in WHATSAPP_PACKAGES) {
            if (runCatching { context.startActivity(Intent(send).setPackage(target)); true }.getOrDefault(false)) return
        }
        runCatching { context.startActivity(Intent.createChooser(send, "ابعت اللوج")) }
    }
}
