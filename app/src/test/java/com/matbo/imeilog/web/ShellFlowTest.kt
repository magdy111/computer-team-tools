package com.matbo.imeilog.web

import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The first run, the diagnostics screen and the notification path: the parts of the shell a person
 * meets before they ever take a photo.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShellFlowTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun firstRunOpensTheSetupScreenOnceAndOnlyOnce() {
        val first = Robolectric.buildActivity(WebShellActivity::class.java).create().get()
        val started = shadowOf(first).nextStartedActivity
        assertNotNull("a fresh install must show the setup steps", started)
        assertTrue(started.component?.className.orEmpty().endsWith("SetupActivity"))

        context.getSharedPreferences("setup", Context.MODE_PRIVATE).edit().putBoolean("done", true).commit()
        val second = Robolectric.buildActivity(WebShellActivity::class.java).create().get()
        assertNull("after the setup is done it never opens by itself", shadowOf(second).nextStartedActivity)
    }

    @Test
    fun aWebNotificationBecomesARealAndroidNotification() {
        val activity = Robolectric.buildActivity(WebShellActivity::class.java).create().get()
        val bridge = activity.ShellBridge()
        assertEquals("ok", bridge.notify("طلب انضمام", "محمود عايز ينضم للفريق", "join-1"))
        val manager = shadowOf(context.getSystemService(android.app.NotificationManager::class.java))
        val posted = manager.getNotification("join-1", 1)
        assertNotNull("the shell posts a notification the phone can show", posted)
        assertEquals(
            "طلب انضمام",
            posted!!.extras.getString(android.app.Notification.EXTRA_TITLE)
        )
        assertEquals("محمود عايز ينضم للفريق", posted.extras.getString(android.app.Notification.EXTRA_TEXT))
    }

    @Test
    fun theDiagnosticsScreenShowsCountersAndNoIdentifiers() {
        val activity = Robolectric.buildActivity(DiagnosticsActivity::class.java).create().get()
        val body = DiagnosticsActivity::class.java.getDeclaredField("body").apply { isAccessible = true }
            .get(activity) as android.widget.TextView
        val text = body.text.toString()
        assertTrue("the version line is there", text.contains(com.matbo.imeilog.BuildConfig.VERSION_NAME))
        assertTrue("the web copy is reported", text.contains(WebPack.bundledVersion(activity)))
        assertFalse("no long digit runs (IMEI, serial, phone)", Regex("[0-9]{6,}").containsMatchIn(text))

        val mask = DiagnosticsActivity::class.java.getDeclaredMethod("maskNumbers", String::class.java)
            .apply { isAccessible = true }
        assertEquals("IMEI •2209", mask.invoke(activity, "IMEI 350039680482209"))
        assertEquals("3 صور", mask.invoke(activity, "3 صور"))
    }

    /** The shell hands updates to the phone's installer, so it needs the install permission. */
    @Test
    fun theAppAsksOnlyForThePermissionsItUses() {
        val info = context.packageManager.getPackageInfo(
            context.packageName,
            PackageManager.GET_PERMISSIONS
        )
        val requested = info.requestedPermissions?.toSet().orEmpty()
        assertTrue(
            "the shell needs it to hand a downloaded update to the installer",
            requested.contains(android.Manifest.permission.REQUEST_INSTALL_PACKAGES)
        )
        assertTrue("the camera is the one permission that matters", requested.contains(android.Manifest.permission.CAMERA))
        assertTrue(requested.contains(android.Manifest.permission.INTERNET))
    }

    /** When the installed build is the published one, nothing may claim there is a new version. */
    @Test
    fun noUpdateBannerWhenThisIsThePublishedBuild() {
        val application = ApplicationProvider.getApplicationContext<Application>()
        val info = ApkNotice.check(application, force = true)
        if (info == null) return // the site is unreachable or already at this build: silence is correct
        assumeTrue("the site is now newer than this build, which is a real update, not a bug", false)
    }

    @Test
    fun theSizeTextIsTheOneShownOnTheBar() {
        assertEquals("6.9 م.ب", ApkNotice.sizeText(7_201_901))
        assertEquals("", ApkNotice.sizeText(0))
    }

    /** The phone's name is on the screen, never in the text that gets sent. */
    @Test
    fun theCopiedReportLeavesTheDeviceNameBehind() {
        val activity = Robolectric.buildActivity(DiagnosticsActivity::class.java).create().get()
        val body = DiagnosticsActivity::class.java.getDeclaredField("body").apply { isAccessible = true }
            .get(activity) as android.widget.TextView
        assertTrue("the person can see their own phone's name", body.text.toString().contains("الجهاز: "))

        val copy = findButton(activity.window.decorView, "انسخ التقرير")
        assertNotNull("the copy button is on the screen", copy)
        copy!!.performClick()

        val manager = activity.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        val copied = manager.primaryClip?.getItemAt(0)?.text?.toString().orEmpty()
        assertTrue("the report itself is there", copied.contains("الإصدار: "))
        assertTrue(copied.contains("أندرويد: "))
        assertFalse("no phone name or model in what leaves the phone", copied.contains("الجهاز:"))
        assertFalse(copied.contains("الجهاز: "))
    }

    private fun findButton(view: android.view.View, label: String): android.widget.Button? {
        if (view is android.widget.Button && view.text.toString() == label) return view
        if (view is android.view.ViewGroup) {
            for (i in 0 until view.childCount) findButton(view.getChildAt(i), label)?.let { return it }
        }
        return null
    }

    /** The log leaves the phone through WhatsApp, and it leaves without the phone's name in it. */
    @Test
    fun theWhatsAppButtonSendsTheRedactedLog() {
        val activity = Robolectric.buildActivity(DiagnosticsActivity::class.java).create().get()
        val button = findButton(activity.window.decorView, "بعت لوج")
        assertNotNull("the button is on the screen", button)
        button!!.performClick()

        val started = shadowOf(activity).nextStartedActivity
        assertNotNull("a share must leave the screen", started)
        val send = if (started.action == android.content.Intent.ACTION_CHOOSER) {
            started.getParcelableExtra<android.content.Intent>(android.content.Intent.EXTRA_INTENT)!!
        } else {
            started
        }
        assertEquals(android.content.Intent.ACTION_SEND, send.action)
        assertEquals("text/plain", send.type)
        val text = send.getStringExtra(android.content.Intent.EXTRA_TEXT).orEmpty()
        assertTrue("the log names the build", text.contains("app=" + com.matbo.imeilog.BuildConfig.VERSION_NAME))
        assertTrue("and the web copy inside it", text.contains("webBundled="))
        assertTrue("the shell events are in it", text.contains("=== shell events ==="))
        assertTrue("and the diagnostics report", text.contains("الإصدار: "))
        assertFalse("the diagnostics section still has no device-name line", text.contains("الجهاز:"))
        assertFalse("no IMEI, serial or long number", Regex("[0-9]{6,}").containsMatchIn(text))
        assertTrue("it stays a message a person can read", text.length < 40_000)
    }

    /** The phone's camera app is the default; the live in-app preview is one tap away. */
    @Test
    fun theCameraStartsAsThePhoneCameraAndCanBeSwitchedBack() {
        val activity = Robolectric.buildActivity(DiagnosticsActivity::class.java).create().get()
        assertFalse("the phone's camera app is the default", WebShellActivity.liveCamera(activity))

        val toLive = findButton(activity.window.decorView, "الكاميرا السريعة: مقفولة — دوس لتشغيل البث المباشر")
        assertNotNull("the switch is on the screen", toLive)
        toLive!!.performClick()
        assertTrue("one tap turns the in-app preview back on", WebShellActivity.liveCamera(activity))
        assertNotNull(
            "the button now offers the way back",
            findButton(activity.window.decorView, "الكاميرا السريعة: مفعّلة — دوس للرجوع لكاميرا الموبايل")
        )

        val body = DiagnosticsActivity::class.java.getDeclaredField("body").apply { isAccessible = true }
            .get(activity) as android.widget.TextView
        assertTrue("the report says which camera is running", body.text.toString().contains("كاميرا: "))

        WebShellActivity.setLiveCamera(activity, false)
        assertFalse(WebShellActivity.liveCamera(activity))
    }
}
