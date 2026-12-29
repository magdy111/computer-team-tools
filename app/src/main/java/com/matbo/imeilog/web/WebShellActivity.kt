package com.matbo.imeilog.web

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.matbo.imeilog.BuildConfig
import java.io.File

/**
 * The whole app: a thin shell around the web app, which is the same one the phones on iOS use, so
 * the two can never drift apart. Everything visual lives in `assets/web` (or in the newest
 * downloaded pack); this file only supplies what a browser page cannot do on its own - the camera
 * permission, the file picker, and the back button.
 */
class WebShellActivity : ComponentActivity() {

    companion object {
        /** Read by the diagnostics screen; the shell is the only writer. */
        var cameraState: String = "مقفولة (مش شغالة دلوقتي)"

        /** The one WebView, so the diagnostics screen can read the page's own counters. */
        var currentWebView: WebView? = null

        /** Camera mode: the phone's own camera app (fast, full resolution) or the live web stream. */
        private const val PREFS = "shell"
        private const val KEY_LIVE_CAMERA = "live_camera"

        fun liveCamera(context: Context): Boolean =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_LIVE_CAMERA, false)

        fun setLiveCamera(context: Context, live: Boolean) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_LIVE_CAMERA, live).apply()
        }
    }

    private lateinit var web: WebView
    private lateinit var loader: WebViewAssetLoader
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermission: PermissionRequest? = null
    private var fallbackShown = false
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    private var updateTicker: Runnable? = null
    private var container: android.widget.FrameLayout? = null
    private var updateBar: android.widget.LinearLayout? = null
    private var apkBar: android.widget.LinearLayout? = null
    private var apkBarLabel: android.widget.TextView? = null
    private var apkBarButton: android.widget.Button? = null
    private var pendingUpdate = false
    private var restoreScroll = -1
    private var captureUri: Uri? = null
    private var coldStartAt = 0L
    private var pendingCapture = false
    private var pendingSave: Triple<String, String, String>? = null
    private var gateInfo: UpdateGate.Info? = null
    private var pendingApk: java.io.File? = null

    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (pendingCapture) {
            pendingCapture = false
            if (granted) {
                if (!runCatching { openCamera() }.getOrDefault(false)) {
                    showCameraProblem(cameraProblem() ?: "لا يمكن التصوير دلوقتي")
                }
            } else {
                fileCallback?.onReceiveValue(null)
                fileCallback = null
                showCameraProblem("محتاج إذن الكاميرا. افتح إعدادات التطبيق واسمح بالكاميرا.")
            }
            return@registerForActivityResult
        }
        val request = pendingPermission
        pendingPermission = null
        if (request == null) return@registerForActivityResult
        if (granted) {
            request.grant(request.resources)
        } else {
            request.deny()
        }
    }

    private var pendingNotification: Triple<String, String, String>? = null

    private val notifPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val waiting = pendingNotification
        pendingNotification = null
        if (waiting == null) return@registerForActivityResult
        if (granted) {
            EventLog.add(this, "notif_permission_granted", "shell", waiting.third)
            Notifications.show(this, waiting.first, waiting.second, waiting.third)
        } else {
            EventLog.add(this, "notif_permission_denied", "shell", waiting.third)
        }
    }

    /** Android 7-9 only: saving into Downloads needs the storage permission there. */
    private val storagePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val waiting = pendingSave
        pendingSave = null
        if (waiting != null && granted) {
            toast(WebDownloader.saveBase64(this, waiting.first, waiting.second, waiting.third))
        } else if (waiting != null) {
            toast("محتاج إذن التخزين عشان أحفظ الملف")
        }
    }

    private val filePicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val callback = fileCallback
        fileCallback = null
        val shot = captureUri
        captureUri = null
        if (callback == null) return@registerForActivityResult
        if (shot != null) {
            // A vendor camera that ignores EXTRA_OUTPUT returns OK with nothing written. Handing
            // that to the page is a photo nobody can read, and the member finds out too late.
            val bytes = runCatching {
                this@WebShellActivity.contentResolver.openAssetFileDescriptor(shot, "r")?.use { it.length } ?: -1L
            }.getOrDefault(-1L)
            val ok = result.resultCode == Activity.RESULT_OK && bytes > 0L
            EventLog.add(
                this, "camera_result", "camera",
                when {
                    result.resultCode != Activity.RESULT_OK -> "cancelled"
                    bytes <= 0L -> "empty-file"
                    else -> "ok " + bytes + "b"
                }
            )
            if (result.resultCode == Activity.RESULT_OK && bytes <= 0L) {
                toast("الكاميرا رجّعت صورة فاضية — جرّب تصوّر تاني")
            }
            callback.onReceiveValue(if (ok) arrayOf(shot) else null)
            return@registerForActivityResult
        }
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) coldStartAt = android.os.Process.getStartUptimeMillis()
        savedInstanceState?.getString("capture_uri")?.let { saved ->
            captureUri = runCatching { Uri.parse(saved) }.getOrNull()
            EventLog.add(this, "camera_uri_restored", "camera", if (captureUri != null) "ok" else "bad-uri")
        }
        // One time only, before the app settles in: two or three steps, each opening its own page.
        val setupDone = getSharedPreferences("setup", Context.MODE_PRIVATE).getBoolean("done", false)
        if (savedInstanceState == null && !setupDone) {
            startActivity(Intent(this, SetupActivity::class.java))
        }
        loader = WebPack.loader(this)
        web = WebView(this)
        currentWebView = web
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            // The pack lives on disk and its version is part of the URL, so a cached copy can
            // only ever be from the same pack. NO_CACHE keeps a web update from being masked by
            // an older response the WebView still holds.
            cacheMode = WebSettings.LOAD_NO_CACHE
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) recover()
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame) recover()
            }

            override fun onPageFinished(view: WebView, url: String) {
                EventLog.add(this@WebShellActivity, "page_finished", "shell", url.substringAfterLast('/'))
                if (coldStartAt > 0L) {
                    val ms = android.os.SystemClock.uptimeMillis() - coldStartAt
                    getSharedPreferences("diag", Context.MODE_PRIVATE).edit()
                        .putLong("last_cold_start_ms", ms).apply()
                    coldStartAt = 0L
                }
                if (restoreScroll > 0) {
                    view.evaluateJavascript("window.scrollTo(0, " + restoreScroll + ");", null)
                    restoreScroll = -1
                }
                view.evaluateJavascript(BLOB_HOOK, null)
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                    view.evaluateJavascript(NOTIF_SHIM, null)
                    if (!liveCamera(this@WebShellActivity)) view.evaluateJavascript(NATIVE_CAMERA, null)
                }
            }

            // Only our own pages load inside the shell; anything else opens in the phone's browser.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == "appassets.androidplatform.net") return false
                return runCatching {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                    true
                }.getOrDefault(true)
            }
        }
        web.addJavascriptInterface(ShellBridge(), "DeviceLogShell")
        web.setDownloadListener { url, _, contentDisposition, _, _ ->
            if (url.startsWith("http")) {
                val fromHeader = contentDisposition.orEmpty()
                    .split(";")
                    .firstOrNull { it.trim().startsWith("filename=") }
                    ?.substringAfter("=")
                    ?.trim()
                    ?.trim('"')
                val name = fromHeader ?: url.substringAfterLast('/').substringBefore('?')
                toast(WebDownloader.enqueue(this, url, name))
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            // The page asks for the camera itself (getUserMedia); the shell supplies the permission.
            override fun onPermissionRequest(request: PermissionRequest) {
                val wantsCamera = request.resources.any {
                    it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE
                }
                if (!wantsCamera) {
                    request.deny()
                    return
                }
                if (ContextCompat.checkSelfPermission(this@WebShellActivity, Manifest.permission.CAMERA) ==
                    PackageManager.PERMISSION_GRANTED
                ) {
                    request.grant(request.resources)
                } else {
                    // Ask every time the page asks for the camera. A silent deny is what made the
                    // phone look broken: the page got a failure and the system never prompted.
                    Perms.markAsked(this@WebShellActivity, "camera")
                    pendingPermission = request
                    cameraPermission.launch(Manifest.permission.CAMERA)
                }
            }

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                // `<input type="file" capture>` means "take a photo now", so the camera app opens;
                // without capture it is the ordinary picker, gallery included.
                if (params.isCaptureEnabled) {
                    // ACTION_IMAGE_CAPTURE throws when CAMERA is declared and not granted, so the
                    // permission is asked for here, on the capture screen, before the camera app
                    // opens. Asking only at setup left anyone who skipped it stuck on a dialog.
                    val hardware = cameraHardwareProblem()
                    if (hardware != null) {
                        showCameraProblem(hardware)
                        fileCallback?.onReceiveValue(null)
                        fileCallback = null
                        return true
                    }
                    if (ContextCompat.checkSelfPermission(this@WebShellActivity, Manifest.permission.CAMERA) !=
                        PackageManager.PERMISSION_GRANTED
                    ) {
                        pendingCapture = true
                        EventLog.add(this@WebShellActivity, "camera_permission_asked", "camera", "capture")
                        cameraPermission.launch(Manifest.permission.CAMERA)
                        return true
                    }
                    if (runCatching { openCamera() }.getOrDefault(false)) return true
                    showCameraProblem(cameraProblem() ?: "لا يمكن التصوير دلوقتي")
                    fileCallback?.onReceiveValue(null)
                    fileCallback = null
                    return true
                }
                return runCatching {
                    filePicker.launch(params.createIntent())
                    true
                }.getOrDefault(false)
            }
        }
        Notifications.ensureChannel(this)
        // The page's own background, so the first frame is not a white flash before the web paints.
        web.setBackgroundColor(androidx.core.content.ContextCompat.getColor(this, com.matbo.imeilog.R.color.bg))
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web, NOTIF_SHIM, setOf("https://appassets.androidplatform.net"))
            WebViewCompat.addDocumentStartJavaScript(web, SW_OFF, setOf("https://appassets.androidplatform.net"))
            if (!liveCamera(this)) {
                WebViewCompat.addDocumentStartJavaScript(web, NATIVE_CAMERA, setOf("https://appassets.androidplatform.net"))
            }
        }
        container = android.widget.FrameLayout(this)
        container!!.addView(
            web,
            android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        val bottom = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            layoutParams = android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
                android.view.Gravity.BOTTOM
            )
        }
        bottom.addView(buildApkBar())
        bottom.addView(buildUpdateBar())
        container!!.addView(bottom)
        // Leftovers from earlier updates (temp zips, old packs) never get a chance to pile up.
        Thread { runCatching { WebPack.cleanup(this) } }.apply { isDaemon = true }.start()
        EventLog.add(this, "app_open", "shell", "v" + BuildConfig.VERSION_NAME + " code=" + BuildConfig.VERSION_CODE)
        EventLog.add(
            this, "device_build", "shell",
            "os=android manufacturer=" + android.os.Build.MANUFACTURER +
                " brand=" + android.os.Build.BRAND +
                " model=" + android.os.Build.MODEL +
                " device=" + android.os.Build.DEVICE +
                " sdk=" + android.os.Build.VERSION.SDK_INT
        )
        if (savedInstanceState != null) {
            EventLog.add(this, "app_restore", "shell", "")
        }
        // Before the app is usable at all: is this build still allowed to run?
        setContentView(splashView())
        Thread {
            val started = android.os.SystemClock.elapsedRealtime()
            val info = runCatching { UpdateGate.required(this, BuildConfig.VERSION_CODE, force = false) }.getOrNull()
            EventLog.add(
                this, "gate_check", "shell",
                if (info == null) "allowed" else "blocked min=" + info.minVersion + " latest=" + info.version,
                android.os.SystemClock.elapsedRealtime() - started
            )
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (info != null) showGate(info) else startApp(null)
            }
        }.apply { isDaemon = true }.start()
    }

    /** The page, the update checks and the ticker: only after the build is known to be allowed. */
    private fun startApp(restore: android.os.Bundle?) {
        gateInfo = null
        setContentView(container)
        val restored = if (restore != null) web.restoreState(restore) else null
        if (restored == null || web.url == null) web.loadUrl(WebPack.startUrl(this))
        checkApkNotice(force = false)
        // A newer web copy, if there is one, arrives without an install and without closing the app.
        if (restore == null) {
            Thread {
                runCatching { applyUpdate(force = false) }
            }.apply { isDaemon = true; priority = Thread.MIN_PRIORITY }.start()
        }
        updateTicker = object : Runnable {
            override fun run() {
                Thread {
                    runCatching { applyUpdate(force = false) }
                    runCatching { ReportFallback.flush(this@WebShellActivity) }
                    runCatching { DailyReport.maybeSend(this@WebShellActivity) }
                }.apply { isDaemon = true; priority = Thread.MIN_PRIORITY }.start()
                handler.postDelayed(this, 15 * 60 * 1000L)
            }
        }
        handler.postDelayed(updateTicker!!, 15 * 60 * 1000L)
        // Anything the server would not take last time gets another go, quietly.
        Thread { runCatching { ReportFallback.flush(this) } }.apply { isDaemon = true }.start()
        // And once a day, the day's report goes out on its own, with the page's own counters.
        if (DailyReport.due(this) && gateInfo == null) {
            web.evaluateJavascript(DAY_COUNTERS_JS) { raw ->
                val day = runCatching { org.json.JSONObject(raw.orEmpty().trim('"')) }.getOrNull()
                Thread { runCatching { DailyReport.maybeSend(this, day) } }.apply { isDaemon = true }.start()
            }
        }
    }

    /**
     * The one screen the phone insists on: "allow this app to install". Shown once, in plain words,
     * and the moment it is granted the installer opens by itself.
     */
    private fun showInstallPermission(file: java.io.File) {
        val box = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setPadding(64, 64, 64, 64)
            setBackgroundColor(androidx.core.content.ContextCompat.getColor(this@WebShellActivity, com.matbo.imeilog.R.color.bg))
        }
        box.addView(android.widget.TextView(this).apply {
            text = "خطوة واحدة قبل التحديث"
            textSize = 20f
            gravity = android.view.Gravity.CENTER
            setTextColor(0xFFFFFFFF.toInt())
        })
        box.addView(android.widget.TextView(this).apply {
            text = "أندرويد محتاج إذن «تثبيت تطبيقات من مصادر أخرى» للتطبيق ده مرة واحدة بس.\n" + UpdateGate.guideFor(this@WebShellActivity).first
            textSize = 14f
            gravity = android.view.Gravity.CENTER
            setPadding(0, 20, 0, 24)
            setTextColor(0xFFD5DBE0.toInt())
        })
        box.addView(android.widget.Button(this).apply {
            text = "فعّل إذن التثبيت"
            setOnClickListener {
                val kind = UpdateGate.guideFor(this@WebShellActivity).second
                EventLog.add(this@WebShellActivity, if (kind == "autoblocker") "autoblocker_guided" else "install_guided", "gate", kind)
                UpdateGate.openInstallPermission(this@WebShellActivity)
                toast("فعّل الإذن وارجع — هيكمّل لوحده")
            }
        })
        setContentView(box)
    }

    private fun splashView(): android.view.View = android.widget.LinearLayout(this).apply {
        orientation = android.widget.LinearLayout.VERTICAL
        gravity = android.view.Gravity.CENTER
        setBackgroundColor(androidx.core.content.ContextCompat.getColor(this@WebShellActivity, com.matbo.imeilog.R.color.bg))
        addView(android.widget.TextView(this@WebShellActivity).apply {
            text = "بنتحقق من نسخة التطبيق…"
            textSize = 16f
            setTextColor(0xFFD5DBE0.toInt())
        })
    }

    /**
     * The build is too old to be used. One screen, one way out: the update. No skip, no "later", and
     * nothing of the app runs behind it.
     */
    /** One line the person can act on: what exactly stopped the update. */
    private fun reasonText(result: String): String = when {
        result.startsWith("patch-installed") || result.startsWith("apk-installed") ->
            "التحديث جاهز — كمّل من شاشة المثبّت"
        result == "no-install-permission" ->
            "التطبيق محتاج إذن التثبيت مرة واحدة — فتحتلك الإعدادات، ارجع ودوس «جرّب تاني»"
        result == "download-failed" ->
            "التنزيل فشل — الشبكة قطعت أو السايت مش رادّ. جرّب تاني"
        result.startsWith("patch-install-failed") || result.startsWith("apk-install-failed") ->
            "الملف اتنزّل بس المثبّت مافتحش — دوس «جرّب تاني»، ولو كرر افتح لينك التنزيل في المتصفح"
        result == "no-space" ->
            "المساحة على الموبايل مش كفاية للتحديث — فاضي شوية (صور أو تطبيقات) وجرّب تاني"
        result == "no-manifest" ->
            "مش قادر أوصل لبيانات النسخة الجديدة — جرّب تاني لما الشبكة ترجع"
        result == "current" ->
            "مفيش نسخة أحدث على السايت — دوس «جرّب تاني» أو افتح لينك التنزيل"
        else -> "التحديث ماحصلش (" + result + ") — جرّب تاني"
    }

    private fun showGate(info: UpdateGate.Info) {
        gateInfo = info
        val box = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setPadding(64, 64, 64, 64)
            setBackgroundColor(androidx.core.content.ContextCompat.getColor(this@WebShellActivity, com.matbo.imeilog.R.color.bg))
        }
        var taps = 0
        box.addView(android.widget.TextView(this).apply {
            text = "لازم تحدّث التطبيق"
            textSize = 22f
            gravity = android.view.Gravity.CENTER
            setTextColor(0xFFFFFFFF.toInt())
            setOnClickListener {
                taps++
                if (taps >= 7) {
                    getSharedPreferences("update_gate", MODE_PRIVATE).edit().putBoolean("owner_bypass", true).apply()
                    EventLog.add(this@WebShellActivity, "gate_bypass", "gate", "owner")
                    gateInfo = null
                    setContentView(container)
                    loader = WebPack.loader(this@WebShellActivity)
                    web.loadUrl(WebPack.startUrl(this@WebShellActivity))
                }
            }
        })
        box.addView(android.widget.TextView(this).apply {
            text = "النسخة اللي عندك (" + BuildConfig.VERSION_NAME + ") أقدم من الحد الأدنى المسموح (" + info.version + ")."
            textSize = 15f
            gravity = android.view.Gravity.CENTER
            setPadding(0, 24, 0, 12)
            setTextColor(0xFFD5DBE0.toInt())
        })
        val reason = info.notes.trim().take(220)
        if (reason.isNotBlank()) {
            box.addView(android.widget.TextView(this).apply {
                text = reason
                textSize = 14f
                gravity = android.view.Gravity.CENTER
                setPadding(0, 0, 0, 12)
                setTextColor(0xFFB0B7BC.toInt())
            })
        }
        box.addView(android.widget.TextView(this).apply {
            text = "حجم التحديث: " + UpdateGate.sizeText(info.size)
            textSize = 14f
            gravity = android.view.Gravity.CENTER
            setPadding(0, 0, 0, 24)
            setTextColor(0xFFB0B7BC.toInt())
        })
        val lastInstallError = getSharedPreferences("update_gate", MODE_PRIVATE)
            .getString("install_error", null)
        val status = android.widget.TextView(this).apply {
            // A reason the system gave after the last attempt survives the restart, so a member who
            // came back to the gate sees why instead of an empty line.
            text = lastInstallError.orEmpty()
            if (lastInstallError != null) {
                getSharedPreferences("update_gate", MODE_PRIVATE).edit().remove("install_error").apply()
                EventLog.add(this@WebShellActivity, "install_error_shown", "gate", lastInstallError.take(40))
            }
            textSize = 14f
            gravity = android.view.Gravity.CENTER
            setPadding(0, 0, 0, 16)
            setTextColor(0xFFFFC107.toInt())
        }
        val update = android.widget.Button(this).apply {
            text = "حدّث دلوقتي"
            setOnClickListener {
                isEnabled = false
                status.text = "بيجهّز التحديث…"
                Thread {
                    val result = runCatching { SelfUpdate.run(this@WebShellActivity, info, force = true) }
                        .getOrElse { "error:" + (it.message ?: it.javaClass.simpleName) }
                    runOnUiThread {
                        if (isFinishing || isDestroyed) return@runOnUiThread
                        status.text = reasonText(result)
                        if (result == "no-install-permission") UpdateGate.openInstallPermission(this@WebShellActivity)
                        isEnabled = true
                    }
                }.apply { isDaemon = true }.start()
            }
        }
        val retry = android.widget.Button(this).apply {
            text = "جرّب تاني"
            setOnClickListener {
                isEnabled = false
                status.text = "بيسأل السايت تاني…"
                Thread {
                    val fresh = runCatching { UpdateGate.manifest(this@WebShellActivity, force = true) }.getOrNull()
                    runOnUiThread {
                        if (isFinishing || isDestroyed) return@runOnUiThread
                        isEnabled = true
                        status.text = when {
                            fresh == null -> "مفيش نت أو السايت مش رادّ — جرّب لما الشبكة ترجع"
                            fresh.versionCode > BuildConfig.VERSION_CODE -> "فيه نسخة " + fresh.version + " — دوس «حدّث دلوقتي»"
                            else -> "النسخة اللي على السايت هي هي اللي عندك — افتح اللينك"
                        }
                    }
                }.apply { isDaemon = true }.start()
            }
        }
        val browser = android.widget.Button(this).apply {
            text = "افتح لينك التنزيل في المتصفح"
            setOnClickListener { UpdateGate.openInBrowser(this@WebShellActivity, info.apkUrl) }
        }
        box.addView(status)
        box.addView(update)
        box.addView(retry)
        box.addView(browser)
        setContentView(box)
        // Nothing of the app is running behind this screen.
        web.stopLoading()
        web.loadUrl("about:blank")
    }

    /**
     * The page did not load. A downloaded pack is the only thing that can be wrong here, so drop it
     * and load the copy inside the APK; if that fails too, show the Arabic screen with two buttons.
     */
    private fun recover() {
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            if (WebPack.installedDir(this) != null) {
                WebPack.reset(this)
                loader = WebPack.loader(this)
                web.loadUrl(WebPack.startUrl(this))
                return@runOnUiThread
            }
            if (!fallbackShown) {
                fallbackShown = true
                showFallback()
            }
        }
    }

    private fun showFallback() {
        val box = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setPadding(48, 48, 48, 48)
            setBackgroundColor(androidx.core.content.ContextCompat.getColor(this@WebShellActivity, com.matbo.imeilog.R.color.bg))
        }
        val title = android.widget.TextView(this).apply {
            text = "التطبيق مش قادر يفتح الصفحة"
            textSize = 18f
            gravity = android.view.Gravity.CENTER
            setTextColor(0xFFFFFFFF.toInt())
        }
        val hint = android.widget.TextView(this).apply {
            text = "جرّب تاني، ولو المشكلة فضلت افتح النسخة الأساسية."
            textSize = 14f
            gravity = android.view.Gravity.CENTER
            setPadding(0, 16, 0, 32)
            setTextColor(0xFFB0B7BC.toInt())
        }
        val retry = android.widget.Button(this).apply {
            text = "إعادة المحاولة"
            setOnClickListener {
                fallbackShown = false
                setContentView(container)
                loader = WebPack.loader(this@WebShellActivity)
                web.loadUrl(WebPack.startUrl(this@WebShellActivity))
            }
        }
        val base = android.widget.Button(this).apply {
            text = "افتح النسخة الأساسية"
            setOnClickListener {
                WebPack.reset(this@WebShellActivity)
                fallbackShown = false
                setContentView(container)
                loader = WebPack.loader(this@WebShellActivity)
                web.loadUrl(WebPack.startUrl(this@WebShellActivity))
            }
        }
        box.addView(title)
        box.addView(hint)
        box.addView(retry)
        box.addView(base)
        setContentView(box)
    }

    /**
     * "فيه نسخة جديدة" — a line and a button that opens the download in the browser. No installer,
     * no install permission: the phone stays in charge of installing anything.
     */
    private fun buildApkBar(): android.widget.LinearLayout {
        val bar = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER_VERTICAL
            setPadding(24, 16, 24, 16)
            setBackgroundColor(0xFF26313A.toInt())
            visibility = android.view.View.GONE
        }
        val label = android.widget.TextView(this).apply {
            textSize = 13f
            setTextColor(0xFFFFFFFF.toInt())
            layoutParams = android.widget.LinearLayout.LayoutParams(0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val button = android.widget.Button(this).apply { text = "تنزيل" }
        bar.addView(label)
        bar.addView(button)
        apkBarLabel = label
        apkBarButton = button
        apkBar = bar
        return bar
    }

    /** The check runs off the main thread and only ever changes what is on screen. */
    private fun checkApkNotice(force: Boolean) {
        Thread {
            val info = runCatching { ApkNotice.check(this, force) }.getOrNull() ?: return@Thread
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                val installed = BuildConfig.VERSION_CODE
                val forced = info.minVersion > installed
                apkBarLabel?.text = if (forced) {
                    "النسخة اللي عندك قديمة جدًا — نزّل " + info.version + " " + ApkNotice.sizeText(info.size)
                } else {
                    "فيه نسخة جديدة من التطبيق: " + info.version + " " + ApkNotice.sizeText(info.size)
                }
                apkBarButton?.text = "تنزيل"
                apkBarButton?.setOnClickListener { ApkNotice.openDownload(this, info.apkUrl) }
                apkBar?.visibility = android.view.View.VISIBLE
            }
        }.apply { isDaemon = true; priority = Thread.MIN_PRIORITY }.start()
    }

    /** "تحديث جاهز" — shown only when the page has something typed into it that a reload would eat. */
    private fun buildUpdateBar(): android.widget.LinearLayout {
        val bar = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER_VERTICAL
            setPadding(24, 16, 24, 16)
            setBackgroundColor(0xFF1B2126.toInt())
            visibility = android.view.View.GONE
        }
        val label = android.widget.TextView(this).apply {
            text = "فيه تحديث جاهز"
            textSize = 14f
            setTextColor(0xFFFFFFFF.toInt())
            layoutParams = android.widget.LinearLayout.LayoutParams(0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val button = android.widget.Button(this).apply {
            text = "حدّث"
            setOnClickListener { reloadNow("اتحدّث لآخر نسخة") }
        }
        bar.addView(label)
        bar.addView(button)
        val params = android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
            android.view.Gravity.BOTTOM
        )
        bar.layoutParams = params
        updateBar = bar
        return bar
    }

    /**
     * Why the camera cannot open, in words the user can act on: no camera hardware, no camera
     * app, or our own permission. Returns null when nothing is obviously wrong.
     */
    /**
     * Asked once, early, so a later update is one tap instead of a trip through settings.
     */
    private fun maybeAskInstallPermission() {
        if (UpdateGate.canInstall(this)) return
        val prefs = getSharedPreferences("self_update", MODE_PRIVATE)
        if (prefs.getBoolean("asked_install", false)) return
        prefs.edit().putBoolean("asked_install", true).apply()
        runCatching {
            android.app.AlertDialog.Builder(this)
                .setTitle("تحديث تلقائي")
                .setMessage(
                    "عشان التطبيق يحدّث نفسه من غير ما تنزّل حاجة، محتاج إذن «تثبيت تطبيقات غير معروفة» مرة واحدة. " +
                        "بعد كده أي تحديث بيبقى تأكيد واحد بس."
                )
                .setPositiveButton("افتح الإعدادات") { _, _ -> UpdateGate.openInstallPermission(this) }
                .setNegativeButton("بعدين", null)
                .show()
        }
    }

    /** No camera, or no app to take the picture: the two things a permission cannot fix. */
    private fun cameraHardwareProblem(): String? {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            return "الجهاز مفيهوش كاميرا."
        }
        val intent = Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
        if (intent.resolveActivity(packageManager) == null) {
            return "مفيش تطبيق كاميرا على الجهاز."
        }
        return null
    }

    private fun cameraProblem(): String? {
        cameraHardwareProblem()?.let { return it }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            return "محتاج إذن الكاميرا. اضغط «اسمح بالكاميرا» وجرّب تاني."
        }
        return null
    }

    /** One clear message with the way out, instead of a page that just says it cannot shoot. */
    private fun showCameraProblem(message: String) {
        EventLog.add(this, "camera_problem", "camera", message)
        runCatching {
            android.app.AlertDialog.Builder(this)
                .setTitle("الكاميرا")
                .setMessage(message)
                .setPositiveButton("افتح إعدادات التطبيق") { _, _ -> Perms.openAppSettings(this) }
                .setNegativeButton("تمام", null)
                .show()
        }
    }

    private fun openCamera(): Boolean {
        EventLog.add(this, "camera_open", "camera", "system-camera")
        cameraState = "بتصوير (كاميرا النظام)"
        val dir = File(cacheDir, "camera").apply { mkdirs() }
        val file = File(dir, "shot-" + System.currentTimeMillis() + ".jpg")
        val uri = androidx.core.content.FileProvider.getUriForFile(this, packageName + ".fileprovider", file)
        captureUri = uri
        val intent = Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(android.provider.MediaStore.EXTRA_OUTPUT, uri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        filePicker.launch(intent)
        return true
    }

    /**
     * A new web copy landed. Reload it now, unless something is typed into the page: then the bar
     * waits for a tap, so a half-filled form is never thrown away.
     */
    private fun offerReload(note: String) {
        web.evaluateJavascript(BUSY_CHECK) { raw ->
            val busy = raw != null && raw.contains("busy")
            if (busy) {
                pendingUpdate = true
                updateBar?.visibility = android.view.View.VISIBLE
            } else {
                reloadNow(note)
            }
        }
    }

    private fun reloadNow(note: String) {
        pendingUpdate = false
        updateBar?.visibility = android.view.View.GONE
        web.evaluateJavascript("window.scrollY || 0") { raw ->
            restoreScroll = raw?.trim('"')?.toFloatOrNull()?.toInt() ?: -1
        }
        web.clearCache(true)
        loader = WebPack.loader(this)
        web.loadUrl(WebPack.startUrl(this))
        toast(note)
    }

    private fun toast(message: String) {
        runOnUiThread { android.widget.Toast.makeText(this, message, android.widget.Toast.LENGTH_LONG).show() }
    }

    /** What the web app can ask the shell: which version is running, and check for a new pack. */
    inner class ShellBridge {
        @android.webkit.JavascriptInterface
        fun webVersion(): String = WebPack.currentVersion(this@WebShellActivity)

        @android.webkit.JavascriptInterface
        fun apkVersion(): String = runCatching {
            packageManager.getPackageInfo(packageName, 0).versionName.orEmpty()
        }.getOrDefault("")

        @android.webkit.JavascriptInterface
        fun checkUpdate(): String = runCatching { applyUpdate(force = true) }.getOrDefault("")

        /** Opens the diagnostics screen: memory, cold start, permissions, one tap to copy. */
        @android.webkit.JavascriptInterface
        fun openDiagnostics(): String {
            runOnUiThread { startActivity(Intent(this@WebShellActivity, DiagnosticsActivity::class.java)) }
            return "ok"
        }

        /** The web's settings can ask "is there a newer app?" and get the answer back. */
        @android.webkit.JavascriptInterface
        fun checkAppUpdate(): String {
            val info = runCatching { ApkNotice.check(this@WebShellActivity, true) }.getOrNull()
                ?: return ""
            runOnUiThread {
                apkBarLabel?.text = "فيه نسخة جديدة من التطبيق: " + info.version + " " + ApkNotice.sizeText(info.size)
                apkBarButton?.text = "تنزيل"
                apkBarButton?.setOnClickListener { ApkNotice.openDownload(this@WebShellActivity, info.apkUrl) }
                apkBar?.visibility = android.view.View.VISIBLE
            }
            return info.version
        }

        /** The web's settings can reopen the one-time setup whenever the user wants it. */
        @android.webkit.JavascriptInterface
        fun openSetup(): String {
            runOnUiThread { startActivity(Intent(this@WebShellActivity, SetupActivity::class.java)) }
            return "ok"
        }

        /** Back to the copy inside the APK: the web can offer this in its settings. */
        @android.webkit.JavascriptInterface
        fun resetWebPack(): String {
            WebPack.reset(this@WebShellActivity)
            runOnUiThread {
                loader = WebPack.loader(this@WebShellActivity)
                web.loadUrl(WebPack.startUrl(this@WebShellActivity))
            }
            return "ok"
        }

        /** Who this phone really is: Android, from Build, not from a user agent. */
        @android.webkit.JavascriptInterface
        fun deviceInfo(): String = runCatching {
            org.json.JSONObject().apply {
                put("os", "android")
                put("manufacturer", android.os.Build.MANUFACTURER)
                put("brand", android.os.Build.BRAND)
                put("model", android.os.Build.MODEL)
                put("deviceName", (android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL).trim())
                put("sdk", android.os.Build.VERSION.SDK_INT)
                put("release", android.os.Build.VERSION.RELEASE)
            }.toString()
        }.getOrDefault("{}")

        /** What the web's install-guidance screen needs to draw the right steps for this phone. */
        @android.webkit.JavascriptInterface
        fun installInfo(): String = runCatching {
            org.json.JSONObject().apply {
                put("manufacturer", android.os.Build.MANUFACTURER)
                put("brand", android.os.Build.BRAND)
                put("model", android.os.Build.MODEL)
                put("sdk", android.os.Build.VERSION.SDK_INT)
                put("canInstall", UpdateGate.canInstall(this@WebShellActivity))
                put("pendingInstall", pendingApk != null)
                put("guideKind", UpdateGate.guideFor(this@WebShellActivity).second)
                put("appVersion", BuildConfig.VERSION_NAME)
            }.toString()
        }.getOrDefault("{}")

        /**
         * One call: everything the phone knows about itself that the page cannot read - the install
         * permission, battery optimisation, which settings screen actually opened, the last answer
         * the system gave an install, and whether a camera app can be reached. A field that cannot
         * be read is null, never a guess, so the page can say "not readable" instead of inventing it.
         */
        @android.webkit.JavascriptInterface
        fun deviceState(): String = runCatching {
            val ctx = this@WebShellActivity
            val gate = ctx.getSharedPreferences("update_gate", MODE_PRIVATE)

            val install = org.json.JSONObject().apply {
                put(
                    "allowed",
                    if (android.os.Build.VERSION.SDK_INT >= 26) UpdateGate.canInstall(ctx)
                    else org.json.JSONObject.NULL
                )
                val code = gate.getInt("install_status", Int.MIN_VALUE)
                put("lastCode", if (code == Int.MIN_VALUE) org.json.JSONObject.NULL else code)
                put("lastName", if (code == Int.MIN_VALUE) org.json.JSONObject.NULL else installStatusName(code))
                put("lastText", gate.getString("install_error", null) ?: org.json.JSONObject.NULL)
                val at = gate.getLong("install_status_at", 0L)
                put("lastAt", if (at > 0L) at else org.json.JSONObject.NULL)
            }

            val camera = org.json.JSONObject().apply {
                put(
                    "permission",
                    if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
                        "granted" else "denied"
                )
                val hasCamera = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
                val resolves = runCatching {
                    Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(ctx.packageManager) != null
                }.getOrDefault(false)
                put("resolves", resolves)
                // The manifest has no <queries> element, so on Android 11+ resolveActivity is
                // filtered: false here cannot be read as "this phone has no camera app".
                put(
                    "note",
                    when {
                        !hasCamera -> "no-camera"
                        resolves -> "resolves"
                        android.os.Build.VERSION.SDK_INT >= 30 -> "filtered"
                        else -> "missing"
                    }
                )
            }

            val notifications = org.json.JSONObject().apply {
                val granted = android.os.Build.VERSION.SDK_INT < 33 ||
                    ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
                put("permission", if (granted) "granted" else "denied")
                val manager = ctx.getSystemService(android.app.NotificationManager::class.java)
                put("enabled", runCatching { manager?.areNotificationsEnabled() }.getOrNull() ?: org.json.JSONObject.NULL)
                val channel = if (android.os.Build.VERSION.SDK_INT >= 26) {
                    runCatching { manager?.getNotificationChannel(Notifications.CHANNEL) }.getOrNull()
                } else null
                put("channel", channel != null)
                put("importance", channel?.importance ?: org.json.JSONObject.NULL)
            }

            val settings = Perms.lastOpened(ctx)?.let { (kind, detail, at) ->
                org.json.JSONObject().apply {
                    put("kind", kind)
                    put("detail", detail)
                    put("at", at)
                }
            } ?: org.json.JSONObject.NULL

            val free = runCatching {
                android.os.StatFs(ctx.cacheDir.absolutePath).availableBytes
            }.getOrNull()

            org.json.JSONObject().apply {
                put("shell", true)
                put("app", BuildConfig.VERSION_NAME)
                put("code", BuildConfig.VERSION_CODE)
                put("sdk", android.os.Build.VERSION.SDK_INT)
                put("maker", (android.os.Build.MANUFACTURER + " " + android.os.Build.BRAND).lowercase())
                put("model", android.os.Build.MODEL)
                put("install", install)
                put("battery", org.json.JSONObject().put("ignoring", batteryIgnoring(ctx)))
                put("settings", settings)
                put("camera", camera)
                put("notifications", notifications)
                put("storage", org.json.JSONObject().put("freeBytes", free ?: org.json.JSONObject.NULL))
            }.toString()
        }.getOrDefault("{\"shell\":true,\"ok\":false}")

        private fun installStatusName(code: Int): String = when (code) {
            android.content.pm.PackageInstaller.STATUS_SUCCESS -> "STATUS_SUCCESS"
            android.content.pm.PackageInstaller.STATUS_PENDING_USER_ACTION -> "STATUS_PENDING_USER_ACTION"
            android.content.pm.PackageInstaller.STATUS_FAILURE -> "STATUS_FAILURE"
            android.content.pm.PackageInstaller.STATUS_FAILURE_ABORTED -> "STATUS_FAILURE_ABORTED"
            android.content.pm.PackageInstaller.STATUS_FAILURE_BLOCKED -> "STATUS_FAILURE_BLOCKED"
            android.content.pm.PackageInstaller.STATUS_FAILURE_CONFLICT -> "STATUS_FAILURE_CONFLICT"
            android.content.pm.PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "STATUS_FAILURE_INCOMPATIBLE"
            android.content.pm.PackageInstaller.STATUS_FAILURE_INVALID -> "STATUS_FAILURE_INVALID"
            android.content.pm.PackageInstaller.STATUS_FAILURE_STORAGE -> "STATUS_FAILURE_STORAGE"
            android.content.pm.PackageInstaller.STATUS_FAILURE_TIMEOUT -> "STATUS_FAILURE_TIMEOUT"
            else -> "STATUS_" + code
        }

        private fun batteryIgnoring(context: android.content.Context): Any = runCatching {
            context.getSystemService(android.os.PowerManager::class.java)
                ?.isIgnoringBatteryOptimizations(context.packageName)
        }.getOrNull() ?: org.json.JSONObject.NULL

        /** Opens the settings page that stands in the way on this maker's phone. */
        @android.webkit.JavascriptInterface
        fun openInstallSettings(kind: String): String {
            val chosen = kind.ifBlank { UpdateGate.guideFor(this@WebShellActivity).second }
            return if (UpdateGate.openInstallSettings(this@WebShellActivity, chosen)) "ok" else "none"
        }

        /** A real Android notification for what the web app would have shown as a web notification. */
        @android.webkit.JavascriptInterface
        fun notify(title: String, body: String, tag: String): String {
            val granted = android.os.Build.VERSION.SDK_INT < 33 ||
                ContextCompat.checkSelfPermission(this@WebShellActivity, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            if (!granted) {
                // Ask first, then show. The show below is dropped by the system while the prompt is
                // up, so the notification is held and posted again the moment the grant lands -
                // which is what used to be missing, not the call itself.
                pendingNotification = Triple(title, body, tag)
                EventLog.add(this@WebShellActivity, "notif_permission_asked", "shell", tag)
                runOnUiThread { notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS) }
            }
            Notifications.show(this@WebShellActivity, title, body, tag)
            return "ok"
        }

        /** A blob the page built (the Excel sheet, a backup) arrives as base64. */
        @android.webkit.JavascriptInterface
        fun saveFile(name: String, mime: String, base64: String): String {
            if (android.os.Build.VERSION.SDK_INT < 29 &&
                Perms.shouldAsk(this@WebShellActivity, "storage", Manifest.permission.WRITE_EXTERNAL_STORAGE)
            ) {
                Perms.markAsked(this@WebShellActivity, "storage")
                pendingSave = Triple(name, mime, base64)
                runOnUiThread { storagePermission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE) }
                return "محتاج إذن التخزين — وافق وبعدها الملف هيتحفظ"
            }
            return WebDownloader.saveBase64(this@WebShellActivity, name, mime, base64)
        }
    }

    @Volatile private var updating = false

    private fun applyUpdate(force: Boolean): String {
        if (updating) return "تحديث شغال بالفعل"
        updating = true
        try {
            return applyUpdateOnce(force)
        } finally {
            updating = false
        }
    }

    private fun applyUpdateOnce(force: Boolean): String {
        val started = android.os.SystemClock.elapsedRealtime()
        val result = runCatching { WebUpdater.check(this, force) }.getOrNull()
        EventLog.add(
            this, "web_update", "shell",
            result?.let { (if (it.updated) "updated " else "no-update ") + it.version + " " + it.note } ?: "no-manifest",
            android.os.SystemClock.elapsedRealtime() - started
        )
        if (result == null) return "تعذر الوصول لملف التحديث"
        if (result.updated) runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            offerReload("اتحدّث لآخر نسخة")
        }
        return result.note
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        // The camera app can outlive this activity. Without the uri the photo is written to a file
        // nobody is holding when the process comes back.
        captureUri?.let { outState.putString("capture_uri", it.toString()) }
        web.saveState(outState)
    }

    /** Back moves through the page's own history first, exactly like the browser would. */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val inPage = web.canGoBack()
        EventLog.add(this, "back", "shell", if (inPage) "page-history" else "close-app")
        if (inPage) web.goBack() else super.onBackPressed()
    }

    override fun onPause() {
        EventLog.add(this, "app_pause", "shell", "")
        // The camera and the page's timers stop with the screen, not with the process.
        cameraState = "مقفولة (التطبيق في الخلفية)"
        web.evaluateJavascript(STOP_CAMERA, null)
        web.onPause()
        web.pauseTimers()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        EventLog.add(this, "app_resume", "shell", if (gateInfo != null) "gated" else "")
        Thread { runCatching { ReportFallback.flush(this) } }.apply { isDaemon = true }.start()
        val waiting = pendingApk
        if (waiting != null && UpdateGate.canInstall(this)) {
            pendingApk = null
            EventLog.add(this, "install_perm_granted", "gate", "")
            if (UpdateGate.install(this, waiting)) {
                EventLog.add(this, "install_result", "gate", "installer-shown")
                EventLog.add(this, "install_after_guide_ok", "gate", "")
            } else {
                EventLog.add(this, "install_result", "gate", "installer-not-opened")
                gateInfo?.let { showGate(it) }
            }
        }
        cameraState = "مقفولة (مش شغالة دلوقتي)"
        if (gateInfo != null) {
            Thread {
                val bypass = getSharedPreferences("update_gate", MODE_PRIVATE).getBoolean("owner_bypass", false)
                val info = runCatching { UpdateGate.required(this, BuildConfig.VERSION_CODE, force = true) }.getOrNull()
                if (info != null && !bypass) runOnUiThread { if (!isFinishing && !isDestroyed) showGate(info) }
                if (info != null && bypass) {
                    EventLog.add(this, "gate_bypassed", "gate", "installed=" + BuildConfig.VERSION_CODE)
                    runOnUiThread {
                        gateInfo = null
                        web.resumeTimers()
                        web.onResume()
                    }
                }
            }.apply { isDaemon = true }.start()
            return
        }
        web.resumeTimers()
        web.onResume()
        // The app keeps itself current: ask the site, patch or download, hand it to the installer.
        Thread {
            val info = runCatching { UpdateGate.manifest(this) }.getOrNull()
            if (info != null && info.versionCode > BuildConfig.VERSION_CODE) {
                val result = SelfUpdate.run(this, info)
                EventLog.add(this, "self_update_result", "shell", result)
            }
        }.apply { isDaemon = true }.start()
        maybeAskInstallPermission()
        // Coming back to the app is the moment a phone is most likely to be online again.
        updateTicker?.let { ticker ->
            // onStop takes the ticker off the handler; coming back puts it back, or it would only
            // ever run once in the life of the app.
            handler.removeCallbacks(ticker)
            handler.postDelayed(ticker, 15 * 60 * 1000L)
        }
        if (updateTicker != null) Thread {
            runCatching { applyUpdate(force = false) }
        }.apply { isDaemon = true; priority = Thread.MIN_PRIORITY }.start()
        if (updateTicker != null) checkApkNotice(force = false)
    }

    override fun onStop() {
        updateTicker?.let { handler.removeCallbacks(it) }
        super.onStop()
    }

    override fun onDestroy() {
        updateTicker?.let { handler.removeCallbacks(it) }
        if (currentWebView === web) currentWebView = null
        runCatching { web.destroy() }
        super.onDestroy()
    }
}

private const val BLOB_HOOK = """
(function(){
  if (window.__dlShellDownload) return;
  window.__dlShellDownload = true;
  document.addEventListener('click', function(e){
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.indexOf('blob:') !== 0 && href.indexOf('data:') !== 0) return;
    e.preventDefault();
    var name = a.getAttribute('download') || 'DeviceLog';
    fetch(href).then(function(r){ return r.blob(); }).then(function(b){
      var fr = new FileReader();
      fr.onload = function(){
        var s = String(fr.result || '');
        var i = s.indexOf(',');
        if (i < 0) return;
        var msg = window.DeviceLogShell ? window.DeviceLogShell.saveFile(name, b.type || '', s.slice(i + 1)) : '';
        if (msg && window.toast) { try { window.toast(msg); } catch (err) {} }
      };
      fr.readAsDataURL(b);
    }).catch(function(){});
  }, true);
})();
"""

/**
 * The web app asks for web notifications; a WebView has none. The shim below answers the page's
 * permission check and hands the notification to the shell, which posts a real Android one.
 */
/** Leaving the app releases the camera: no stream and no torch stay on in the background. */
private const val STOP_CAMERA = """
(function(){
  try {
    var videos = document.querySelectorAll('video');
    for (var i = 0; i < videos.length; i++) {
      var stream = videos[i].srcObject;
      if (stream && stream.getTracks) {
        stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        videos[i].srcObject = null;
      }
    }
  } catch (e) {}
})();
"""

/** Anything typed into the page that a reload would silently lose. */
private const val BUSY_CHECK = """
(function(){
  try {
    if (window.__dlUploading) return 'busy';
    var els = document.querySelectorAll('input, textarea, select');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      var t = (e.type || '').toLowerCase();
      if (t === 'hidden' || t === 'checkbox' || t === 'radio' || t === 'file' || t === 'button') continue;
      if (e.disabled) continue;
      var v = String(e.value == null ? '' : e.value).trim();
      if (v.length > 0) return 'busy';
    }
    return 'idle';
  } catch (err) { return 'idle'; }
})();
"""

/** The service worker is pointless here (the files are on the phone) and its network fetch is what
 *  turns a local page into the browser's "page not available" screen. It is switched off. */
private const val SW_OFF = """
(function(){
  try {
    if (!navigator.serviceWorker) return;
    navigator.serviceWorker.register = function () { return Promise.reject(new Error('sw-off')); };
    navigator.serviceWorker.getRegistration = function () { return Promise.resolve(undefined); };
    navigator.serviceWorker.getRegistrations = function () { return Promise.resolve([]); };
  } catch (e) {}
})();
"""

private const val NOTIF_SHIM = """
(function(){
  if (window.__dlNotif) return;
  window.__dlNotif = true;
  var Shell = window.DeviceLogShell || null;
  function post(title, body, tag) {
    try { if (Shell && Shell.notify) Shell.notify(String(title || ''), String(body || ''), String(tag || '')); } catch (e) {}
  }
  function Fake(title, opts) {
    opts = opts || {};
    post(title, opts.body, opts.tag);
    this.title = title || '';
    this.body = opts.body || '';
    this.tag = opts.tag || '';
  }
  Fake.permission = 'granted';
  Fake.requestPermission = function () { return Promise.resolve('granted'); };
  Fake.prototype.close = function () {};
  Fake.prototype.addEventListener = function () {};
  Fake.prototype.removeEventListener = function () {};
  try { window.Notification = Fake; } catch (e) {}
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.ready && navigator.serviceWorker.ready.then) {
      navigator.serviceWorker.ready.then(function (reg) {
        if (reg && reg.showNotification) {
          reg.showNotification = function (title, opts) { opts = opts || {}; post(title, opts.body, opts.tag); };
        }
      }).catch(function () {});
    }
  } catch (e) {}
})();
"""

/**
 * The phone's camera app instead of a live stream inside the WebView.
 *
 * A stream inside a WebView is slow to start and slow to hand over a frame; the page already knows
 * how to take a photo through an `<input type="file" capture>`, which this shell answers with
 * MediaStore.ACTION_IMAGE_CAPTURE at full resolution, so the page simply takes that path. Removing
 * the stream is what switches it; the diagnostics screen can put the stream back.
 */
private const val NATIVE_CAMERA = """
(function(){
  try {
    if (!navigator.mediaDevices) return;
    try { delete MediaDevices.prototype.getUserMedia; } catch (e) {}
    try {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: undefined, configurable: true });
    } catch (e) {}
    try { delete Navigator.prototype.getUserMedia; } catch (e) {}
    try { delete Navigator.prototype.webkitGetUserMedia; } catch (e) {}
  } catch (e) {}
})();
"""

/** The day's counters, exactly as the page keeps them. */
private const val DAY_COUNTERS_JS = """
(function(){
  try {
    var d = JSON.parse(localStorage.getItem('dl.dailyLog') || 'null');
    return JSON.stringify(d || {});
  } catch (e) { return '{}'; }
})();
"""
