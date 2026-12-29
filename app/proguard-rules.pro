# ML Kit and Room keep their own rules; nothing custom needed here.
-dontwarn org.conscrypt.**

# The app's own model classes are built by hand from JSON, so their names and fields stay.
-keep class com.matbo.imeilog.data.** { *; }
-keep class com.matbo.imeilog.sync.** { *; }
-keep class com.matbo.imeilog.lookup.** { *; }
-keep class com.matbo.imeilog.scan.** { *; }
-keep class com.matbo.imeilog.update.** { *; }

# ML Kit, CameraX and Room ship their own rules; these silence the optional bits they mention.
-dontwarn com.google.mlkit.**
-dontwarn androidx.camera.**
-dontwarn org.bouncycastle.**
