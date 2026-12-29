package com.matbo.imeilog.web

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings

/**
 * Permissions are asked once and never again. After a refusal the app keeps working with whatever
 * it has, and the way back is a button in the setup screen that opens the exact settings page -
 * not another prompt.
 */
object Perms {

    private const val PREFS = "perm_asked"
    private const val PREFS_OPENED = "perm_opened"

    /**
     * Which settings screen actually opened last. A member's report can then say where the phone
     * really landed instead of us describing a screen we cannot see.
     */
    fun rememberOpened(context: Context, kind: String, detail: String) {
        runCatching {
            context.getSharedPreferences(PREFS_OPENED, Context.MODE_PRIVATE).edit()
                .putString("kind", kind)
                .putString("detail", detail.take(240))
                .putLong("at", System.currentTimeMillis())
                .apply()
        }
    }

    fun lastOpened(context: Context): Triple<String, String, Long>? = runCatching {
        val prefs = context.getSharedPreferences(PREFS_OPENED, Context.MODE_PRIVATE)
        val kind = prefs.getString("kind", null)
        if (kind == null) null
        else Triple(kind, prefs.getString("detail", "").orEmpty(), prefs.getLong("at", 0L))
    }.getOrNull()

    fun granted(context: Context, permission: String): Boolean =
        context.checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED

    fun wasAsked(context: Context, key: String): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(key, false)

    fun markAsked(context: Context, key: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(key, true).apply()
    }

    /** True only the first time: one system prompt per permission, ever. */
    fun shouldAsk(context: Context, key: String, permission: String): Boolean =
        !granted(context, permission) && !wasAsked(context, key)

    /** The phone's own page for this app, where every permission can be flipped. */
    fun openAppSettings(context: Context): Boolean {
        val opened = runCatching {
            context.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
            true
        }.getOrDefault(false)
        if (opened) rememberOpened(context, "app-settings", "package:" + context.packageName)
        return opened
    }

    /** Battery optimisation list; on many Chinese ROMs the autostart list sits next to it. */
    fun openBatterySettings(context: Context): Boolean {
        val candidates = listOf(
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS)
        )
        for (intent in candidates) {
            if (runCatching {
                    context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    true
                }.getOrDefault(false)
            ) {
                rememberOpened(context, "battery-settings", intent.action.orEmpty())
                return true
            }
        }
        return openAppSettings(context)
    }

    /** The autostart page of the maker's ROM, falling back step by step when it is not there. */
    fun openAutostart(context: Context): Boolean {
        val maker = (Build.MANUFACTURER + " " + Build.BRAND).lowercase()
        val components = when {
            maker.contains("xiaomi") || maker.contains("redmi") || maker.contains("poco") -> listOf(
                "com.miui.securitycenter/com.miui.permcenter.autostart.AutoStartManagementActivity"
            )
            maker.contains("oppo") || maker.contains("realme") || maker.contains("oneplus") -> listOf(
                "com.coloros.safecenter/com.coloros.safecenter.permission.startup.StartupAppListActivity",
                "com.oppo.safe/com.oppo.safe.permission.startup.StartupAppListActivity"
            )
            maker.contains("vivo") || maker.contains("iqoo") -> listOf(
                "com.vivo.permissionmanager/com.vivo.permissionmanager.activity.BgStartUpManagerActivity"
            )
            maker.contains("samsung") -> listOf(
                "com.samsung.android.lool/com.samsung.android.sm.ui.battery.BatteryActivity"
            )
            maker.contains("infinix") || maker.contains("tecno") || maker.contains("itel") ||
                maker.contains("transsion") -> listOf(
                "com.transsion.phonemaster/com.transsion.phonemaster.ui.power.PowerActivity",
                "com.transsion.phonemaster/com.transsion.phonemaster.activity.PowerActivity"
            )
            maker.contains("huawei") || maker.contains("honor") -> listOf(
                "com.huawei.systemmanager/com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"
            )
            else -> emptyList()
        }
        for (component in components) {
            val intent = Intent().setClassName(
                component.substringBefore('/'),
                component.substringAfter('/')
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (runCatching {
                    context.startActivity(intent)
                    true
                }.getOrDefault(false)
            ) {
                rememberOpened(context, "autostart", component)
                return true
            }
        }
        // Nothing of the maker's own: the app page, then the battery list.
        rememberOpened(context, "autostart-fallback", components.joinToString(","))
        return openAppSettings(context) || openBatterySettings(context)
    }
}
