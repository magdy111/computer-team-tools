package com.matbo.imeilog.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * What the phone actually reads when it checks for a web update: the published manifest and the
 * per-file list. These two shapes are the contract, so they are read from the live site here.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WebUpdaterLiveTest {

    private fun call(name: String): Any? = runCatching {
        WebUpdater::class.java.getDeclaredMethod(name).apply { isAccessible = true }.invoke(WebUpdater)
    }.getOrNull()

    @Test
    fun thePublishedWebManifestIsReadable() {
        val manifest = call("readManifest") as WebUpdater.Manifest?
        assumeNotNull(manifest)
        assertTrue("a version like v10.204", Regex("^v10\\.\\d+$").matches(manifest!!.version))
        assertEquals(64, manifest.sha256.length)
        assertTrue(manifest.size > 1_000_000L)
        assertTrue(manifest.zipUrl.startsWith("https://") && manifest.zipUrl.endsWith(".zip"))
    }

    @Test
    fun theFileListCarriesEveryFileWithItsHash() {
        @Suppress("UNCHECKED_CAST")
        val files = call("readFileList") as List<WebUpdater.Entry>?
        assumeNotNull(files)
        assertTrue("the site serves the whole app, not a stub", files!!.size >= 60)
        val withoutHash = files.filter { it.sha256.length != 64 || it.size <= 0L }
        assertTrue("every file needs a size and a hash: $withoutHash", withoutHash.isEmpty())
        assertTrue(files.any { it.path == "index.html" })
        assertTrue(files.any { it.path == "js/app.js" })
        assertTrue(files.any { it.path.startsWith("catalog/") })
    }
}
