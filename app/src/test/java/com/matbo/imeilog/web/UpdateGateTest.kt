package com.matbo.imeilog.web

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The forced-update rule: the minimum comes from the published manifest, a build below it is
 * blocked, and the block leaves a line the diagnostics screen can show.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class UpdateGateTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun manifest(minVersion: Int, versionCode: Int = 60) = """
        {"version":"1.7.60","versionCode":$versionCode,"minVersion":$minVersion,
         "apk":"https://x/DeviceLog-1.7.60.apk","size":7200000,"sha256":"abc","notes":"إصلاحات مهمة"}
    """.trimIndent()

    @Test
    fun theMinimumComesFromTheManifest() {
        val info = UpdateGate.parse(manifest(minVersion = 57))!!
        assertEquals(57, info.minVersion)
        assertEquals(60, info.versionCode)
        assertEquals("1.7.60", info.version)
        assertEquals(7200000L, info.size)
    }

    @Test
    fun aBuildBelowTheMinimumIsBlocked() {
        val info = UpdateGate.parse(manifest(minVersion = 57))!!
        assertTrue("56 is below 57", UpdateGate.isRequired(56, info))
        assertFalse("57 is allowed", UpdateGate.isRequired(57, info))
        assertFalse("58 is allowed", UpdateGate.isRequired(58, info))
    }

    /** A manifest that says nothing about a minimum blocks nobody: the app must never lock itself out. */
    @Test
    fun noMinimumMeansNoBlock() {
        val info = UpdateGate.parse("""{"version":"1.7.60","versionCode":60,"apk":"https://x/a.apk"}""")!!
        assertEquals(0, info.minVersion)
        assertFalse(UpdateGate.isRequired(1, info))
        assertFalse(UpdateGate.isRequired(56, null))
    }

    @Test
    fun aBrokenManifestIsNotAMinimum() {
        assertNull(UpdateGate.parse("not json"))
        assertNull(UpdateGate.parse("""{"version":"1.0","apk":"ftp://x/a.apk"}"""))
        assertNull(UpdateGate.parse("""{"apk":"https://x/a.apk"}"""))
    }

    @Test
    fun theScreenSaysHowBigTheUpdateIs() {
        assertEquals("6.9 م.ب", UpdateGate.sizeText(7_200_000))
        assertEquals("", UpdateGate.sizeText(0))
    }

    @Test
    fun theLogKeepsTheVersionAndTheDownloadResult() {
        UpdateGate.log(context, "installed=56 min=57 latest=1.7.57 → blocked")
        UpdateGate.log(context, "download 1.7.57 → ok")
        val text = UpdateGate.logText(context)
        assertTrue(text.contains("installed=56"))
        assertTrue(text.contains("min=57"))
        assertTrue(text.contains("download 1.7.57 → ok"))
    }
}
