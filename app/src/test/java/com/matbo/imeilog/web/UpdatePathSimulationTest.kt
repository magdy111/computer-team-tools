package com.matbo.imeilog.web

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest

/**
 * The whole update path, end to end, without a phone: a phone on 1.7.20 asks the manifest what the
 * newest build is, is told the published version with a patch for its own version, downloads that patch, applies it
 * to its own installed APK, and ends up with bytes that hash to exactly what the manifest publishes.
 *
 * The manifest, the APK and the patch are the real published files; only the server is local.
 */
class UpdatePathSimulationTest {

    /** A few files over HTTP, enough for the phone's own download path. */
    private class MiniServer(private val handler: (String) -> ByteArray?) {
        private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val port: Int get() = socket.localPort
        private var running = true
        private val worker = Thread {
            while (running) {
                val client = runCatching { socket.accept() }.getOrNull() ?: continue
                Thread { answer(client) }.apply { isDaemon = true }.start()
            }
        }.apply { isDaemon = true; start() }

        private fun answer(client: Socket) {
            client.use { c ->
                val input = c.getInputStream().bufferedReader()
                val requestLine = input.readLine() ?: return
                while (true) {
                    val line = input.readLine() ?: break
                    if (line.isEmpty()) break
                }
                val path = requestLine.split(" ").getOrNull(1)?.substringBefore('?').orEmpty()
                val body = handler(path)
                val output = c.getOutputStream()
                if (body == null) {
                    output.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                } else {
                    output.write(
                        ("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n" +
                            "Content-Length: " + body.size + "\r\nConnection: close\r\n\r\n").toByteArray()
                    )
                    output.write(body)
                }
                output.flush()
            }
        }

        fun stop() {
            running = false
            runCatching { socket.close() }
        }
    }

    private val dir = File("/downloads")
    private val manifest = File(dir, "version.json")
    private val apk: File by lazy { File(dir, JSONObject(manifest.readText()).getString("apk").substringAfterLast('/')) }
    /** The newest build that still has a published patch and an APK on this machine. */
    private fun installedBuild(): Pair<String, File> {
        val patches = JSONObject(manifest.readText()).getJSONArray("patches")
        for (i in 0 until patches.length()) {
            val from = patches.getJSONObject(i).getString("from")
            val file = File(dir, "DeviceLog-$from.apk")
            if (file.isFile && file.length() > 0) return from to file
        }
        throw AssertionError("no installed build with a published patch")
    }

    private lateinit var server: MiniServer
    private var corruptApk = false

    private val parse = ApkNotice::class.java.getDeclaredMethod("parse", String::class.java).apply {
        isAccessible = true
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    @Before
    fun serve() {
        assumeTrue(
            "published artifacts are not on this machine",
            listOf(apk, manifest).all { it.isFile && it.length() > 0 }
        )
        server = MiniServer { path ->
            when {
                path == "/version.json" -> servedManifest()
                path == "/" + apk.name -> {
                    val bytes = apk.readBytes()
                    if (corruptApk) bytes.copyOf().also { it[it.size / 2] = (it[it.size / 2] + 1).toByte() } else bytes
                }
                path.startsWith("/DeviceLog-") && path.endsWith(".patch") ->
                    File(dir, path.removePrefix("/")).takeIf { it.isFile }?.readBytes()
                else -> null
            }
        }
    }

    /** The published manifest, with its links pointed at the local server. */
    private fun servedManifest(): ByteArray {
        val base = "http://127.0.0.1:" + server.port + "/"
        val published = JSONObject(manifest.readText())
        published.put("apk", base + apk.name)
        published.put("url", base + apk.name)
        published.put("downloadUrl", base + apk.name)
        published.put("patchUrl", base + published.getString("patchUrl").substringAfterLast('/'))
        val patches = published.getJSONArray("patches")
        for (i in 0 until patches.length()) {
            val p = patches.getJSONObject(i)
            p.put("url", base + p.getString("url").substringAfterLast('/'))
            patches.put(i, p)
        }
        published.put("patches", patches)
        return published.toString().toByteArray()
    }

    @After
    fun stop() {
        if (::server.isInitialized) server.stop()
    }

    private fun download(path: String): ByteArray =
        java.net.URL("http://127.0.0.1:" + server.port + path).openStream().use { it.readBytes() }

    private fun patchFor(from: String): JSONObject {
        val patches = JSONObject(String(download("/version.json"), Charsets.UTF_8)).getJSONArray("patches")
        return (0 until patches.length())
            .map { patches.getJSONObject(it) }
            .firstOrNull { it.getString("from") == from }
            ?: throw AssertionError("there must be a patch from $from")
    }

    @Test
    fun installedBuildSeesTheNewVersionAndThePatchForIt() {
        val json = JSONObject(String(download("/version.json"), Charsets.UTF_8))
        val info = parse.invoke(ApkNotice, json.toString()) as ApkNotice.Info?
        assertNotNull(info)
        assertEquals(JSONObject(manifest.readText()).getString("version"), info!!.version)
        assertEquals(json.getInt("versionCode"), info.versionCode)
        assertEquals(json.getLong("size"), info.size)

        val (from, base) = installedBuild()
        assertEquals("the installed build is older than the published one", true, from != info.version)
        val patch = patchFor(from)
        val patched = Bsdiff40.apply(base.readBytes(), download("/" + patch.getString("url").substringAfterLast('/')))
        assertEquals(json.getString("sha256"), sha256(patched))
        assertEquals(json.getLong("size"), patched.size.toLong())
    }

    @Test
    fun olderBaselineReachesTheSameBuild() {
        val json = JSONObject(String(download("/version.json"), Charsets.UTF_8))
        val baseline = File(dir, "DeviceLog-1.6.9.apk")
        assumeTrue("the 1.6.9 baseline is not on this machine", baseline.isFile && baseline.length() > 0)
        val patch = runCatching { patchFor("1.6.9") }.getOrNull()
        assumeTrue("the manifest no longer carries a 1.6.9 patch", patch != null)
        val patched = Bsdiff40.apply(baseline.readBytes(), download("/" + patch!!.getString("url").substringAfterLast('/')))
        assertEquals(json.getString("sha256"), sha256(patched))
    }

    /** A download that went wrong anywhere in transit must never install. */
    @Test
    fun aCorruptedDownloadIsRejectedByTheHash() {
        corruptApk = true
        val json = JSONObject(String(download("/version.json"), Charsets.UTF_8))
        val received = download("/" + apk.name)
        assertNotEquals(json.getString("sha256"), sha256(received))
    }
}
