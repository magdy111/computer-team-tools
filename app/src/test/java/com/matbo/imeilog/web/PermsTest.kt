package com.matbo.imeilog.web

import android.Manifest
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Permissions are asked once, ever: after a refusal the app asks the settings page instead. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PermsTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun cameraIsAskedOnlyOnceEvenWhenRefused() {
        assertTrue("first run asks", Perms.shouldAsk(context, "camera", Manifest.permission.CAMERA))
        Perms.markAsked(context, "camera")
        assertFalse("a refusal is not asked again", Perms.shouldAsk(context, "camera", Manifest.permission.CAMERA))
        assertTrue("and it was recorded", Perms.wasAsked(context, "camera"))
    }

    @Test
    fun aGrantedPermissionIsNeverAskedAgain() {
        shadowOf(context as android.app.Application).grantPermissions(Manifest.permission.CAMERA)
        assertTrue(Perms.granted(context, Manifest.permission.CAMERA))
        assertFalse(Perms.shouldAsk(context, "camera", Manifest.permission.CAMERA))
    }

    @Test
    fun eachPermissionHasItsOwnRecord() {
        Perms.markAsked(context, "notif")
        assertFalse(Perms.shouldAsk(context, "notif", Manifest.permission.POST_NOTIFICATIONS))
        assertTrue(Perms.shouldAsk(context, "storage", Manifest.permission.WRITE_EXTERNAL_STORAGE))
    }
}
