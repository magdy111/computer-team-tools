package com.matbo.imeilog.web

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

/**
 * The published `version.json` has to be read by an older installed build, so its shape is a
 * contract. These tests feed the real published file to the parser the app uses.
 */
class ManifestParseTest {

    private val parse = ApkNotice::class.java.getDeclaredMethod("parse", String::class.java).apply {
        isAccessible = true
    }

    private fun info(text: String): ApkNotice.Info? = parse.invoke(ApkNotice, text) as ApkNotice.Info?

    @Test
    fun publishedManifestIsReadable() {
        val file = File("/downloads/version.json")
        org.junit.Assume.assumeTrue("version.json is not on this machine", file.isFile)
        val text = file.readText()
        val json = JSONObject(text)
        val parsed = info(text)
        assertNotNull("the published manifest must parse", parsed)
        assertEquals(json.getString("version"), parsed!!.version)
        assertEquals(json.getInt("versionCode"), parsed.versionCode)
        assertEquals(json.getLong("size"), parsed.size)
        assertEquals(true, parsed.apkUrl.startsWith("https://") && parsed.apkUrl.endsWith(".apk"))
    }

    /** Every older build reads `apk`, `url` or `downloadUrl`: all three must keep working. */
    @Test
    fun urlFallsBackThroughTheOlderKeys() {
        assertEquals("https://x/a.apk", info("""{"version":"1.0","url":"https://x/a.apk"}""")!!.apkUrl)
        assertEquals("https://x/a.apk", info("""{"version":"1.0","downloadUrl":"https://x/a.apk"}""")!!.apkUrl)
    }

    @Test
    fun junkIsRejectedInsteadOfShown() {
        assertNull(info("""{"version":"1.0","apk":"ftp://x/a.apk"}"""))
        assertNull(info("""{"version":"","apk":"https://x/a.apk"}"""))
        assertNull(info("""{"version":"1.0"}"""))
        assertNull(info("not json at all"))
    }

    /** A manifest with no versionCode must never look "newer" to a build that compares numbers. */
    @Test
    fun missingVersionCodeIsZero() {
        val parsed = info("""{"version":"9.9.9","apk":"https://x/a.apk"}""")
        assertEquals(0, parsed!!.versionCode)
        assertEquals(0L, parsed.size)
    }

    @Test
    fun patchesArrayCarriesTheOlderBaselines() {
        val file = File("/downloads/version.json")
        org.junit.Assume.assumeTrue("version.json is not on this machine", file.isFile)
        val json = JSONObject(file.readText())
        val patches = json.getJSONArray("patches")
        val from = (0 until patches.length()).map { patches.getJSONObject(it).getString("from") }
        assertEquals("the manifest lists a patch for every build people still have", true, from.isNotEmpty())
        assertEquals("no duplicate baselines", from.size, from.toSet().size)
        for (i in 0 until patches.length()) {
            val p = patches.getJSONObject(i)
            assertEquals(true, p.getString("url").startsWith("https://"))
            assertEquals(64, p.getString("sha256").length)
            assertEquals(true, p.getLong("size") > 0L)
        }
    }
}
