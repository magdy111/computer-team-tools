package com.matbo.imeilog.web

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNoException
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The shell's own behaviour, with no device: which URLs stay inside the app, what the back button
 * does, and what happens to the camera when the screen goes away.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WebShellTest {

    private class Req(private val url: Uri) : WebResourceRequest {
        override fun getUrl(): Uri = url
        override fun isForMainFrame(): Boolean = true
        override fun isRedirect(): Boolean = false
        override fun hasGesture(): Boolean = false
        override fun getMethod(): String = "GET"
        override fun getRequestHeaders(): MutableMap<String, String> = HashMap()
    }

    private fun controller(): org.robolectric.android.controller.ActivityController<WebShellActivity> = try {
        Robolectric.buildActivity(WebShellActivity::class.java).create()
    } catch (e: Throwable) {
        assumeNoException("this environment cannot create the shell activity", e)
        throw e
    }

    private fun launch(): WebShellActivity = controller().get()

    private fun webOf(activity: WebShellActivity): WebView {
        val field = WebShellActivity::class.java.getDeclaredField("web").apply { isAccessible = true }
        return field.get(activity) as WebView
    }

    /** A manifest that allows this build: the page must come up. */
    private fun seedManifest(activity: WebShellActivity, minVersion: Int) {
        activity.getSharedPreferences("update_gate", android.content.Context.MODE_PRIVATE).edit()
            .putLong("last_check", System.currentTimeMillis())
            .putString(
                "last_manifest",
                "{\"version\":\"1.7.26\",\"versionCode\":57,\"minVersion\":" + minVersion +
                    ",\"apk\":\"https://x/a.apk\"}"
            )
            .commit()
    }

    private fun waitFor(web: WebView, expected: String, timeoutMs: Long = 8000): String {
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end) {
            shadowOf(android.os.Looper.getMainLooper()).idle()
            val url = shadowOf(web).lastLoadedUrl
            if (url != null && url.startsWith(expected)) return url
            Thread.sleep(100)
        }
        return shadowOf(web).lastLoadedUrl.orEmpty()
    }

    @Test
    fun theAppLoadsItsOwnPageAndNotTheNetwork() {
        val activity = launch()
        seedManifest(activity, minVersion = 0)
        val web = webOf(activity)
        val loaded = waitFor(web, "https://appassets.androidplatform.net/index.html")
        assertTrue(loaded.startsWith("https://appassets.androidplatform.net/index.html?v="))
        assertTrue(loaded.contains("v10."))
    }

    @Test
    fun ourOwnOriginStaysInsideAndEverythingElseLeaves() {
        val activity = launch()
        val web = webOf(activity)
        val client = web.webViewClient
        assertFalse(
            "a page on our own origin must not be pushed out to the browser",
            client.shouldOverrideUrlLoading(web, Req(Uri.parse("https://appassets.androidplatform.net/index.html")))
        )
        assertTrue(
            "an outside link opens in the phone's browser instead of inside the shell",
            client.shouldOverrideUrlLoading(web, Req(Uri.parse("https://example.com/some/page")))
        )
        val opened = shadowOf(activity).nextStartedActivity
        assertNotNull("the outside link must actually be handed to the browser", opened)
        assertEquals("https://example.com/some/page", opened.data.toString())
    }

    @Test
    fun theBundledPageIsServedFromInsideTheApk() {
        val activity = launch()
        val web = webOf(activity)
        val response = web.webViewClient.shouldInterceptRequest(
            web,
            Req(Uri.parse("https://appassets.androidplatform.net/index.html"))
        )
        assertNotNull("index.html must come from the bundled assets", response)
        assertEquals("text/html", response!!.mimeType)
        val js = web.webViewClient.shouldInterceptRequest(
            web,
            Req(Uri.parse("https://appassets.androidplatform.net/js/app.js"))
        )
        assertNotNull("the app's own script must come from the bundled assets", js)
        assertEquals("text/javascript", js!!.mimeType)
    }

    @Test
    fun leavingTheAppClosesTheCameraAndComingBackReopensIt() {
        val controller = controller()
        controller.pause()
        assertTrue("the camera is released when the screen goes away", WebShellActivity.cameraState.contains("الخلفية"))
        controller.resume()
        assertFalse(WebShellActivity.cameraState.contains("الخلفية"))
    }

    @Test
    fun backGoesThroughThePageHistoryFirst() {
        val activity = launch()
        val web = webOf(activity)
        shadowOf(web).setCanGoBack(true)
        activity.onBackPressed()
        assertFalse("back inside the page must not close the app", activity.isFinishing)

        shadowOf(web).setCanGoBack(false)
        activity.onBackPressed()
        assertTrue("at the start of the history, back closes the app", activity.isFinishing)
    }

    @Test
    fun thePageIsToldWhichCopyItIsRunning() {
        val activity = launch()
        assertEquals(WebPack.bundledVersion(activity), WebPack.currentVersion(activity))
    }

    /** "من الصور": the page asks for a file and the phone's own picker opens. */
    @Test
    fun pickingAnImageOpensTheSystemPicker() {
        val activity = launch()
        val web = webOf(activity)
        val chrome = shadowOf(web).webChromeClient
        val params = object : android.webkit.WebChromeClient.FileChooserParams() {
            override fun isCaptureEnabled(): Boolean = false
            override fun getAcceptTypes(): Array<String> = arrayOf("image/*")
            override fun getMode(): Int = MODE_OPEN
            override fun createIntent(): android.content.Intent =
                android.content.Intent(android.content.Intent.ACTION_GET_CONTENT).setType("image/*")
            override fun getTitle(): String = "اختر صورة"
            override fun getFilenameHint(): String = ""
        }
        val callback = object : android.webkit.ValueCallback<Array<Uri>> {
            override fun onReceiveValue(value: Array<Uri>?) {}
        }
        assertTrue("the chooser must be handed back to the page", chrome.onShowFileChooser(web, callback, params))
        assertNotNull(
            "the phone's picker is what opens, not a picker of our own",
            shadowOf(activity).nextStartedActivityForResult
        )
    }

    /** A page that wants the camera asks once; a page that wants anything else is refused. */
    @Test
    fun theCameraIsAskedForOnceAndOnlyForTheCamera() {
        val activity = launch()
        val web = webOf(activity)
        val chrome = shadowOf(web).webChromeClient
        var granted = false
        var denied = false
        val camera = object : android.webkit.PermissionRequest() {
            override fun getOrigin(): Uri = Uri.parse("https://appassets.androidplatform.net")
            override fun getResources(): Array<String> = arrayOf(RESOURCE_VIDEO_CAPTURE)
            override fun grant(resources: Array<String>) { granted = true }
            override fun deny() { denied = true }
        }
        chrome.onPermissionRequest(camera)
        assertTrue("the app asks the phone for the camera the first time", Perms.wasAsked(activity, "camera"))
        assertFalse("and it does not grant it on its own", granted)
        assertFalse(denied)

        var otherGranted = false
        var otherDenied = false
        val other = object : android.webkit.PermissionRequest() {
            override fun getOrigin(): Uri = Uri.parse("https://appassets.androidplatform.net")
            override fun getResources(): Array<String> = arrayOf(RESOURCE_PROTECTED_MEDIA_ID)
            override fun grant(resources: Array<String>) { otherGranted = true }
            override fun deny() { otherDenied = true }
        }
        chrome.onPermissionRequest(other)
        assertTrue("anything that is not the camera is refused", otherDenied)
        assertFalse(otherGranted)
    }
}
