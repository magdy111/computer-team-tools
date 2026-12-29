package com.matbo.imeilog.web

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File
import java.security.MessageDigest

/**
 * The app updates itself.
 *
 * Nobody should have to hunt for a download link again: on every start (and after a web update)
 * the shell asks the site what the newest build is, and if this phone is behind it fetches the
 * update and hands it to the system installer.
 *
 * The update travels as a **patch** whenever the site publishes one for exactly this build:
 * a few hundred kilobytes instead of seven megabytes. Applying it means rebuilding this app's own
 * APK from the copy the phone already has, then checking the result against the published
 * SHA-256 before anything is installed. If there is no patch for this build, or the patch does
 * not reproduce the published APK byte for byte, it falls back to the full APK.
 *
 * What Android does not allow, and no code can change: a normal app cannot install silently.
 * Without device-owner / MDM the system shows its own "Update this app?" screen and the user
 * taps once. That confirm is the floor. What we remove is everything before it: finding the
 * update, choosing the file, downloading it, opening it.
 */
object SelfUpdate {

    private const val PREFS = "self_update"
    private const val KEY_LAST = "last_attempt"
    private const val KEY_INSTALLED_CODE = "installed_code"
    private const val COOLDOWN_MS = 30 * 60 * 1000L

    /** What the shell is doing right now, for the log and the report. */
    @Volatile
    var state: String = "idle"
        private set

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun sha256(file: File): String = sha256(file.readBytes())

    /**
     * One attempt, off the main thread. Returns a short line describing what happened.
     */
    fun run(context: Context, info: UpdateGate.Info?, force: Boolean = false): String {
        val installed = context.packageManager.getPackageInfo(context.packageName, 0).versionCode
        if (info == null) { state = "no-manifest"; return state }
        if (info.versionCode <= installed) { state = "current"; return state }

        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val last = prefs.getLong(KEY_LAST, 0L)
        if (!force && System.currentTimeMillis() - last < COOLDOWN_MS) { state = "waiting"; return state }
        prefs.edit().putLong(KEY_LAST, System.currentTimeMillis()).apply()

        if (!UpdateGate.canInstall(context)) { state = "no-install-permission"; return state }
        // An 8 MB APK on a phone with no room fails halfway, and the member sees "download failed"
        // for what is really a full disk. Say it before spending their data.
        val need = (if (info.size > 0L) info.size else 8L * 1024 * 1024) + 16L * 1024 * 1024
        if (context.cacheDir.usableSpace in 1 until need) {
            EventLog.add(context, "self_update_no_space", "shell", "free=" + context.cacheDir.usableSpace + " need=" + need)
            state = "no-space"
            return state
        }

        EventLog.add(context, "self_update", "shell", "have=$installed site=${info.versionCode}")

        // 1) patch, when the site published one for exactly this build
        val patch = info.patches.firstOrNull { it.from == installed }
        if (patch != null) {
            state = "patching"
            val patched = patchToApk(context, patch, info)
            if (patched != null) {
                EventLog.add(context, "self_update_patch_ok", "shell", "from=$installed bytes=${patched.length()}")
                state = "installing-patch"
                return if (install(context, patched)) "patch-installed" else "patch-install-failed"
            }
            EventLog.add(context, "self_update_patch_failed", "shell", "from=$installed -> full")
        }

        // 2) full APK
        state = "downloading"
        val apk = UpdateGate.download(context, info) { }
        if (apk == null) { state = "download-failed"; return state }
        if (info.sha256.isNotBlank() && !sha256(apk).equals(info.sha256, true)) {
            apk.delete()
            state = "apk-hash-mismatch"
            return state
        }
        state = "installing"
        return if (install(context, apk)) "apk-installed" else "apk-install-failed"
    }

    /**
     * Rebuild the new APK from the installed one plus the published patch, then check it against
     * the published SHA-256. Any mismatch means the patch is not trustworthy for this phone.
     */
    private fun patchToApk(context: Context, patch: UpdateGate.Patch, info: UpdateGate.Info): File? = runCatching {
        val dir = File(context.cacheDir, "selfupdate").apply { mkdirs() }
        val patchFile = File(dir, "update.patch")
        UpdateGate.downloadTo(patch.url, patchFile) ?: return null
        if (patch.size > 0 && patchFile.length() != patch.size) { patchFile.delete(); return null }
        if (patch.sha256.isNotBlank() && !sha256(patchFile).equals(patch.sha256, true)) {
            patchFile.delete()
            EventLog.add(context, "self_update_patch_hash", "shell", "patch-sha-mismatch")
            return null
        }
        val base = File(context.applicationInfo.sourceDir)
        val rebuilt = File(dir, "rebuilt.apk")
        if (rebuilt.exists()) rebuilt.delete()
        val bytes = Bsdiff40.apply(base.readBytes(), patchFile.readBytes())
        rebuilt.writeBytes(bytes)
        patchFile.delete()
        val got = sha256(bytes)
        if (info.sha256.isNotBlank() && !got.equals(info.sha256, true)) {
            EventLog.add(context, "self_update_patch_mismatch", "shell", "got=$got want=${info.sha256}")
            rebuilt.delete()
            return null
        }
        rebuilt
    }.getOrNull()

    /**
     * Hand the APK to the system installer through a session, which is the closest an ordinary app
     * gets to a real update: the phone still shows its own confirm screen once.
     */
    fun install(context: Context, apk: File): Boolean {
        var session = -1
        val committed = runCatching {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            if (Build.VERSION.SDK_INT >= 31) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
            }
        }
        val sessionId = installer.createSession(params)
        session = sessionId
        installer.openSession(sessionId).use { session ->
            apk.inputStream().use { input ->
                session.openWrite("base.apk", 0, apk.length()).use { out ->
                    input.copyTo(out)
                    session.fsync(out)
                }
            }
            val intent = Intent(context, InstallResultReceiver::class.java).apply {
                putExtra(PackageInstaller.EXTRA_SESSION_ID, sessionId)
            }
            val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val pending = PendingIntent.getBroadcast(context, sessionId, intent, flags or PendingIntent.FLAG_UPDATE_CURRENT)
            session.commit(pending.intentSender)
        }
        EventLog.add(context, "self_update_session", "shell", "committed")
        true
        }.getOrElse {
            EventLog.add(context, "self_update_session_failed", "shell", it.message ?: it.javaClass.simpleName)
            // A failed session left open counts against the system's limit; close it before retrying.
            if (session >= 0) runCatching { context.packageManager.packageInstaller.abandonSession(session) }
            false
        }
        if (committed) return true
        // Last resort: the old path, which opens the phone's installer on the file directly.
        return UpdateGate.install(context, apk)
    }
}
