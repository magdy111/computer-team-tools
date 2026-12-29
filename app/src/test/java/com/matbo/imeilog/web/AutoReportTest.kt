package com.matbo.imeilog.web

import android.content.Context
import android.webkit.WebView
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A report by itself must never turn into a flood, and the same problem must not be sent twice a day. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AutoReportTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private fun web() = WebView(context)

    @Test
    fun oneReportGoesOutAndTheNextOneWaits() {
        context.getSharedPreferences("auto_report", Context.MODE_PRIVATE).edit().clear().commit()
        EventLog.clear(context)
        assertEquals("asked", AutoReport.trigger(context, "read-failed", "read-failed", web()))
        assertEquals("too-soon", AutoReport.trigger(context, "read-failed", "read-failed", web()))
        assertEquals("too-soon", AutoReport.trigger(context, "stall", "stall", web()))
        assertTrue(EventLog.text(context).contains("too soon"))
    }

    @Test
    fun theSameProblemIsNotSentTwiceInADay() {
        val prefs = context.getSharedPreferences("auto_report", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
        assertEquals("asked", AutoReport.trigger(context, "read-failed", "read-failed", web()))
        prefs.edit().putLong("last_sent", System.currentTimeMillis() - 11 * 60 * 1000L).commit()
        assertEquals("already-sent", AutoReport.trigger(context, "read-failed", "read-failed", web()))
        assertEquals("asked", AutoReport.trigger(context, "stall", "stall", web()))
    }

    @Test
    fun withoutAPageNothingIsPretended() {
        context.getSharedPreferences("auto_report", Context.MODE_PRIVATE).edit().clear().commit()
        assertEquals("no-page", AutoReport.trigger(context, "boom", "boom", null))
    }

    @Test
    fun aBadSessionIsReportedOnceAtTheNextStart() {
        val prefs = context.getSharedPreferences("auto_report", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
        AutoReport.noteSessionError(context, "gate-blocked")
        AutoReport.reportPreviousSession(context, web())
        assertTrue(EventLog.text(context).contains("previous-session-error"))
        AutoReport.reportPreviousSession(context, web())
    }
}
