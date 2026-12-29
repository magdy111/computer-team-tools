package com.matbo.imeilog.web

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.security.MessageDigest

/**
 * Proves every patch the manifest publishes, on the JVM, with no device involved.
 *
 * Each patch is applied to the exact APK it was built from, and the result must hash to the same
 * SHA-256 the manifest publishes. A patch that only "looks fine" fails here.
 */
class PatchApplyTest {

    private val dir = File("/downloads")
    private val manifest = File(dir, "version.json")

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun published(): JSONObject {
        assumeTrue("version.json is not on this machine", manifest.isFile)
        return JSONObject(manifest.readText())
    }

    private fun apkOf(json: JSONObject): File =
        File(dir, json.getString("apk").substringAfterLast('/'))

    private fun baseApk(version: String): File = File(dir, "DeviceLog-$version.apk")

    @Test
    fun theManifestDescribesTheApkNextToIt() {
        val json = published()
        val apk = apkOf(json)
        assumeTrue("the built APK is not on this machine", apk.isFile)
        assertEquals("the published size must be the file's size", apk.length(), json.getLong("size"))
        assertEquals("the published hash must be the file's hash", sha256(apk.readBytes()), json.getString("sha256"))
    }

    @Test
    fun everyPublishedPatchRebuildsTheExactApk() {
        val json = published()
        val apk = apkOf(json)
        assumeTrue("the built APK is not on this machine", apk.isFile)
        val patches = json.getJSONArray("patches")
        assertTrue("there is at least one patch", patches.length() > 0)
        for (i in 0 until patches.length()) {
            val entry = patches.getJSONObject(i)
            val from = entry.getString("from")
            val base = baseApk(from)
            assumeTrue("the $from APK is not on this machine", base.isFile)
            val patch = File(dir, entry.getString("url").substringAfterLast('/'))
            assertTrue("the patch from $from is missing", patch.isFile)
            assertEquals("the published patch size", patch.length(), entry.getLong("size"))
            assertEquals("the published patch hash", sha256(patch.readBytes()), entry.getString("sha256"))

            val result = Bsdiff40.apply(base.readBytes(), patch.readBytes())
            assertEquals("$from + patch must be the new APK, byte for byte", json.getLong("size"), result.size.toLong())
            assertEquals("$from + patch must hash to the published APK", json.getString("sha256"), sha256(result))
        }
    }

    /** The wrong patch must not silently "work": it produces different bytes, so the hash check fails. */
    @Test
    fun wrongBaseIsCaughtByTheHashCheck() {
        val json = published()
        val patches = json.getJSONArray("patches")
        if (patches.length() < 2) return
        val first = patches.getJSONObject(0)
        val second = patches.getJSONObject(1)
        val base = baseApk(first.getString("from"))
        val patch = File(dir, second.getString("url").substringAfterLast('/'))
        assumeTrue("both APKs and patches are needed", base.isFile && patch.isFile)
        val result = runCatching { Bsdiff40.apply(base.readBytes(), patch.readBytes()) }.getOrNull()
        if (result == null) return // rejected outright, which is just as good
        assertNotEquals(json.getString("sha256"), sha256(result))
    }

    private fun assertTrue(message: String, condition: Boolean) =
        org.junit.Assert.assertTrue(message, condition)
}
