package com.matbo.imeilog.web

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The log has to hold what happened, how long it took, and stay a size a person can send. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class EventLogTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun everyEntryCarriesTheEventTheScreenAndTheTime() {
        EventLog.clear(context)
        EventLog.add(context, "camera_open", "camera", "system-camera")
        val line = EventLog.text(context).trim()
        assertTrue("the event name is there", line.contains("camera_open"))
        assertTrue("the screen is there", line.contains("camera"))
        assertTrue("the details are there", line.contains("system-camera"))
        assertTrue("a timestamp is there", Regex("\\d\\d:\\d\\d:\\d\\d\\.\\d\\d\\d").containsMatchIn(line))
    }

    @Test
    fun aSlowStepGetsItsOwnLine() {
        EventLog.clear(context)
        EventLog.add(context, "read", "scan", "ocr", 2200)
        val lines = EventLog.text(context).lines().filter { it.isNotBlank() }
        assertEquals("the step and its slow twin", 2, lines.size)
        assertTrue(lines.any { it.contains("| slow |") && it.contains("2200ms") })
    }

    @Test
    fun aFastStepStaysOneLine() {
        EventLog.clear(context)
        EventLog.add(context, "tap", "home", "", 40)
        assertEquals(1, EventLog.text(context).lines().count { it.isNotBlank() })
    }

    @Test
    fun theFileNeverGrowsPastTheCap() {
        EventLog.clear(context)
        repeat(2100) { EventLog.add(context, "tick", "shell", it.toString()) }
        val lines = EventLog.text(context).lines().count { it.isNotBlank() }
        assertTrue("the log is capped, it was " + lines, lines <= 2000)
        assertTrue("and it keeps the newest", EventLog.text(context).contains("2099"))
    }

    @Test
    fun theHeaderNamesTheBuildAndTheWebCopy() {
        val header = LogReport.header(context)
        assertTrue(header.contains("app=" + com.matbo.imeilog.BuildConfig.VERSION_NAME))
        assertTrue(header.contains("webBundled=" + WebPack.bundledVersion(context)))
        assertTrue(header.contains("android="))
        assertTrue(header.contains("memory="))
    }

    @Test
    fun theSentLogHoldsTheShellAndThePageTogether() {
        EventLog.clear(context)
        EventLog.add(context, "camera_open", "camera", "system-camera")
        val text = LogReport.build(context, "diagnostics here", "{\"events\":[]}")
        assertTrue(text.contains("=== shell events ==="))
        assertTrue(text.contains("camera_open"))
        assertTrue(text.contains("=== diagnostics ==="))
        assertTrue(text.contains("=== page log ==="))
    }
}
