package com.matbo.imeilog

import android.graphics.Bitmap
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileOutputStream

/**
 * "من الصور" read test, version 3.
 *
 * What the earlier runs taught us, and what this version does about it:
 *  - the system picker (DocumentsUI on API 30) shows a grid of thumbnails with no file names as
 *    text, so tapping by name never matches. Each thumbnail does carry the content description
 *    "Preview the file <name>", so the pick is done on that node's bounds;
 *  - a pick only counts when the app's crop screen is actually up;
 *  - the read button's real label is "قراءة الصورة كاملة" (index.html #cropWhole).
 *
 * The workflow pushes every jpg from ci-assets into /sdcard/Pictures before the tests run.
 */
@RunWith(AndroidJUnit4::class)
class EmulatorReadTest {

    private lateinit var device: UiDevice
    private lateinit var out: File
    private val log = StringBuilder()

    private val pkg: String get() = InstrumentationRegistry.getInstrumentation().targetContext.packageName

    private val photos = listOf(
        "s948.jpg" to "Samsung SM-S948B/DS (IMG_9961)",
        "a37.jpg" to "Samsung SM-A376B/DS (IMG_9781)"
    )

    private fun flushLog() {
        try { File(out, "read.log").writeText(log.toString()) } catch (t: Throwable) { }
        try {
            val ext = InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null)
            if (ext != null) { ext.mkdirs(); File(ext, "read.log").writeText(log.toString()) }
        } catch (t: Throwable) { }
    }

    @Before
    fun setUp() {
        device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        out = File("/sdcard/Download/devicelog-ci-read").apply { mkdirs() }
        log.appendLine("setup-start")
        shell("pm grant $pkg android.permission.CAMERA")
        shell("pm grant $pkg android.permission.READ_EXTERNAL_STORAGE")
        shell("pm grant $pkg android.permission.WRITE_EXTERNAL_STORAGE")
        shell("wm size 1080x2340")
        shell("wm density 420")
        log.appendLine("run-ts=" + System.currentTimeMillis())
        log.appendLine("pkg=$pkg size=" + shell("wm size"))
        log.appendLine("pictures=" + shell("ls -l /sdcard/Pictures"))
        flushLog()
    }

    private fun shell(cmd: String): String = try {
        val pfd = InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(cmd)
        java.io.FileInputStream(pfd.fileDescriptor).use { it.readBytes().toString(Charsets.UTF_8).trim() }
    } catch (t: Throwable) {
        "shell-fail:${t.message}"
    }

    private fun shot(name: String) {
        try {
            val bmp: Bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
            FileOutputStream(File(out, "$name.png")).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        } catch (t: Throwable) {
            log.appendLine("SHOT-FAIL $name ${t.message}")
        }
    }

    private fun dump(name: String) {
        try {
            device.dumpWindowHierarchy(File(out, "$name.xml"))
        } catch (t: Throwable) {
            log.appendLine("DUMP-FAIL $name ${t.message}")
        }
    }

    private fun sleep(ms: Long) {
        try { Thread.sleep(ms) } catch (e: InterruptedException) { }
    }

    private fun step(name: String, block: () -> Unit) {
        log.appendLine("=== $name")
        try { block(); log.appendLine("ok") } catch (t: Throwable) {
            log.appendLine("FAIL ${t.javaClass.simpleName}: ${t.message}")
        }
        sleep(400)
        shot(name)
        dump(name)
    }

    private fun tapLabel(vararg candidates: String): Boolean {
        for (c in candidates) {
            val exact = device.findObject(By.text(c))
            if (exact != null) { log.appendLine("tap exact '$c'"); exact.click(); device.waitForIdle(); sleep(800); return true }
        }
        for (c in candidates) {
            val loose = device.findObject(By.textContains(c))
            if (loose != null) { log.appendLine("tap contains '$c' -> '${loose.text}'"); loose.click(); device.waitForIdle(); sleep(800); return true }
        }
        log.appendLine("tap MISSED ${candidates.joinToString(" | ")}")
        return false
    }

    private fun launch() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val i = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)!!
        i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK)
        ctx.startActivity(i)
        device.wait(Until.hasObject(By.pkg(pkg).depth(0)), 30_000)
        sleep(3000)
    }

    private fun onCropScreen(): Boolean =
        device.findObject(By.text("قراءة الصورة كاملة")) != null ||
            device.findObject(By.textContains("قراءة المنطقة")) != null ||
            device.findObject(By.textContains("إلغاء")) != null

    private fun pickerOpen(): Boolean =
        device.findObject(By.res("com.google.android.documentsui:id/dir_list")) != null ||
            device.findObject(By.textContains("RECENT IMAGES")) != null

    /** Tap the centre of a node's bounds. */
    private fun tapNode(node: android.graphics.Rect?): Boolean {
        if (node == null) return false
        val x = node.centerX(); val y = node.centerY()
        log.appendLine("tap bounds $x,$y")
        device.click(x, y)
        device.waitForIdle()
        sleep(3000)
        return true
    }

    private fun pickFile(fileName: String): Boolean {
        val listToggle = device.findObject(By.res("com.google.android.documentsui:id/sub_menu_list"))
            ?: device.findObject(By.desc("List view"))
        if (listToggle != null && pickerOpen()) {
            log.appendLine("picker: switching to list view")
            listToggle.click(); sleep(2000)
        }
        val row = device.findObject(By.text(fileName)) ?: device.findObject(By.textContains(fileName))
        if (row != null) {
            log.appendLine("picker: tapping row " + row.text)
            row.click(); device.waitForIdle(); sleep(3500)
            if (onCropScreen()) return true
            if (!pickerOpen()) { device.pressBack(); sleep(2000) }
        } else {
            log.appendLine("picker: no row with text " + fileName)
        }

        val preview = device.findObject(By.descContains("Preview the file " + fileName))
        if (preview != null) {
            val pb = preview.visibleBounds
            log.appendLine("picker: grid cell at " + pb)
            device.click(pb.left + (pb.width() * 0.12f).toInt(), pb.centerY())
            device.waitForIdle(); sleep(3500)
            if (onCropScreen()) return true
            if (!pickerOpen()) { device.pressBack(); sleep(2000) }
        }

        val search = device.findObject(By.res("com.google.android.documentsui:id/option_menu_search"))
            ?: device.findObject(By.desc("Search"))
        if (search != null && pickerOpen()) {
            log.appendLine("picker: using search")
            search.click(); sleep(1500)
            val field = device.findObject(By.clazz("android.widget.EditText"))
            if (field != null) {
                field.setText(fileName.substringBefore('.'))
                sleep(1500)
                device.pressEnter(); sleep(3000)
                val hit = device.findObject(By.textContains(fileName))
                    ?: device.findObject(By.descContains("Preview the file " + fileName))
                if (hit != null) {
                    hit.click(); device.waitForIdle(); sleep(3000)
                    if (onCropScreen()) return true
                } else {
                    log.appendLine("picker: search found nothing")
                }
            }
        }
        return false
    }

    private fun visibleText(): String {
        val sb = StringBuilder()
        device.findObjects(By.pkg(pkg)).forEach { o -> o.text?.let { if (it.isNotBlank()) sb.append(it).append(" | ") } }
        return sb.toString()
    }

    private fun readOne(fileName: String, label: String) {
        val tag = fileName.substringBefore('.')
        step("$tag-01-launch") { launch() }
        step("$tag-02-open-photos") { tapLabel("من الصور"); sleep(3000) }
        step("$tag-03-picker") { log.appendLine("picker open: " + pickerOpen()) }
        step("$tag-04-pick") {
            val ok = pickFile(fileName)
            log.appendLine("picked: $ok")
            if (!ok) log.appendLine("PICK FAILED for $fileName")
        }
        step("$tag-05-crop") { log.appendLine("on crop screen: " + onCropScreen()) }
        step("$tag-06-read-whole") {
            if (!tapLabel("قراءة الصورة كاملة", "Read the whole photo")) {
                log.appendLine("read-whole button not found")
            }
            sleep(3000)
        }
        step("$tag-07-reading") {
            for (i in 1..18) { sleep(5000) }
            log.appendLine("LABEL: $label")
            log.appendLine("TEXT: " + visibleText().take(2000))
        }
        step("$tag-08-result") { log.appendLine("TEXT2: " + visibleText().take(2000)) }
    }

    @Test
    fun readPhotos() {
        try {
            photos.forEach { (fileName, label) -> readOne(fileName, label) }
        } catch (t: Throwable) {
            log.appendLine("TEST-ABORT ${t.javaClass.simpleName}: ${t.message}")
        } finally {
            flushLog()
        }
    }
}
