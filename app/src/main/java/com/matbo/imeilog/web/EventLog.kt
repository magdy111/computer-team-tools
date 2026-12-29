package com.matbo.imeilog.web

import android.content.Context
import android.os.SystemClock
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * One line per thing that happened, so a log can answer "what did the app do, and how long did it
 * take" without guessing. Every entry carries a timestamp in milliseconds, the screen, the event and
 * how long it took; anything over 1.5 seconds is also written as its own `slow` line, and an
 * operation still running after 5 seconds is written as `stall` while it is still running.
 *
 * The file is capped, so a phone that has been used for months still sends a log that fits.
 */
object EventLog {

    private const val FILE = "events.log"
    private const val MAX_LINES = 2000
    private const val MAX_BYTES = 400_000L
    private const val SLOW_MS = 1500L
    private const val STALL_MS = 5000L

    private val lock = Any()
    /** How many lines the file holds, kept in memory so an append never has to read the file. */
    private var knownLines = -1
    private val timeFormat = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)

    private fun file(context: Context): File = File(context.filesDir, FILE)

    fun add(context: Context, event: String, screen: String = "", details: String = "", ms: Long = -1L) {
        val stamp = timeFormat.format(Date())
        val took = if (ms >= 0L) ms.toString() + "ms" else "-"
        val line = listOf(stamp, event, screen.ifBlank { "-" }, took, details.replace("\n", " ⏎ ")).joinToString(" | ")
        synchronized(lock) {
            runCatching {
                val f = file(context)
                if (knownLines < 0) knownLines = if (f.isFile) f.readLines().size else 0
                f.appendText(line + "\n")
                knownLines++
                if (ms >= SLOW_MS) {
                    f.appendText(stamp + " | slow | " + screen.ifBlank { "-" } + " | " + ms + "ms | " + event + "\n")
                    knownLines++
                }
                // Reading the file on every event is what makes a busy screen slow; the count in
                // memory says when a trim is due.
                if (knownLines > MAX_LINES || f.length() > MAX_BYTES) {
                    val lines = f.readLines()
                    if (lines.size > MAX_LINES) f.writeText(lines.takeLast(MAX_LINES).joinToString("\n") + "\n")
                    knownLines = if (lines.size > MAX_LINES) MAX_LINES else lines.size
                }
            }
        }
    }

    /** Times a block and logs it with its duration, whatever it did. */
    inline fun <T> timed(context: Context, event: String, screen: String = "", details: String = "", block: () -> T): T {
        val started = SystemClock.elapsedRealtime()
        try {
            return block()
        } finally {
            add(context, event, screen, details, SystemClock.elapsedRealtime() - started)
        }
    }

    /**
     * Runs work on a background thread and complains if it is still running after five seconds: a
     * stall is written once, with what was running, while the work carries on.
     */
    fun background(context: Context, event: String, screen: String = "", details: String = "", block: () -> Unit) {
        val started = SystemClock.elapsedRealtime()
        val thread = Thread {
            try {
                block()
            } catch (t: Throwable) {
                add(context, "error", screen, event + ": " + (t.message ?: t.javaClass.simpleName), SystemClock.elapsedRealtime() - started)
            } finally {
                add(context, event, screen, details, SystemClock.elapsedRealtime() - started)
            }
        }.apply { isDaemon = true; priority = Thread.MIN_PRIORITY }
        thread.start()
        val watchdog = Thread {
            Thread.sleep(STALL_MS)
            if (thread.isAlive) add(context, "stall", screen, event + " still running after " + STALL_MS + "ms")
        }.apply { isDaemon = true }
        watchdog.start()
    }

    fun text(context: Context): String = synchronized(lock) {
        runCatching { file(context).readText() }.getOrDefault("")
    }

    fun clear(context: Context) {
        synchronized(lock) { runCatching { file(context).delete() } }
    }

    fun lineCount(context: Context): Int = text(context).lines().count { it.isNotBlank() }
}
