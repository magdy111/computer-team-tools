package com.matbo.imeilog.web

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller

/** The system's answer to a self-update session: it either installed or it did not. */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()
        // The number, kept next to the sentence: a report can then say which code the phone gave
        // instead of only how we worded it.
        context.getSharedPreferences("update_gate", Context.MODE_PRIVATE).edit()
            .putInt("install_status", status)
            .putString("install_status_message", message.take(240))
            .putLong("install_status_at", System.currentTimeMillis())
            .apply()
        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                EventLog.add(context, "self_update_confirm", "shell", "waiting for the user")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                if (confirm != null) {
                    runCatching {
                        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        context.startActivity(confirm)
                    }
                }
            }
            PackageInstaller.STATUS_SUCCESS -> {
                EventLog.add(context, "self_update_done", "shell", "installed")
                context.getSharedPreferences("update_gate", Context.MODE_PRIVATE).edit()
                    .remove("install_error").apply()
            }
            else -> {
                // The system's own reason, in words a member can act on. BLOCKED is what Auto
                // Blocker and MIUI return, and it used to read as "the update did not happen".
                val why = when (status) {
                    PackageInstaller.STATUS_FAILURE_BLOCKED ->
                        "التثبيت مرفوض من النظام — اقفل Auto Blocker أو اسمح بالتثبيت من المصدر وجرّب تاني"
                    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE ->
                        "النسخة مش متوافقة مع الجهاز"
                    PackageInstaller.STATUS_FAILURE_STORAGE ->
                        "المساحة مش كفاية على الجهاز"
                    PackageInstaller.STATUS_FAILURE_ABORTED ->
                        "التثبيت اتلغى قبل ما يخلص"
                    PackageInstaller.STATUS_FAILURE_INVALID ->
                        "ملف التحديث مش سليم — نزّله تاني"
                    else -> "التثبيت فشل (كود " + status + ")"
                }
                EventLog.add(context, "self_update_failed", "shell", "status=$status $message")
                context.getSharedPreferences("update_gate", Context.MODE_PRIVATE).edit()
                    .putString("install_error", why).apply()
            }
        }
    }
}
