package com.matbo.imeilog.web

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/** One report a day, on its own, and it waits for a connection if there is none. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DailyReportTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun reset() {
        File(context.filesDir, "reports").deleteRecursively()
        context.getSharedPreferences("daily_report", Context.MODE_PRIVATE).edit().clear().commit()
        context.getSharedPreferences("report_fallback", Context.MODE_PRIVATE).edit()
            .putString("fallback_url", "")
            .putLong("fallback_url_at", System.currentTimeMillis())
            .commit()
        EventLog.clear(context)
    }

    @Test
    fun theFirstCallSendsAndTheNextOneWaitsADay() {
        reset()
        assertEquals("queued", DailyReport.maybeSend(context))
        assertEquals("too-soon", DailyReport.maybeSend(context))
        assertTrue("the day's report is in the queue", ReportFallback.pendingCount(context) >= 1)
        assertTrue(EventLog.text(context).contains("daily_report_failed"))
    }

    @Test
    fun aDayLaterItGoesAgain() {
        reset()
        DailyReport.maybeSend(context)
        context.getSharedPreferences("daily_report", Context.MODE_PRIVATE).edit()
            .putLong("last", System.currentTimeMillis() - 25 * 60 * 60 * 1000L).commit()
        assertTrue(DailyReport.due(context))
        assertEquals("queued", DailyReport.maybeSend(context))
        assertEquals("two reports, one per day", 2, ReportFallback.pendingCount(context))
    }

    @Test
    fun theReportCarriesTheLog() {
        reset()
        EventLog.add(context, "camera_open", "camera", "system-camera")
        DailyReport.maybeSend(context)
        val file = File(context.filesDir, "reports").listFiles()!!.first()
        val body = file.readText()
        assertTrue("the log is inside", body.contains("camera_open"))
        assertTrue("and the header", body.contains("app="))
    }
}
