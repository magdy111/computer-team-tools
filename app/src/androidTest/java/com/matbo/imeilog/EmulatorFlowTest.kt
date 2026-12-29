package com.matbo.imeilog

import android.graphics.Bitmap
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileOutputStream

/**
 * Emulator walkthrough. It does not assert strict outcomes yet: on this first run it
 * records, for every step, a screenshot plus the accessibility tree, so the real
 * assertions can be written against what the emulator actually exposes from the WebView.
 *
 * Everything lands in /sdcard/Download/devicelog-ci/ and is pulled by the workflow.
 */
@RunWith(AndroidJUnit4::class)
class EmulatorFlowTest {

    private lateinit var device: UiDevice
    private lateinit var out: File
    private val log = StringBuilder()

    private val pkg: String get() = InstrumentationRegistry.getInstrumentation().targetContext.packageName

    @Before
    fun setUp() {
        device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        out = File("/sdcard/Download/devicelog-ci").apply { mkdirs() }
    }

    private fun shot(name: String) {
        try {
            val bmp: Bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
            FileOutputStream(File(out, "$name.png")).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        } catch (t: Throwable) {
            log.appendLine("SHOT-FAIL $name ${t.message}")
        }
    }

    private fun dump(name: String) {
        try {
            device.dumpWindowHierarchy(File(out, "$name.xml"))
        } catch (t: Throwable) {
            log.appendLine("DUMP-FAIL $name ${t.message}")
        }
    }

    private fun step(name: String, block: () -> Unit) {
        log.appendLine("=== $name")
        try {
            block()
            log.appendLine("ok")
        } catch (t: Throwable) {
            log.appendLine("FAIL ${t.javaClass.simpleName}: ${t.message}")
        }
        shot(name)
        dump(name)
    }

    /** Tap by visible text, trying Arabic then English, and say what happened. */
    private fun tapText(vararg candidates: String): Boolean {
        for (c in candidates) {
            val o: UiObject2 = device.findObject(By.textContains(c)) ?: continue
            log.appendLine("tap '$c' -> ${o.text}")
            o.click()
            device.waitForIdle()
            SystemClockSleep(900)
            return true
        }
        log.appendLine("tap MISSED ${candidates.joinToString(" | ")}")
        return false
    }

    private fun SystemClockSleep(ms: Long) {
        try { Thread.sleep(ms) } catch (e: InterruptedException) { }
    }

    private fun launch() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val i = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
        i!!.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK)
        ctx.startActivity(i)
        device.wait(Until.hasObject(By.pkg(pkg).depth(0)), 30_000)
        SystemClockSleep(4000)
    }

    @Test
    fun walkthrough() {
        step("01-launch") { launch() }
        step("02-home") { device.waitForIdle(); SystemClockSleep(2000) }
        step("03-tab-list") { tapText("القائمة", "List") }
        step("04-tab-team") { tapText("الفريق", "Team") }
        step("05-tab-scan") { tapText("سكان", "Scan") }
        step("06-tab-send") { tapText("إرسال", "Send") }
        step("07-export") { tapText("تصدير وإرسال", "Export and send") }
        step("08-back") { device.pressBack(); SystemClockSleep(800) }
        step("09-bell") { tapText("الإشعارات", "Notifications") ; device.pressBack() }
        step("10-settings") { tapText("الإعدادات", "Settings") }
        step("11-language") { tapText("EN", "AR") ; device.pressBack() }
        step("12-camera-path") { tapText("التقاط بالكاميرا", "Take a photo") }
        step("13-after-camera") { device.pressBack(); SystemClockSleep(800) }
        step("14-photos-path") { tapText("من الصور", "From photos") }
        step("15-photos-ui") { device.pressBack(); SystemClockSleep(800) }
        File(out, "walkthrough.log").writeText(log.toString())
    }
}
