package com.matbo.imeilog.web

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * The pack rules, on the JVM with the real bundled assets: what ships is what runs, a pack that is
 * missing anything is refused, leftovers are deleted, and a reset goes back to the copy in the APK.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WebPackTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun bundledPaths(): List<String> {
        val out = ArrayList<String>()
        fun walk(prefix: String) {
            for (name in context.assets.list(prefix) ?: emptyArray()) {
                val path = if (prefix.isEmpty()) name else "$prefix/$name"
                val nested = context.assets.list(path) ?: emptyArray()
                if (nested.isNotEmpty()) walk(path) else out.add(path.removePrefix("web/"))
            }
        }
        walk("web")
        return out
    }

    private fun copyBundledInto(dir: File): File {
        for (path in bundledPaths()) {
            val target = File(dir, path)
            target.parentFile?.mkdirs()
            context.assets.open("web/$path").use { input -> target.outputStream().use { input.copyTo(it) } }
        }
        return dir
    }

    @Test
    fun bundledCopyIsTheVersionWeBuilt() {
        val declared = org.json.JSONObject(
            context.assets.open("web/app-version.json").use { it.readBytes().toString(Charsets.UTF_8) }
        ).getString("version")
        assertTrue("a web version is declared", Regex("^v10\\.\\d+$").matches(declared))
        assertEquals("what ships is what runs", declared, WebPack.bundledVersion(context))
        assertNull("a fresh install runs the bundled copy", WebPack.installedDir(context))
    }

    @Test
    fun everyBundledFileIsPresentAndNonEmpty() {
        val paths = bundledPaths()
        assertTrue("the bundled copy must carry the whole site", paths.size >= 60)
        for (path in paths) {
            val bytes = context.assets.open("web/$path").use { it.readBytes() }
            assertTrue("$path is empty", bytes.isNotEmpty())
        }
        // the catalog the phones actually read, at the size we bundled
        val catalog = File(File(context.cacheDir, "catalog-check"), "phones.json").apply {
            parentFile?.mkdirs()
            context.assets.open("web/catalog/phones.json").use { input -> outputStream().use { input.copyTo(it) } }
        }
        assertTrue(catalog.length() > 300_000L)
    }

    @Test
    fun aNewPackIsInstalledAndThenDroppedOnReset() {
        val dir = copyBundledInto(File(context.cacheDir, "pack-test"))
        assertTrue(WebPack.verify(context, dir))
        assertTrue(WebPack.installFromDir(context, dir, "v10.999", bundledPaths().toSet()))
        assertEquals("v10.999", WebPack.currentVersion(context))
        assertNotNull(WebPack.installedDir(context))
        // a file of the pack is what the loader serves now
        val stream = WebPack.localStream(context, "app-version.json")
        assertNotNull(stream)
        assertTrue(stream!!.reader().readText().contains(WebPack.bundledVersion(context)))
        WebPack.reset(context)
        assertNull(WebPack.installedDir(context))
        assertEquals(WebPack.bundledVersion(context), WebPack.currentVersion(context))
    }

    @Test
    fun aPackMissingOneFileIsRefused() {
        val dir = copyBundledInto(File(context.cacheDir, "pack-broken"))
        assertTrue(File(dir, "js/app.js").delete())
        assertFalse("a pack with a hole must never install", WebPack.verify(context, dir))
        assertFalse(WebPack.installFromDir(context, dir, "v10.998", null))
        assertEquals(WebPack.bundledVersion(context), WebPack.currentVersion(context))
    }

    @Test
    fun filesTheManifestDoesNotMentionArePurged() {
        val dir = copyBundledInto(File(context.cacheDir, "pack-orphan"))
        val orphan = File(dir, "old/leftover.js").apply { parentFile?.mkdirs(); writeText("x") }
        assertTrue(orphan.isFile)
        WebPack.pruneOrphans(dir, bundledPaths().toSet())
        assertFalse("an orphan from an older update must be deleted", orphan.exists())
        assertTrue(File(dir, "index.html").isFile)
    }

    @Test
    fun thePageAlwaysHasOneAddress() {
        // The page keeps one address, and the address carries the installed pack version so a
        // web update can never be answered from the WebView's cached copy of the old build.
        val url = WebPack.startUrl(context)
        assertTrue(url.startsWith("https://appassets.androidplatform.net/index.html?v="))
        assertTrue(url.contains("v10."))
        assertTrue(WebPack.isInternal(android.net.Uri.parse("https://appassets.androidplatform.net/index.html")))
        assertFalse(WebPack.isInternal(android.net.Uri.parse("https://example.com/")))
        assertFalse(WebPack.isInternal(null))
    }
}
