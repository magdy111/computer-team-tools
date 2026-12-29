package com.matbo.imeilog.web

import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream

/**
 * A reader for the patch files we publish (`BSDIFF40`, the format bspatch reads).
 *
 * The app itself never applies an APK patch - installing is the phone's business - so this lives in
 * the test sources: it proves, on the JVM, that what we publish can be turned back into the exact
 * APK we signed, from the previous build and from the older 1.6.9 baseline.
 */
object Bsdiff40 {

    private fun offtin(buf: ByteArray, off: Int): Long {
        var y = (buf[off + 7].toInt() and 0x7F).toLong()
        for (i in 6 downTo 0) y = y * 256 + (buf[off + i].toInt() and 0xFF)
        return if ((buf[off + 7].toInt() and 0x80) != 0) -y else y
    }

    fun apply(old: ByteArray, patch: ByteArray): ByteArray {
        require(patch.size > 32 && String(patch, 0, 8, Charsets.US_ASCII) == "BSDIFF40") { "not a BSDIFF40 patch" }
        val ctrlLen = offtin(patch, 8).toInt()
        val diffLen = offtin(patch, 16).toInt()
        val newSize = offtin(patch, 24).toInt()
        require(ctrlLen > 0 && diffLen > 0 && newSize > 0) { "bad patch header" }
        require(32 + ctrlLen + diffLen <= patch.size) { "truncated patch" }

        val ctrl = bunzip(patch, 32, ctrlLen)
        val diff = bunzip(patch, 32 + ctrlLen, diffLen)
        val extra = bunzip(patch, 32 + ctrlLen + diffLen, patch.size - 32 - ctrlLen - diffLen)

        val out = ByteArray(newSize)
        var oldPos = 0
        var ctrlPos = 0
        var diffPos = 0
        var extraPos = 0
        var outPos = 0
        while (outPos < newSize) {
            require(ctrlPos + 24 <= ctrl.size) { "control stream ended early" }
            val x = offtin(ctrl, ctrlPos).toInt()
            val y = offtin(ctrl, ctrlPos + 8).toInt()
            val z = offtin(ctrl, ctrlPos + 16).toInt()
            ctrlPos += 24
            for (k in 0 until x) {
                require(oldPos + k in old.indices) { "diff reads past the old file" }
                require(diffPos + k < diff.size) { "diff stream ended early" }
                out[outPos + k] = ((old[oldPos + k].toInt() and 0xFF) + (diff[diffPos + k].toInt() and 0xFF)).toByte()
            }
            outPos += x
            oldPos += x
            diffPos += x
            require(extraPos + y <= extra.size) { "extra stream ended early" }
            System.arraycopy(extra, extraPos, out, outPos, y)
            outPos += y
            extraPos += y
            oldPos += z
        }
        return out
    }

    private fun bunzip(src: ByteArray, off: Int, len: Int): ByteArray {
        val slice = src.copyOfRange(off, off + len)
        BZip2CompressorInputStream(ByteArrayInputStream(slice)).use { input ->
            val out = ByteArrayOutputStream()
            input.copyTo(out)
            return out.toByteArray()
        }
    }
}
