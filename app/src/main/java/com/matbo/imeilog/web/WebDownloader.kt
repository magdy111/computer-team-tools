package com.matbo.imeilog.web

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.util.Base64
import java.io.File

/**
 * Saving files the web app produces (the Excel sheet, a backup, the log). Inside a browser a link
 * with `download` just works; inside the shell it has to be written to the phone's Downloads folder
 * here, otherwise the tap does nothing at all.
 */
object WebDownloader {

    private const val FOLDER = "DeviceLog"

    private fun safeName(name: String, mime: String): String {
        val cleaned = name.replace(Regex("[\\\\/:*?\"<>|\\r\\n]"), "_").trim()
        val base = cleaned.ifBlank { "DeviceLog" }
        return if (base.contains('.')) base else base + extensionFor(mime)
    }

    private fun extensionFor(mime: String): String = when {
        mime.contains("spreadsheet") || mime.contains("excel") -> ".xlsx"
        mime.contains("csv") -> ".csv"
        mime.contains("json") -> ".json"
        mime.contains("pdf") -> ".pdf"
        mime.contains("zip") -> ".zip"
        mime.contains("image/png") -> ".png"
        mime.contains("image/jpeg") -> ".jpg"
        else -> ""
    }

    /** Writes bytes to Downloads/DeviceLog and returns a short line to show the user. */
    fun save(context: Context, name: String, mime: String, bytes: ByteArray): String {
        val fileName = safeName(name, mime)
        val type = mime.ifBlank { "application/octet-stream" }
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                    put(android.provider.MediaStore.MediaColumns.MIME_TYPE, type)
                    put(
                        android.provider.MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER
                    )
                    put(android.provider.MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: return "تعذر حفظ الملف"
                resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return "تعذر حفظ الملف"
                values.clear()
                values.put(android.provider.MediaStore.MediaColumns.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } else {
                @Suppress("DEPRECATION")
                val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), FOLDER)
                dir.mkdirs()
                File(dir, fileName).writeBytes(bytes)
            }
            "تم حفظ " + fileName + " في التنزيلات"
        }.getOrElse { "تعذر حفظ الملف" }
    }

    /** The web app hands a blob over as base64, since a blob: URL means nothing to the shell. */
    fun saveBase64(context: Context, name: String, mime: String, data: String): String = runCatching {
        val bytes = Base64.decode(data, Base64.DEFAULT)
        save(context, name, mime, bytes)
    }.getOrElse { "تعذر حفظ الملف" }

    /** A plain link to a file on the internet goes through the system downloader. */
    fun enqueue(context: Context, url: String, name: String): String = runCatching {
        val request = DownloadManager.Request(Uri.parse(url)).apply {
            setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            setDestinationInExternalPublicDir(
                Environment.DIRECTORY_DOWNLOADS,
                FOLDER + "/" + safeName(name, "")
            )
            setTitle(safeName(name, ""))
        }
        (context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
        "بننزّل الملف"
    }.getOrElse { "تعذر التنزيل" }
}
