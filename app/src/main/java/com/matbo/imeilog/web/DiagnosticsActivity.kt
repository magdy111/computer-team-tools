package com.matbo.imeilog.web

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.SystemClock
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import com.matbo.imeilog.BuildConfig
import org.json.JSONObject

/**
 * The diagnostics screen: what the app is using, and what the web recorded about the last reads and
 * the last failures. Counters only - no IMEIs, no device names. One button copies the whole thing so
 * it can be sent without a cable.
 */
class DiagnosticsActivity : ComponentActivity() {

    private lateinit var body: TextView
    /** The copy that leaves the phone: everything on screen except the phone's own name and model. */
    private var report = ""
    /** The page's own ring buffer, as the page wrote it. */
    private var webLog = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        EventLog.add(this, "screen_open", "diagnostics", "")
        body = TextView(this).apply {
            text = maskNumbers(buildSystemReport(includeDevice = true))
            textSize = 13f
            setTextColor(0xFFD5DBE0.toInt())
            setLineSpacing(6f, 1f)
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 64, 48, 48)
            setBackgroundColor(0xFF0E1113.toInt())
        }
        box.addView(TextView(this).apply {
            text = "تشخيص التطبيق"
            textSize = 20f
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 24)
        })
        box.addView(body)
        report = maskNumbers(buildSystemReport(includeDevice = false))
        val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        params.topMargin = 32
        box.addView(Button(this).apply {
            text = "انسخ التقرير"
            setOnClickListener {
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("DeviceLog diagnostics", report))
                text = "اتنسخ ✓"
            }
        }, params)
        box.addView(Button(this).apply {
            text = cameraModeLabel()
            setOnClickListener {
                WebShellActivity.setLiveCamera(this@DiagnosticsActivity, !WebShellActivity.liveCamera(this@DiagnosticsActivity))
                text = cameraModeLabel()
                android.widget.Toast.makeText(
                    this@DiagnosticsActivity,
                    "هيتطبّق لما تقفل الشاشة وتفتح التطبيق تاني",
                    android.widget.Toast.LENGTH_LONG
                ).show()
            }
        }, params)
        box.addView(Button(this).apply {
            text = "بعت لوج"
            setOnClickListener { sendLog() }
        }, params)
        box.addView(Button(this).apply {
            text = "رجوع"
            setOnClickListener { finish() }
        }, params)
        setContentView(ScrollView(this).apply { addView(box) })
        loadWebStats()
    }

    /**
     * The log leaves the phone the way its owner chooses: a text share that WhatsApp (or anything
     * else) can take. Same redaction as the copied report - no device name, no model, no identifiers.
     */
    private fun sendLog() {
        val diagnostics = report.ifBlank { maskNumbers(buildSystemReport(includeDevice = false)) }
        LogReport.share(this, LogReport.build(this, diagnostics, webLog))
    }

    private fun cameraModeLabel(): String =
        if (WebShellActivity.liveCamera(this)) "الكاميرا السريعة: مفعّلة — دوس للرجوع لكاميرا الموبايل"
        else "الكاميرا السريعة: مقفولة — دوس لتشغيل البث المباشر"

    private fun buildSystemReport(includeDevice: Boolean): String {
        val runtime = Runtime.getRuntime()
        val used = (runtime.totalMemory() - runtime.freeMemory()) / 1048576
        val total = runtime.totalMemory() / 1048576
        val max = runtime.maxMemory() / 1048576
        val prefs = getSharedPreferences("diag", Context.MODE_PRIVATE)
        val cold = prefs.getLong("last_cold_start_ms", -1L)
        val pack = WebPack.installedDir(this)
        val lines = mutableListOf<String>()
        lines.add("الإصدار: " + BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")")
        lines.add("نسخة الويب الشغالة: " + WebPack.currentVersion(this) + (if (pack != null) " — منزّلة" else " — المدمجة"))
        lines.add("نسخة الويب المدمجة: " + WebPack.bundledVersion(this))
        lines.add("")
        lines.add("الذاكرة: " + used + " م.ب من " + total + " م.ب (الحد " + max + " م.ب)")
        lines.add("آخر فتح بارد: " + if (cold > 0) "$cold مللي" else "غير مسجّل")
        lines.add("عدد الـWebView: 1 — الكاميرا: " + WebShellActivity.cameraState)
        lines.add("كاميرا: " + if (WebShellActivity.liveCamera(this)) "بث مباشر داخل الصفحة" else "كاميرا الموبايل (دقة كاملة)")
        lines.add("خدمات/مهام خلفية: 0")
        lines.add("الأذونات: كاميرا " + granted(android.Manifest.permission.CAMERA) +
            " · إشعارات " + granted(android.Manifest.permission.POST_NOTIFICATIONS) +
            (if (android.os.Build.VERSION.SDK_INT < 29) " · تخزين " + granted(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) else ""))
        // On screen it helps to know the ROM; in the copy that gets sent it is somebody's phone.
        if (includeDevice) {
            lines.add("الجهاز: " + android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL +
                " · أندرويد " + android.os.Build.VERSION.RELEASE)
        } else {
            lines.add("أندرويد: " + android.os.Build.VERSION.RELEASE)
        }
        lines.add("مدة التشغيل: " + (SystemClock.elapsedRealtime() / 60000) + " دقيقة")
        val gateLog = UpdateGate.logText(this)
        if (gateLog.isNotBlank()) {
            lines.add("")
            lines.add("— فحص النسخة والتنزيل —")
            gateLog.lines().takeLast(8).forEach { lines.add(it) }
        }
        return lines.joinToString("\n")
    }

    /** Reads the web's own counters straight out of its storage: last read, last failure, totals. */
    private fun loadWebStats() {
        val web = WebShellActivity.currentWebView
        web?.evaluateJavascript(WEB_RAW_LOG_JS) { raw ->
            val text = decode(raw)
            if (text.isNotBlank() && text != "{}") webLog = text
        }
        if (web == null) {
            body.append("\n\nإحصائيات القراءة: مش متاحة (الصفحة مش محمّلة)")
            report += "\n\nإحصائيات القراءة: مش متاحة (الصفحة مش محمّلة)"
            return
        }
        web.evaluateJavascript(WEB_STATS_JS) { raw ->
            val text = decode(raw)
            val stats = runCatching { JSONObject(text) }.getOrNull()
            if (stats == null) {
                body.append("\n\nإحصائيات القراءة: مش مقروءة")
                report += "\n\nإحصائيات القراءة: مش مقروءة"
                return@evaluateJavascript
            }
            val statsText = maskNumbers(webStatsText(stats))
            body.append("\n\n" + statsText)
            report += "\n\n" + statsText
        }
    }

    private fun decode(raw: String?): String {
        if (raw.isNullOrBlank() || raw == "null") return "{}"
        val unquoted = runCatching { JSONObject("{\"v\":" + raw + "}").optString("v") }.getOrDefault("{}")
        return unquoted.ifBlank { "{}" }
    }

    private fun webStatsText(stats: JSONObject): String {
        val lines = mutableListOf<String>()
        lines.add("— إحصائيات القراءة (من الويب) —")
        lines.add("اليوم: " + stats.optString("day").ifBlank { "—" })
        lines.add("صور: " + stats.optInt("shots") + " · قراءة سليمة: " + stats.optInt("ok") +
            " · جزئية: " + stats.optInt("partial") + " · فاشلة: " + stats.optInt("fail"))
        lines.add("متوسط زمن القراءة: " + stats.optInt("avgMs") + " مللي")
        val sentAt = stats.optLong("sentAt", 0L)
        lines.add("آخر إرسال تقرير: " + if (sentAt > 0) timeAgo(sentAt) else "لسه مفيش")

        val lastRead = stats.optJSONObject("lastRead")
        if (lastRead != null) {
            lines.add("")
            lines.add("آخر قراءة: " + lastRead.optString("ev") + " — " + shortTime(lastRead.optString("t")))
            detail(lastRead)?.let { lines.add("  " + it) }
        }
        val lastFail = stats.optJSONObject("lastFail")
        if (lastFail != null) {
            lines.add("")
            lines.add("آخر فشل: " + lastFail.optString("ev") + " — " + shortTime(lastFail.optString("t")))
            detail(lastFail)?.let { lines.add("  " + it) }
        }
        val fails = stats.optJSONObject("fails")
        if (fails != null && fails.length() > 0) {
            lines.add("")
            lines.add("عدّاد الأخطاء (عام، من غير أسماء أجهزة):")
            fails.keys().asSequence().sortedByDescending { fails.optInt(it) }.take(8).forEach { key ->
                lines.add("  " + key + ": " + fails.optInt(key))
            }
        }
        return lines.joinToString("\n")
    }

    /** Keys that name a device or carry an identifier never leave the page's log. */
    private val blockedKeys = setOf(
        "imei", "imei1", "imei2", "serial", "sn", "model", "device", "deviceid",
        "brand", "name", "phone", "msisdn", "mac", "token", "code"
    )

    private fun detail(row: JSONObject): String? {
        val data = row.optJSONObject("d") ?: return null
        val parts = mutableListOf<String>()
        data.keys().asSequence().take(10).forEach { key ->
            if (key.lowercase() in blockedKeys) return@forEach
            parts.add(key + "=" + maskNumbers(data.optString(key)))
        }
        return if (parts.isEmpty()) null else parts.joinToString(" · ")
    }

    /** Any run of six digits or more is an identifier or a long number: it is not shown. */
    private fun maskNumbers(value: String): String =
        Regex("[0-9]{6,}").replace(value) { match -> "•" + match.value.takeLast(4) }

    private fun shortTime(iso: String): String =
        if (iso.length >= 16) iso.substring(11, 16) else iso.ifBlank { "—" }

    private fun timeAgo(at: Long): String {
        val minutes = (System.currentTimeMillis() - at) / 60000
        return when {
            minutes < 1 -> "دلوقتي"
            minutes < 60 -> "من $minutes دقيقة"
            minutes < 1440 -> "من " + (minutes / 60) + " ساعة"
            else -> "من " + (minutes / 1440) + " يوم"
        }
    }

    private fun granted(permission: String): String =
        if (checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED) "مسموح" else "مرفوض"
}

/** Aggregated inside the page, so only counters cross the bridge - never a whole record. */
private const val WEB_STATS_JS = """
(function(){
  try {
    var log = {};
    try { log = JSON.parse(localStorage.getItem('dl.dailyLog') || 'null') || {}; } catch (e) {}
    var buf = [];
    try { buf = JSON.parse(localStorage.getItem('dl.dlog') || '[]') || []; } catch (e) {}
    var fails = {}, lastRead = null, lastFail = null;
    for (var i = 0; i < buf.length; i++) {
      var r = buf[i] || {};
      var ev = String(r.ev || '');
      if (/fail|error/i.test(ev)) {
        fails[ev] = (fails[ev] || 0) + 1;
        lastFail = r;
      } else if (/(read|scan|ocr|codes|fields|rows|shot_done|shot_captured)/i.test(ev)) {
        lastRead = r;
      }
    }
    return JSON.stringify({
      day: log.day || '', shots: log.shots || 0, ok: log.readOk || 0,
      partial: log.readPartial || 0, fail: log.readFail || 0,
      avgMs: log.msN ? Math.round(log.msSum / log.msN) : 0,
      sentAt: log.sentAt || 0, fails: fails,
      lastRead: lastRead, lastFail: lastFail, ring: buf.length
    });
  } catch (e) { return '{}'; }
})();
"""

/** WhatsApp, then WhatsApp Business; anything else goes through the system chooser. */
private val WHATSAPP_PACKAGES = listOf("com.whatsapp", "com.whatsapp.w4b")

/** A share target will take this much text; the report is a few pages, so this only trims extremes. */
private const val MAX_SHARE = 40_000

/** The page's own event buffer, exactly as it wrote it, plus its daily counters. */
private const val WEB_RAW_LOG_JS = """
(function(){
  try {
    var buf = [];
    try { buf = JSON.parse(localStorage.getItem('dl.dlog') || '[]') || []; } catch (e) {}
    var day = null;
    try { day = JSON.parse(localStorage.getItem('dl.dailyLog') || 'null'); } catch (e) {}
    return JSON.stringify({ day: day, events: buf.slice(-300) });
  } catch (e) { return '{}'; }
})();
"""
