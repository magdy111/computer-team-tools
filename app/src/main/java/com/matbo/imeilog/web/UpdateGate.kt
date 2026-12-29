package com.matbo.imeilog.web

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * A build that is older than the minimum the site announces cannot be used: the screen that says so
 * is the only thing it shows, with one way out - the update itself.
 *
 * The minimum comes from `minVersion` in the published `version.json`, so it can be raised later
 * without shipping anything. Installing is still the phone's own installer: the shell downloads the
 * APK and hands it over, it never installs anything by itself.
 */
object UpdateGate {

    private const val MANIFEST = "https://magdy111.github.io/computer-team-tools/version.json"
    private const val FALLBACK = "https://raw.githubusercontent.com/magdy111/computer-team-tools/main/version.json"
    private const val PREFS = "update_gate"
    private const val KEY_LAST_CHECK = "last_check"
    private const val KEY_LOG = "log"
    private const val CHECK_EVERY_MS = 10 * 60 * 1000L

    /** One published patch: rebuild [from] into the newest build without downloading it whole. */
    data class Patch(val from: Int, val url: String, val size: Long, val sha256: String)

    data class Info(
        val version: String,
        val versionCode: Int,
        val minVersion: Int,
        val apkUrl: String,
        val size: Long,
        val sha256: String,
        val notes: String,
        val patches: List<Patch> = emptyList()
    )

    fun parse(text: String): Info? = runCatching {
        val json = JSONObject(text)
        val version = json.optString("version").ifBlank { return null }
        val url = json.optString("apk").ifBlank { json.optString("url") }
            .ifBlank { json.optString("downloadUrl") }
        if (!url.startsWith("http", true)) return null
        Info(
            version = version,
            versionCode = json.optInt("versionCode", 0),
            minVersion = json.optInt("minVersion", 0),
            apkUrl = url,
            size = json.optLong("size", 0L),
            sha256 = json.optString("sha256").lowercase(),
            notes = json.optString("notes").ifBlank { json.optString("notes_en") },
            patches = runCatching {
                val arr = json.optJSONArray("patches") ?: return@runCatching emptyList<Patch>()
                (0 until arr.length()).mapNotNull { i ->
                    val o = arr.optJSONObject(i) ?: return@mapNotNull null
                    val url = o.optString("url")
                    val from = o.optInt("fromCode", 0)
                    if (!url.startsWith("http", true) || from <= 0) null
                    else Patch(from, url, o.optLong("size", 0L), o.optString("sha256").lowercase())
                }
            }.getOrDefault(emptyList())
        )
    }.getOrNull()

    private fun fetch(url: String): String? = runCatching {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 15_000
        connection.setRequestProperty("Cache-Control", "no-cache")
        val text = connection.inputStream.bufferedReader().use { it.readText() }
        connection.disconnect()
        text
    }.getOrNull()

    /** The published manifest, or the last one this phone saw when the network is not there. */
    fun manifest(context: Context, force: Boolean = false): Info? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val last = prefs.getLong(KEY_LAST_CHECK, 0L)
        if (!force && System.currentTimeMillis() - last < CHECK_EVERY_MS) {
            prefs.getString("last_manifest", null)?.let { return parse(it) }
        }
        val text = fetch(MANIFEST) ?: fetch(FALLBACK) ?: return prefs.getString("last_manifest", null)?.let { parse(it) }
        val info = parse(text) ?: return prefs.getString("last_manifest", null)?.let { parse(it) }
        prefs.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).putString("last_manifest", text).apply()
        return info
    }

    /**
     * The manifest this phone last saw, exactly as published. The page asks for `version.json`
     * too, and inside the shell that request must get the same answer the gate got - never a copy
     * of the file that happened to be in the web pack the day it was built.
     */
    fun cachedManifestText(context: Context): String? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("last_manifest", null)

    /** True when this build is older than the minimum the site allows. */
    fun isRequired(installedCode: Int, info: Info?): Boolean =
        info != null && info.minVersion > 0 && installedCode < info.minVersion

    fun required(context: Context, installedCode: Int, force: Boolean = false): Info? {
        val info = manifest(context, force) ?: return null
        val needed = isRequired(installedCode, info)
        log(
            context,
            "installed=" + installedCode + " min=" + info.minVersion + " latest=" + info.version +
                " → " + if (needed) "blocked" else "ok"
        )
        return if (needed) info else null
    }

    /** Downloads the APK and checks it against the published hash before anyone is offered it. */
    fun download(context: Context, info: Info, onProgress: (Int) -> Unit = {}): File? {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val target = File(dir, "DeviceLog-" + info.version + ".apk")
        val ok = runCatching {
            val connection = URL(info.apkUrl).openConnection() as HttpURLConnection
            connection.connectTimeout = 15_000
            connection.readTimeout = 60_000
            connection.instanceFollowRedirects = true
            val total = connection.contentLength.toLong()
            val digest = MessageDigest.getInstance("SHA-256")
            connection.inputStream.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var read = 0L
                    var lastPercent = -1
                    while (true) {
                        val n = input.read(buffer)
                        if (n <= 0) break
                        output.write(buffer, 0, n)
                        digest.update(buffer, 0, n)
                        read += n
                        if (total > 0) {
                            val percent = (read * 100 / total).toInt()
                            if (percent != lastPercent) {
                                lastPercent = percent
                                onProgress(percent)
                            }
                        }
                    }
                }
            }
            connection.disconnect()
            val hash = digest.digest().joinToString("") { "%02x".format(it) }
            val sizeOk = info.size <= 0L || target.length() == info.size
            val hashOk = info.sha256.isBlank() || hash == info.sha256
            if (!sizeOk || !hashOk) {
                target.delete()
                false
            } else {
                true
            }
        }.getOrDefault(false)
        log(context, "download " + info.version + " → " + if (ok) "ok" else "failed")
        return if (ok) target else null
    }

    /** True when the phone will let this app hand an APK to its installer. */
    /** Stream one file to disk, no hashing here: the caller checks it. */
    fun downloadTo(url: String, target: File): File? = runCatching {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 15_000
        connection.readTimeout = 60_000
        connection.setRequestProperty("Cache-Control", "no-cache")
        connection.inputStream.use { input -> target.outputStream().use { output -> input.copyTo(output) } }
        connection.disconnect()
        target
    }.getOrNull()

    fun canInstall(context: Context): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.packageManager.canRequestPackageInstalls() else true

    /**
     * What this maker calls the extra switch that stands between a downloaded APK and the installer.
     * The text is one line for the screen; the kind is what the settings button opens.
     */
    fun guideFor(context: Context): Pair<String, String> {
        val maker = (android.os.Build.MANUFACTURER + " " + android.os.Build.BRAND).lowercase()
        return when {
            maker.contains("samsung") -> Pair(
                "على سامسونج: اقفل Auto Blocker مؤقتًا لحد ما التحديث يثبت، وبعدها رجّعه تاني.",
                "autoblocker"
            )
            maker.contains("xiaomi") || maker.contains("redmi") || maker.contains("poco") -> Pair(
                "على شاومي: اسمح بالتثبيت من المصدر، واقفل «فحص تطبيقات MIUI» لو ظهر.",
                "install_via_usb"
            )
            maker.contains("oppo") || maker.contains("realme") || maker.contains("oneplus") -> Pair(
                "على Oppo/Realme/OnePlus: اسمح بالتثبيت من المصدر، واقفل «فحص التثبيت» مؤقتًا.",
                "security_settings"
            )
            maker.contains("vivo") || maker.contains("iqoo") -> Pair(
                "على فيفو: اسمح بالتثبيت من مصادر غير معروفة، واقفل الفحص مؤقتًا.",
                "security_settings"
            )
            maker.contains("huawei") || maker.contains("honor") -> Pair(
                "على هواوي/هونر: اقفل Pure Mode مؤقتًا لحد ما التحديث يثبت.",
                "security_settings"
            )
            else -> Pair("اسمح للتطبيق إنه يثبّت من مصدر غير معروف، وبعدها ارجع.", "unknown_sources")
        }
    }

    /** Opens the closest settings page this phone has for that kind. Never changes anything itself. */
    fun openInstallSettings(context: Context, kind: String): Boolean {
        log(context, "install_settings_" + kind)
        val candidates = when (kind) {
            "unknown_sources" -> listOf(
                Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
                    .setData(Uri.parse("package:" + context.packageName))
            )
            "autoblocker", "security_settings", "pure_mode" -> listOf(
                Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS),
                Intent(android.provider.Settings.ACTION_SETTINGS)
            )
            "install_via_usb" -> listOf(
                Intent(android.provider.Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS),
                Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS),
                Intent(android.provider.Settings.ACTION_SETTINGS)
            )
            else -> listOf(Intent(android.provider.Settings.ACTION_SETTINGS))
        }
        for (intent in candidates) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (runCatching { context.startActivity(intent); true }.getOrDefault(false)) return true
        }
        return false
    }

    /** The phone's own switch for "install unknown apps", opened on this app's page. */
    fun openInstallPermission(context: Context): Boolean {
        log(context, "install_perm_missing")
        // Not every skin answers the per-app page; each fallback is one the phone may know.
        val candidates = listOf(
            Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
                .setData(Uri.parse("package:" + context.packageName)),
            Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES),
            Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS),
            Intent(android.provider.Settings.ACTION_SETTINGS)
        )
        for (intent in candidates) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (runCatching { context.startActivity(intent); true }.getOrDefault(false)) {
                log(context, "install_perm_page " + intent.action)
                return true
            }
        }
        return false
    }

    /** Hands the downloaded file to the phone's own installer. */
    fun install(context: Context, file: File): Boolean = runCatching {
        log(context, "installer_opened")
        val uri = androidx.core.content.FileProvider.getUriForFile(
            context,
            context.packageName + ".fileprovider",
            file
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        true
    }.getOrDefault(false)

    fun openInBrowser(context: Context, url: String): Boolean = runCatching {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }.getOrDefault(false)

    /** Current build, the minimum allowed and what the download did: kept for the diagnostics screen. */
    fun log(context: Context, line: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stamp = java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date())
        val old = prefs.getString(KEY_LOG, "").orEmpty().lines().filter { it.isNotBlank() }.takeLast(19)
        prefs.edit().putString(KEY_LOG, (old + ("[" + stamp + "] " + line)).joinToString("\n")).apply()
    }

    fun logText(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LOG, "").orEmpty()

    fun sizeText(bytes: Long): String =
        if (bytes <= 0L) "" else String.format("%.1f", bytes / 1024.0 / 1024.0) + " م.ب"
}
