package com.matbo.imeilog.web

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts

/**
 * The one-time setup screen: two or three steps that actually matter on this phone, each with a
 * button that opens the exact page for it. It shows once, and it is reachable again from the web
 * app's settings through the shell, so nothing is ever asked twice by a prompt.
 */
class SetupActivity : ComponentActivity() {

    private val cameraAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) { render() }
    private val notifAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) { render() }
    private val storageAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) { render() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        render()
    }

    private fun render() {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(56, 72, 56, 48)
            setBackgroundColor(0xFF0E1113.toInt())
        }

        box.addView(title("خلّي التطبيق يشتغل صح"))
        box.addView(hint("خطوتين أو تلاتة بس، وكل واحدة بزرار يفتح الصفحة الصح. مش هنطلب منك تاني."))

        if (Build.VERSION.SDK_INT >= 33) {
            box.addView(
                step(
                    "الإشعارات",
                    "عشان تعرف إن فيه طلب انضمام جديد.",
                    if (Perms.granted(this, Manifest.permission.POST_NOTIFICATIONS)) "مفعّلة" else "مقفولة",
                    Perms.granted(this, Manifest.permission.POST_NOTIFICATIONS)
                ) {
                    if (Perms.shouldAsk(this, "notif", Manifest.permission.POST_NOTIFICATIONS)) {
                        Perms.markAsked(this, "notif")
                        notifAsk.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        Perms.openAppSettings(this)
                    }
                }
            )
        }

        box.addView(
            step(
                "الكاميرا",
                "قراءة التيكيت بالكاميرا.",
                if (Perms.granted(this, Manifest.permission.CAMERA)) "مفعّلة" else "مقفولة",
                Perms.granted(this, Manifest.permission.CAMERA)
            ) {
                if (Perms.shouldAsk(this, "camera", Manifest.permission.CAMERA)) {
                    Perms.markAsked(this, "camera")
                    cameraAsk.launch(Manifest.permission.CAMERA)
                } else {
                    Perms.openAppSettings(this)
                }
            }
        )

        if (Build.VERSION.SDK_INT < 29) {
            box.addView(
                step(
                    "التخزين",
                    "عشان تقدر تحفظ ملف الإكسل في التنزيلات.",
                    if (Perms.granted(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)) "مفعّل" else "مقفول",
                    Perms.granted(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                ) {
                    if (Perms.shouldAsk(this, "storage", Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                        Perms.markAsked(this, "storage")
                        storageAsk.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    } else {
                        Perms.openAppSettings(this)
                    }
                }
            )
        }

        box.addView(
            step(
                "تشغيل في الخلفية",
                "عشان التطبيق يفضل شغال وميتقفلش لوحده — ده بيفرق أكتر على شاومي وأوبو وفيفو وإنفينكس.",
                "افتح الإعدادات",
                false
            ) { Perms.openAutostart(this) }
        )

        val done = Button(this).apply {
            text = "تمام، ابدأ"
            setOnClickListener {
                getSharedPreferences("setup", Context.MODE_PRIVATE).edit().putBoolean("done", true).apply()
                startActivity(Intent(this@SetupActivity, WebShellActivity::class.java))
                finish()
            }
        }
        val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        params.topMargin = 40
        box.addView(done, params)

        box.addView(Button(this).apply {
            text = "تشخيص التطبيق"
            setOnClickListener { startActivity(Intent(this@SetupActivity, DiagnosticsActivity::class.java)) }
        }, params)

        val scroll = android.widget.ScrollView(this).apply { addView(box) }
        setContentView(scroll)
    }

    private fun title(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 22f
        setTextColor(Color.WHITE)
        gravity = Gravity.START
    }

    private fun hint(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 14f
        setTextColor(0xFFB0B7BC.toInt())
        setPadding(0, 16, 0, 40)
    }

    private fun step(name: String, why: String, state: String, ok: Boolean, action: () -> Unit): LinearLayout {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, 0, 0, 36)
        }
        row.addView(TextView(this).apply {
            text = name
            textSize = 17f
            setTextColor(Color.WHITE)
        })
        row.addView(TextView(this).apply {
            text = why
            textSize = 13f
            setTextColor(0xFFB0B7BC.toInt())
            setPadding(0, 6, 0, 12)
        })
        row.addView(Button(this).apply {
            text = if (ok) "مفعّلة ✓" else state
            isEnabled = !ok
            setOnClickListener { action() }
        })
        return row
    }
}
