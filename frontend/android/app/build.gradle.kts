import java.util.Properties

plugins {
    id("com.android.application")
    id("com.google.gms.google-services")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing key: android/key.properties + the .jks file it points to.
// Both are gitignored and must never be committed. Keep a backup: if the key is lost,
// the Play Store app can no longer be updated.
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    keystorePropertiesFile.inputStream().use { keystoreProperties.load(it) }
}
val hasReleaseKey = keystorePropertiesFile.exists()

android {
    namespace = "com.devi.devi"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = "28.2.13676358"

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.macvelsoftware.devi"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }

    buildTypes {
        release {
            if (hasReleaseKey) {
                signingConfig = signingConfigs.getByName("release")
            } else {
                // No key.properties on this machine: debug key, so `flutter run --release` still works.
                // A debug-signed build is rejected by the Play Store.
                logger.warn("⚠️ android/key.properties not found: release build is signed with the DEBUG key (not uploadable to Play Store).")
                signingConfig = signingConfigs.getByName("debug")
            }
            // R8: removes unused code and renames classes so the APK is harder to reverse engineer.
            // Dart code is obfuscated separately: build with --obfuscate --split-debug-info (see README).
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

// On Windows the NDK strip step can fail silently (file locked by antivirus) and AGP then packs the
// unstripped libflutter.so (~165 MB instead of ~12 MB), which makes the Play download 4x larger.
// Fail the build instead of shipping it.
tasks.matching { it.name == "stripReleaseDebugSymbols" }.configureEach {
    doLast {
        val maxBytes = 40L * 1024 * 1024
        outputs.files.asFileTree.matching { include("**/libflutter.so") }.forEach { lib ->
            if (lib.length() > maxBytes) {
                throw GradleException(
                    "${lib.parentFile.name}/libflutter.so was not stripped (${lib.length() / (1024 * 1024)} MB). " +
                        "Rebuild; if it repeats, exclude the project folder from antivirus scanning."
                )
            }
        }
    }
}

dependencies {
    // EmergencyService: background SOS video recording (same CameraX version as the camera plugin)
    val cameraxVersion = "1.6.2"
    implementation("androidx.camera:camera-core:$cameraxVersion")
    implementation("androidx.camera:camera-camera2:$cameraxVersion")
    implementation("androidx.camera:camera-lifecycle:$cameraxVersion")
    implementation("androidx.camera:camera-video:$cameraxVersion")
    implementation("androidx.lifecycle:lifecycle-service:2.8.7")
}
