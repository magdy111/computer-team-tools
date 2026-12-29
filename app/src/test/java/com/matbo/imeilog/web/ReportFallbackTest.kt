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
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket

/**
 * The report path that has to work with nothing else working: no network, app closed, app reopened,
 * network back - and the report goes out by itself.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ReportFallbackTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    /** Takes POSTs, answers what it is told to answer, and keeps what it received. */
    private class Endpoint(private val status: Int) {
        private val socket = ServerSocket(0, 20, InetAddress.getByName("127.0.0.1"))
        val received: MutableList<String> = java.util.Collections.synchronizedList(ArrayList())
        val port: Int get() = socket.localPort
        private var running = true

        init {
            Thread {
                while (running) {
                    val client = runCatching { socket.accept() }.getOrNull() ?: continue
                    Thread { handle(client) }.apply { isDaemon = true }.start()
                }
            }.apply { isDaemon = true }.start()
        }

        private fun handle(client: Socket) {
            client.use { c ->
                val input = c.getInputStream().bufferedReader()
                var length = 0
                while (true) {
                    val line = input.readLine() ?: break
                    if (line.isEmpty()) break
                    if (line.lowercase().startsWith("content-length:")) {
                        length = line.substringAfter(':').trim().toIntOrNull() ?: 0
                    }
                }
                val body = CharArray(length)
                var read = 0
                while (read < length) {
                    val n = input.read(body, read, length - read)
                    if (n <= 0) break
                    read += n
                }
                received.add(String(body, 0, read))
                val out = c.getOutputStream()
                out.write(("HTTP/1.1 " + status + " X\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok").toByteArray())
                out.flush()
            }
        }

        fun stop() {
            running = false
            runCatching { socket.close() }
        }
    }

    private fun reset(url: String) {
        File(context.filesDir, "reports").deleteRecursively()
        context.getSharedPreferences("report_fallback", Context.MODE_PRIVATE).edit()
            .putString("fallback_url", url)
            .putLong("fallback_url_at", System.currentTimeMillis())
            .commit()
        EventLog.clear(context)
    }

    @Test
    fun aReportSurvivesWithNoNetworkAndLeavesWhenItComesBack() {
        reset(url = "")
        // airplane mode: nothing to send to at all
        ReportFallback.onServerFailure(context, "read-failed", "the log")
        assertEquals("kept on the phone", 1, ReportFallback.pendingCount(context))
        assertTrue(EventLog.text(context).contains("report_failed") && EventLog.text(context).contains("primary"))

        // the app closes and opens again, and now the stand-by endpoint exists
        val endpoint = Endpoint(200)
        try {
            context.getSharedPreferences("report_fallback", Context.MODE_PRIVATE).edit()
                .putString("fallback_url", "http://127.0.0.1:" + endpoint.port + "/fallback/report")
                .putLong("fallback_url_at", System.currentTimeMillis()).commit()
            ReportFallback.flush(context)
            assertEquals("the report left", 0, ReportFallback.pendingCount(context))
            assertEquals("one post", 1, endpoint.received.size)
            val body = endpoint.received.first()
            assertTrue("it carries the log", body.contains("the log"))
            assertTrue("and a device id", body.contains("deviceId"))
            assertTrue("and the version", body.contains("appVersion"))
            assertTrue(EventLog.text(context).contains("report_ok") && EventLog.text(context).contains("fallback"))
        } finally {
            endpoint.stop()
        }
    }

    @Test
    fun aRefusedReportStaysAndWaitsLonger() {
        val endpoint = Endpoint(500)
        try {
            reset(url = "http://127.0.0.1:" + endpoint.port + "/fallback/report")
            ReportFallback.onServerFailure(context, "stall", "log text")
            assertEquals("still queued", 1, ReportFallback.pendingCount(context))
            val log = EventLog.text(context)
            assertTrue(log.contains("report_failed") && log.contains("fallback"))
            assertTrue("it names the next wait", log.contains("next in"))
            val before = endpoint.received.size
            ReportFallback.flush(context)
            assertEquals("the wait is respected", before, endpoint.received.size)
        } finally {
            endpoint.stop()
        }
    }

    @Test
    fun aReportTheMainServerTakesClearsTheQueue() {
        reset(url = "")
        ReportFallback.onServerFailure(context, "a", "t1")
        assertTrue(ReportFallback.pendingCount(context) > 0)
        ReportFallback.onServerSuccess(context)
        assertEquals(0, ReportFallback.pendingCount(context))
        assertTrue(EventLog.text(context).contains("report_ok") && EventLog.text(context).contains("primary"))
    }

    @Test
    fun nothingIsSentWhileTheStandByUrlIsEmpty() {
        reset(url = "")
        repeat(3) { ReportFallback.onServerFailure(context, "a", "t") }
        assertTrue(EventLog.text(context).contains("reportFallbackUrl is empty"))
        assertTrue("everything stays queued", ReportFallback.pendingCount(context) >= 3)
    }
}
