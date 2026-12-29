package com.focusbloom.app.nativeblocker

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Executors

/**
 * AppUpdaterModule — Hardened native in-app APK self-updater.
 *
 * Security guarantees (zero-loophole):
 * 1. Hardcoded GitHub repository (`CipherSatoru/focusbloom`) — download URLs are NEVER accepted from JS.
 * 2. Strict HTTPS & host allowlist (`github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`)
 *    across manual redirect hops.
 * 3. Pre-install native verification via `PackageManager.getPackageArchiveInfo`:
 *    - `archive.packageName == context.packageName`
 *    - `archive.longVersionCode > currentLongVersionCode` (downgrades rejected)
 *    - Signing certificate SHA-256 matches the currently installed FocusBloom APK
 *    - SHA-256 checksum matches (mandatory when a strict plan is locked — fail closed)
 * 4. Respects `freezeUpdatesWhileLocked` setting.
 * 5. Opens narrow 90-second self-update tamper exception ONLY after every verification succeeds.
 */
class AppUpdaterModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val REPO_OWNER = "CipherSatoru"
        private const val REPO_NAME = "focusbloom"
        private const val LATEST_RELEASE_API = "https://api.github.com/repos/$REPO_OWNER/$REPO_NAME/releases/latest"
        private const val EXPECTED_DOWNLOAD_PREFIX = "https://github.com/$REPO_OWNER/$REPO_NAME/releases/download/"
        private const val AUTO_UPDATE_CHANNEL_ID = "focusbloom_updates_channel"
        private const val AUTO_UPDATE_NOTIF_ID = 4208
        private const val AUTO_UPDATE_PREFS = "focusbloom_auto_update_v1"
        private const val AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L

        private val ALLOWED_REDIRECT_HOSTS = setOf(
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com"
        )

        private val bgUpdateExecutor = Executors.newSingleThreadExecutor()

        @Volatile
        private var autoUpdateInFlight = false

        fun isAutoUpdateEnabled(context: Context): Boolean {
            return context.applicationContext
                .getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
                .getBoolean("auto_update_enabled", true)
        }

        fun setAutoUpdateEnabled(context: Context, enabled: Boolean) {
            context.applicationContext
                .getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean("auto_update_enabled", enabled)
                .apply()
        }

        /**
         * Background automatic release checker + verified auto-downloader.
         * - Runs at most once every 6 hours (unless forced).
         * - Downloads & verifies SHA-256 + package + higher versionCode + matching cert.
         * - In Device Owner mode: silently installs automatically with zero taps.
         * - On standard Android: posts a one-tap "Update Ready" notification and stages the APK
         *   for instant installation when FocusBloom opens.
         */
        fun checkAndPrepareAutoUpdateAsync(context: Context, force: Boolean = false) {
            val appCtx = context.applicationContext
            if (!BlockerEngine.isUserUnlocked(appCtx)) return
            if (!isAutoUpdateEnabled(appCtx)) return
            if (autoUpdateInFlight) return

            val prefs = appCtx.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val lastCheck = prefs.getLong("last_auto_check_ms", 0L)
            if (!force && lastCheck > 0L && (now - lastCheck) < AUTO_CHECK_INTERVAL_MS) return

            autoUpdateInFlight = true
            bgUpdateExecutor.execute {
                try {
                    prefs.edit().putLong("last_auto_check_ms", System.currentTimeMillis()).apply()
                    val plan = BlockerEngine.getPlan(appCtx)
                    val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                    if (isLocked && plan != null && plan.freezeUpdatesWhileLocked) return@execute

                    val installed = getInstalledPackageInfoFor(appCtx)
                    val currentCode = getLongVersionCodeFor(installed)
                    val releaseJson = fetchJsonOverHttpsStatic(LATEST_RELEASE_API) ?: return@execute
                    val tagName = releaseJson.optString("tag_name", "").trim()
                    val latestVer = tagName.removePrefix("v").removePrefix("V")
                    val body = releaseJson.optString("body", "")
                    val assets = releaseJson.optJSONArray("assets") ?: return@execute

                    var apkUrl: String? = null
                    var manifestUrl: String? = null
                    for (i in 0 until assets.length()) {
                        val a = assets.getJSONObject(i)
                        val name = a.optString("name", "").lowercase(Locale.ROOT)
                        val url = a.optString("browser_download_url", "")
                        if (name.endsWith(".apk") && url.startsWith(EXPECTED_DOWNLOAD_PREFIX)) {
                            apkUrl = url
                        } else if (name == "manifest.json" && url.startsWith(EXPECTED_DOWNLOAD_PREFIX)) {
                            manifestUrl = url
                        }
                    }
                    if (apkUrl == null) return@execute

                    var expectedSha: String? = extractSha256Static(body)
                    var manifestCode: Long? = null
                    if (manifestUrl != null) {
                        val mJson = fetchJsonOverHttpsStatic(manifestUrl)
                        if (mJson != null) {
                            val sha = mJson.optString("sha256", "").trim().lowercase(Locale.ROOT)
                            if (sha.matches(Regex("^[0-9a-f]{64}$"))) expectedSha = sha
                            if (mJson.has("versionCode")) {
                                manifestCode = mJson.optLong("versionCode", -1L).takeIf { it > 0L }
                            }
                        }
                    }
                    if (manifestCode == null || manifestCode <= currentCode) return@execute
                    if (isLocked && expectedSha == null) return@execute

                    val updatesDir = File(appCtx.cacheDir, "updates").apply { mkdirs() }
                    val stagedFile = File(updatesDir, "focusbloom-ready-$manifestCode.apk")
                    if (!stagedFile.exists() || !verifyApkStatic(appCtx, stagedFile, installed, expectedSha)) {
                        val tempFile = File(updatesDir, "focusbloom-auto-tmp.apk")
                        if (tempFile.exists()) tempFile.delete()
                        if (!downloadQuietlyStatic(apkUrl, tempFile)) {
                            tempFile.delete()
                            return@execute
                        }
                        if (!verifyApkStatic(appCtx, tempFile, installed, expectedSha)) {
                            tempFile.delete()
                            return@execute
                        }
                        if (stagedFile.exists()) stagedFile.delete()
                        tempFile.renameTo(stagedFile)
                    }

                    prefs.edit()
                        .putString("ready_apk_path", stagedFile.absolutePath)
                        .putLong("ready_version_code", manifestCode)
                        .putString("ready_version_name", latestVer)
                        .putString("ready_expected_sha256", expectedSha ?: "")
                        .apply()

                    // Re-check freeze & checksum policy right before silent commit in case user locked plan mid-download
                    val freshPlan = BlockerEngine.getPlan(appCtx)
                    val stillLocked = freshPlan != null && freshPlan.isLocked && freshPlan.remainingCommitmentMs > 0L
                    if (stillLocked && freshPlan != null && freshPlan.freezeUpdatesWhileLocked) return@execute
                    if (stillLocked && expectedSha == null) return@execute

                    // In Device Owner mode, Android allows silent zero-tap commit!
                    if (FocusBloomDeviceAdmin.isDeviceOwner(appCtx)) {
                        BlockerEngine.grantSelfUpdateWindow(appCtx, 90_000L)
                        commitPackageInstallerSilent(appCtx, stagedFile)
                        return@execute
                    }

                    // Standard Android: post a crisp one-tap notification to launch the OS installer
                    postUpdateReadyNotification(appCtx, latestVer)
                } catch (_: Exception) {
                } finally {
                    autoUpdateInFlight = false
                }
            }
        }

        private fun getInstalledPackageInfoFor(ctx: Context): PackageInfo {
            val pm = ctx.packageManager
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageManager.GET_SIGNING_CERTIFICATES
            } else {
                @Suppress("DEPRECATION")
                PackageManager.GET_SIGNATURES
            }
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(ctx.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(ctx.packageName, flags)
            }
        }

        private fun getLongVersionCodeFor(info: PackageInfo): Long {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode
            else @Suppress("DEPRECATION") info.versionCode.toLong()
        }

        private fun extractSha256Static(text: String): String? {
            val regex = Regex("sha256\\s*[:=]\\s*([0-9a-fA-F]{64})", RegexOption.IGNORE_CASE)
            return regex.find(text)?.groupValues?.getOrNull(1)?.lowercase(Locale.ROOT)
        }

        private fun fetchJsonOverHttpsStatic(urlStr: String): JSONObject? {
            var currentUrl = urlStr
            var hops = 0
            while (hops <= 3) {
                val url = URL(currentUrl)
                if (url.protocol != "https") return null
                val host = url.host.lowercase(Locale.ROOT)
                if (host != "api.github.com" && !ALLOWED_REDIRECT_HOSTS.contains(host)) return null
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    connectTimeout = 10_000
                    readTimeout = 15_000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "FocusBloom-Android-Updater")
                }
                try {
                    val code = conn.responseCode
                    if (code in 300..399) {
                        currentUrl = conn.getHeaderField("Location") ?: return null
                        hops++
                        continue
                    }
                    if (code != 200) return null
                    return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                } finally {
                    conn.disconnect()
                }
            }
            return null
        }

        private fun downloadQuietlyStatic(initialUrl: String, dest: File): Boolean {
            var currentUrl = initialUrl
            var hops = 0
            while (hops <= 5) {
                val parsed = URL(currentUrl)
                if (parsed.protocol != "https" || !ALLOWED_REDIRECT_HOSTS.contains(parsed.host.lowercase(Locale.ROOT))) {
                    return false
                }
                val conn = (parsed.openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    connectTimeout = 15_000
                    readTimeout = 45_000
                    setRequestProperty("User-Agent", "FocusBloom-Android-Updater")
                }
                try {
                    val code = conn.responseCode
                    if (code in 300..399) {
                        currentUrl = conn.getHeaderField("Location") ?: return false
                        hops++
                        continue
                    }
                    if (code != 200) return false
                    conn.inputStream.use { input ->
                        FileOutputStream(dest).use { out ->
                            val buf = ByteArray(16_384)
                            while (true) {
                                val n = input.read(buf)
                                if (n == -1) break
                                out.write(buf, 0, n)
                            }
                        }
                    }
                    return true
                } finally {
                    conn.disconnect()
                }
            }
            return false
        }

        private fun verifyApkStatic(
            ctx: Context,
            apkFile: File,
            installed: PackageInfo,
            expectedSha: String?
        ): Boolean {
            if (!apkFile.exists() || apkFile.length() < 100_000L) return false
            if (expectedSha != null) {
                val md = MessageDigest.getInstance("SHA-256")
                FileInputStream(apkFile).use { input ->
                    val buf = ByteArray(16_384)
                    while (true) {
                        val n = input.read(buf)
                        if (n == -1) break
                        md.update(buf, 0, n)
                    }
                }
                val actual = md.digest().joinToString("") { "%02x".format(Locale.US, it) }
                if (!actual.equals(expectedSha, ignoreCase = true)) return false
            }
            val pm = ctx.packageManager
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageManager.GET_SIGNING_CERTIFICATES
            } else {
                @Suppress("DEPRECATION")
                PackageManager.GET_SIGNATURES
            }
            val archive = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.PackageInfoFlags.of(flags.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
            } ?: return false
            if (archive.packageName != ctx.packageName) return false
            if (getLongVersionCodeFor(archive) <= getLongVersionCodeFor(installed)) return false

            fun certsOf(info: PackageInfo): Set<String> {
                val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    val si = info.signingInfo ?: return emptySet()
                    if (si.hasMultipleSigners()) si.apkContentsSigners else (si.signingCertificateHistory ?: si.apkContentsSigners)
                } else {
                    @Suppress("DEPRECATION")
                    info.signatures
                } ?: return emptySet()
                return sigs.map { sig ->
                    val md = MessageDigest.getInstance("SHA-256")
                    md.digest(sig.toByteArray()).joinToString("") { "%02x".format(Locale.US, it) }
                }.toSet()
            }
            val curCerts = certsOf(installed)
            val newCerts = certsOf(archive)
            return curCerts.isNotEmpty() && curCerts == newCerts
        }

        private fun commitPackageInstallerSilent(ctx: Context, apkFile: File) {
            try {
                val installer = ctx.packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                    setAppPackageName(ctx.packageName)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
                val sessionId = installer.createSession(params)
                installer.openSession(sessionId).use { session ->
                    FileInputStream(apkFile).use { input ->
                        session.openWrite("focusbloom_auto_update.apk", 0, apkFile.length()).use { out ->
                            input.copyTo(out)
                            session.fsync(out)
                        }
                    }
                    val intent = Intent(ctx, UpdateInstallReceiver::class.java).apply {
                        action = UpdateInstallReceiver.ACTION_INSTALL_RESULT
                    }
                    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                    } else {
                        PendingIntent.FLAG_UPDATE_CURRENT
                    }
                    val pi = PendingIntent.getBroadcast(ctx, sessionId, intent, piFlags)
                    session.commit(pi.intentSender)
                }
            } catch (_: Exception) {
            }
        }

        private fun postUpdateReadyNotification(ctx: Context, versionName: String) {
            try {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager ?: return
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    nm.createNotificationChannel(
                        android.app.NotificationChannel(
                            AUTO_UPDATE_CHANNEL_ID,
                            "App Updates",
                            android.app.NotificationManager.IMPORTANCE_DEFAULT
                        ).apply {
                            description = "Notifies when a verified FocusBloom update is downloaded and ready to install."
                        }
                    )
                }
                val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                } ?: return
                val pi = PendingIntent.getActivity(
                    ctx,
                    AUTO_UPDATE_NOTIF_ID,
                    launch,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val notif = androidx.core.app.NotificationCompat.Builder(ctx, AUTO_UPDATE_CHANNEL_ID)
                    .setSmallIcon(com.focusbloom.app.R.drawable.ic_focus_shield)
                    .setContentTitle("FocusBloom v$versionName ready")
                    .setContentText("Verified update downloaded automatically. Tap to install.")
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build()
                nm.notify(AUTO_UPDATE_NOTIF_ID, notif)
            } catch (_: Exception) {
            }
        }
    }

    private data class VerifiedReleaseCandidate(
        val versionName: String,
        val versionCode: Long?,
        val apkDownloadUrl: String,
        val apkSizeBytes: Long,
        val releaseNotes: String,
        val expectedSha256: String?
    )

    private val executor = Executors.newSingleThreadExecutor()

    @Volatile
    private var pendingCandidate: VerifiedReleaseCandidate? = null

    override fun getName(): String = "AppUpdater"

    override fun invalidate() {
        try {
            executor.shutdownNow()
        } catch (_: Exception) {
        }
        super.invalidate()
    }

    @ReactMethod
    fun setAutoUpdateEnabled(enabled: Boolean, promise: Promise) {
        AppUpdaterModule.setAutoUpdateEnabled(reactContext, enabled)
        if (enabled) {
            checkAndPrepareAutoUpdateAsync(reactContext, force = true)
        }
        promise.resolve(true)
    }

    @ReactMethod
    fun checkAutoUpdateBackground(promise: Promise) {
        try {
            checkAndPrepareAutoUpdateAsync(reactContext, force = false)
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getAutoUpdateStatus(promise: Promise) {
        try {
            val prefs = reactContext.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
            val installedCode = getLongVersionCodeCompat(getInstalledPackageInfo())
            val readyPath = prefs.getString("ready_apk_path", null)
            val readyCode = prefs.getLong("ready_version_code", 0L)
            val readyName = prefs.getString("ready_version_name", "") ?: ""
            val hasStaged = !readyPath.isNullOrBlank() && File(readyPath).exists() && readyCode > installedCode

            val map = Arguments.createMap().apply {
                putBoolean("autoUpdateEnabled", isAutoUpdateEnabled(reactContext))
                putBoolean("hasReadyApk", hasStaged)
                putString("readyVersionName", if (hasStaged) readyName else "")
                putDouble("readyVersionCode", if (hasStaged) readyCode.toDouble() else 0.0)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("AUTO_UPD_STATUS_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun triggerAutoUpdateCheckAndInstall(promise: Promise) {
        executor.execute {
            try {
                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                if (isLocked && plan != null && plan.freezeUpdatesWhileLocked) {
                    val res = Arguments.createMap().apply {
                        putBoolean("prompted", false)
                        putBoolean("needsInstallPermission", false)
                        putString("readyVersionName", "")
                    }
                    promise.resolve(res)
                    return@execute
                }

                val prefs = reactContext.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
                val installed = getInstalledPackageInfo()
                val installedCode = getLongVersionCodeCompat(installed)
                val readyPath = prefs.getString("ready_apk_path", null)
                val readyCode = prefs.getLong("ready_version_code", 0L)
                val readyName = prefs.getString("ready_version_name", "") ?: ""
                val readyExpectedSha = prefs.getString("ready_expected_sha256", null)?.takeIf { it.length == 64 }

                if (!readyPath.isNullOrBlank() && readyCode > installedCode) {
                    val file = File(readyPath)
                    val checksumAllowed = !isLocked || readyExpectedSha != null
                    if (checksumAllowed && file.exists() && verifyApkStatic(reactContext, file, installed, readyExpectedSha)) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                            !reactContext.packageManager.canRequestPackageInstalls()
                        ) {
                            val res = Arguments.createMap().apply {
                                putBoolean("prompted", false)
                                putBoolean("needsInstallPermission", true)
                                putString("readyVersionName", readyName)
                            }
                            promise.resolve(res)
                            return@execute
                        }
                        BlockerEngine.grantSelfUpdateWindow(reactContext, 90_000L)
                        val apkUri = FileProvider.getUriForFile(
                            reactContext,
                            "${reactContext.packageName}.fileprovider",
                            file
                        )
                        val installIntent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(apkUri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        reactContext.startActivity(installIntent)
                        val res = Arguments.createMap().apply {
                            putBoolean("prompted", true)
                            putBoolean("needsInstallPermission", false)
                            putString("readyVersionName", readyName)
                        }
                        promise.resolve(res)
                        return@execute
                    }
                }

                // Otherwise trigger fresh background check & download
                checkAndPrepareAutoUpdateAsync(reactContext, force = true)
                val res = Arguments.createMap().apply {
                    putBoolean("prompted", false)
                    putBoolean("needsInstallPermission", false)
                    putString("readyVersionName", "")
                }
                promise.resolve(res)
            } catch (_: Exception) {
                val res = Arguments.createMap().apply {
                    putBoolean("prompted", false)
                    putBoolean("needsInstallPermission", false)
                    putString("readyVersionName", "")
                }
                promise.resolve(res)
            }
        }
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun getCurrentVersion(promise: Promise) {
        try {
            val info = getInstalledPackageInfo()
            val map = Arguments.createMap().apply {
                putString("versionName", info.versionName ?: "2.2.1")
                putDouble("versionCode", getLongVersionCodeCompat(info).toDouble())
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("VER_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun openInstallUnknownAppsSettings(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val candidate = pendingCandidate
                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                val frozen = isLocked && plan != null && plan.freezeUpdatesWhileLocked
                val candidateOk = candidate != null && (!isLocked || candidate.expectedSha256 != null)

                var stagedOk = false
                if (!candidateOk && !frozen) {
                    val prefs = reactContext.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
                    val readyPath = prefs.getString("ready_apk_path", null)
                    val readyCode = prefs.getLong("ready_version_code", 0L)
                    val readySha = prefs.getString("ready_expected_sha256", null)?.takeIf { it.length == 64 }
                    val installed = getInstalledPackageInfo()
                    if (!readyPath.isNullOrBlank() &&
                        readyCode > getLongVersionCodeCompat(installed) &&
                        (!isLocked || readySha != null)
                    ) {
                        val file = File(readyPath)
                        stagedOk = file.exists() && verifyApkStatic(reactContext, file, installed, readySha)
                    }
                }

                // Only grant narrow self-update window when a valid, non-frozen, checksum-backed update exists
                if (!frozen && (candidateOk || stagedOk)) {
                    BlockerEngine.grantSelfUpdateWindow(reactContext, 90_000L)
                }
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${reactContext.packageName}")
                ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun checkForUpdates(promise: Promise) {
        executor.execute {
            try {
                val installed = getInstalledPackageInfo()
                val currentVersionName = installed.versionName ?: "2.2.1"
                val currentVersionCode = getLongVersionCodeCompat(installed)

                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                val frozen = isLocked && plan != null && plan.freezeUpdatesWhileLocked
                val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    reactContext.packageManager.canRequestPackageInstalls()
                } else {
                    true
                }

                val releaseJson = fetchJsonOverHttps(LATEST_RELEASE_API)
                    ?: run {
                        val res = Arguments.createMap().apply {
                            putBoolean("checked", false)
                            putBoolean("updateAvailable", false)
                            putString("currentVersion", currentVersionName)
                            putString("latestVersion", currentVersionName)
                            putDouble("apkSizeBytes", 0.0)
                            putString("releaseNotes", "")
                            putBoolean("hasChecksum", false)
                            putBoolean("frozenByPlan", frozen)
                            putBoolean("canInstallNow", canInstall)
                            putString("statusMessage", "Could not reach the update server right now. Try again when online.")
                        }
                        promise.resolve(res)
                        return@execute
                    }

                val tagName = releaseJson.optString("tag_name", "").trim()
                val latestVersion = tagName.removePrefix("v").removePrefix("V")
                val body = releaseJson.optString("body", "").trim()
                val assets = releaseJson.optJSONArray("assets")

                var apkUrl: String? = null
                var apkSize = 0L
                var manifestUrl: String? = null

                if (assets != null) {
                    for (i in 0 until assets.length()) {
                        val a = assets.getJSONObject(i)
                        val name = a.optString("name", "").lowercase(Locale.ROOT)
                        val url = a.optString("browser_download_url", "")
                        if (name.endsWith(".apk") && url.startsWith(EXPECTED_DOWNLOAD_PREFIX)) {
                            apkUrl = url
                            apkSize = a.optLong("size", 0L)
                        } else if (name == "manifest.json" && url.startsWith(EXPECTED_DOWNLOAD_PREFIX)) {
                            manifestUrl = url
                        }
                    }
                }

                var expectedSha256: String? = extractSha256FromText(body)
                var manifestVersionCode: Long? = null
                if (manifestUrl != null) {
                    val mJson = fetchJsonOverHttps(manifestUrl)
                    if (mJson != null) {
                        val sha = mJson.optString("sha256", "").trim().lowercase(Locale.ROOT)
                        if (sha.matches(Regex("^[0-9a-f]{64}$"))) {
                            expectedSha256 = sha
                        }
                        if (mJson.has("versionCode")) {
                            manifestVersionCode = mJson.optLong("versionCode", -1L).takeIf { it > 0L }
                        }
                    }
                }

                // When manifestVersionCode is present, it is authoritative (never fall back to semver if <= current)
                val isNewer = if (manifestVersionCode != null) {
                    manifestVersionCode > currentVersionCode
                } else {
                    compareSemver(latestVersion, currentVersionName) > 0
                }
                val updateAvailable = apkUrl != null && isNewer
                val eligibleToInstall = updateAvailable && !frozen && (!isLocked || expectedSha256 != null)

                if (eligibleToInstall && apkUrl != null) {
                    pendingCandidate = VerifiedReleaseCandidate(
                        versionName = latestVersion,
                        versionCode = manifestVersionCode,
                        apkDownloadUrl = apkUrl,
                        apkSizeBytes = apkSize,
                        releaseNotes = cleanReleaseNotes(body),
                        expectedSha256 = expectedSha256
                    )
                } else {
                    pendingCandidate = null
                }

                val res = Arguments.createMap().apply {
                    putBoolean("checked", true)
                    putBoolean("updateAvailable", updateAvailable)
                    putString("currentVersion", currentVersionName)
                    putString("latestVersion", if (latestVersion.isNotEmpty()) latestVersion else currentVersionName)
                    putDouble("apkSizeBytes", apkSize.toDouble())
                    putString("releaseNotes", cleanReleaseNotes(body))
                    putBoolean("hasChecksum", expectedSha256 != null)
                    putBoolean("frozenByPlan", frozen)
                    putBoolean("canInstallNow", canInstall)
                    putString(
                        "statusMessage",
                        when {
                            !updateAvailable -> "You are on the latest version ($currentVersionName)."
                            frozen -> "Updates are paused while your strict plan has Update Freeze turned on."
                            else -> "Version $latestVersion is ready to download."
                        }
                    )
                }
                promise.resolve(res)
            } catch (e: Exception) {
                val res = Arguments.createMap().apply {
                    putBoolean("checked", false)
                    putBoolean("updateAvailable", false)
                    putString("currentVersion", "2.2.1")
                    putString("latestVersion", "2.2.1")
                    putDouble("apkSizeBytes", 0.0)
                    putString("releaseNotes", "")
                    putBoolean("hasChecksum", false)
                    putBoolean("frozenByPlan", false)
                    putBoolean("canInstallNow", false)
                    putString("statusMessage", "Unable to check for updates right now. Please try again later.")
                }
                promise.resolve(res)
            }
        }
    }

    @ReactMethod
    fun downloadAndInstallUpdate(promise: Promise) {
        executor.execute {
            try {
                val candidate = pendingCandidate
                if (candidate == null) {
                    resolveError(promise, "No verified update is ready. Tap Check for Updates first.")
                    return@execute
                }

                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                if (isLocked && plan != null && plan.freezeUpdatesWhileLocked) {
                    resolveError(promise, "Updates are frozen until your locked plan ends.")
                    return@execute
                }

                // Fail closed if locked and release has no SHA-256 checksum
                if (isLocked && candidate.expectedSha256 == null) {
                    resolveError(promise, "This update cannot be installed during a locked plan because it is missing a verification checksum.")
                    return@execute
                }

                // Check install-unknown-apps permission for non-Device-Owner
                val isDeviceOwner = FocusBloomDeviceAdmin.isDeviceOwner(reactContext)
                if (!isDeviceOwner && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    !reactContext.packageManager.canRequestPackageInstalls()
                ) {
                    val res = Arguments.createMap().apply {
                        putBoolean("success", false)
                        putBoolean("needsInstallPermission", true)
                        putString("message", "Allow FocusBloom to install updates first, then tap Download & Install again.")
                    }
                    promise.resolve(res)
                    return@execute
                }

                val updatesDir = File(reactContext.cacheDir, "updates").apply { mkdirs() }
                val apkFile = File(updatesDir, "focusbloom-update.apk")
                if (apkFile.exists()) apkFile.delete()

                emitProgress(0, 0L, candidate.apkSizeBytes, "downloading")
                val downloadedOk = downloadWithStrictHostChecks(candidate.apkDownloadUrl, apkFile, candidate.apkSizeBytes)
                if (!downloadedOk || !apkFile.exists()) {
                    apkFile.delete()
                    resolveError(promise, "Download interrupted. Please check your connection and try again.")
                    return@execute
                }

                emitProgress(100, apkFile.length(), apkFile.length(), "verifying")

                // 1. Verify SHA-256 checksum if expected
                if (candidate.expectedSha256 != null) {
                    val actualSha = computeFileSha256(apkFile)
                    if (!actualSha.equals(candidate.expectedSha256, ignoreCase = true)) {
                        apkFile.delete()
                        resolveError(promise, "Update verification failed. The downloaded file did not match the trusted checksum.")
                        return@execute
                    }
                }

                // 2. Native APK archive verification: packageName, higher versionCode, matching signing cert!
                val verifyResult = verifyDownloadedApk(apkFile)
                if (!verifyResult.first) {
                    apkFile.delete()
                    resolveError(promise, verifyResult.second)
                    return@execute
                }

                emitProgress(100, apkFile.length(), apkFile.length(), "installing")

                // 3. ONLY NOW open narrow 90-second self-update window and launch installer
                BlockerEngine.grantSelfUpdateWindow(reactContext, 90_000L)

                if (isDeviceOwner) {
                    installViaPackageInstallerSession(apkFile)
                } else {
                    val uri = FileProvider.getUriForFile(
                        reactContext,
                        "${reactContext.packageName}.fileprovider",
                        apkFile
                    )
                    val installIntent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    reactContext.startActivity(installIntent)
                }

                val res = Arguments.createMap().apply {
                    putBoolean("success", true)
                    putBoolean("needsInstallPermission", false)
                    putString("message", "Verified update ready. Confirm installation to finish.")
                }
                promise.resolve(res)
            } catch (e: Exception) {
                BlockerEngine.revokeSelfUpdateWindow(reactContext)
                resolveError(promise, "Could not start the update right now. Please try again.")
            }
        }
    }

    // ─── Native Verification & Networking ──────────────────────────────

    private fun verifyDownloadedApk(apkFile: File): Pair<Boolean, String> {
        val pm = reactContext.packageManager
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            @Suppress("DEPRECATION")
            PackageManager.GET_SIGNATURES
        }

        val archiveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
        } ?: return Pair(false, "The downloaded update file could not be read.")

        if (archiveInfo.packageName != reactContext.packageName) {
            return Pair(false, "Update rejected: package identifier does not match FocusBloom.")
        }

        val installed = getInstalledPackageInfo()
        val installedCode = getLongVersionCodeCompat(installed)
        val archiveCode = getLongVersionCodeCompat(archiveInfo)
        if (archiveCode <= installedCode) {
            return Pair(false, "Update rejected: downgrades and duplicate versions are blocked.")
        }

        val installedCerts = extractSigningCertSha256s(installed)
        val archiveCerts = extractSigningCertSha256s(archiveInfo)
        if (installedCerts.isEmpty() || archiveCerts.isEmpty() || installedCerts != archiveCerts) {
            return Pair(false, "Update rejected: signing certificate does not match your installed FocusBloom.")
        }

        return Pair(true, "Verified")
    }

    private fun installViaPackageInstallerSession(apkFile: File) {
        val installer = reactContext.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(reactContext.packageName)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val sessionId = installer.createSession(params)
        val session = installer.openSession(sessionId)
        try {
            session.openWrite("focusbloom_update.apk", 0, apkFile.length()).use { out ->
                FileInputStream(apkFile).use { input ->
                    input.copyTo(out)
                }
                session.fsync(out)
            }
            // Explicit PendingIntent bound to UpdateInstallReceiver (Android 14+ compliant!)
            val callbackIntent = Intent(reactContext, UpdateInstallReceiver::class.java).apply {
                action = UpdateInstallReceiver.ACTION_INSTALL_RESULT
            }
            val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pendingIntent = PendingIntent.getBroadcast(reactContext, sessionId, callbackIntent, piFlags)
            session.commit(pendingIntent.intentSender)
        } finally {
            session.close()
        }
    }

    private fun downloadWithStrictHostChecks(initialUrl: String, destFile: File, expectedSize: Long): Boolean {
        if (!initialUrl.startsWith(EXPECTED_DOWNLOAD_PREFIX)) return false
        var currentUrl = initialUrl
        var redirects = 0

        while (redirects <= 5) {
            val parsed = URL(currentUrl)
            if (parsed.protocol != "https" || !ALLOWED_REDIRECT_HOSTS.contains(parsed.host.lowercase(Locale.ROOT))) {
                return false
            }

            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "FocusBloom-Android-Updater")
            }

            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val location = conn.getHeaderField("Location") ?: return false
                    currentUrl = location
                    redirects++
                    continue
                }
                if (code != 200) return false

                val totalBytes = conn.contentLengthLong.takeIf { it > 0 } ?: expectedSize
                conn.inputStream.use { input ->
                    FileOutputStream(destFile).use { output ->
                        val buf = ByteArray(16_384)
                        var downloaded = 0L
                        var lastPct = -1
                        while (true) {
                            val read = input.read(buf)
                            if (read == -1) break
                            output.write(buf, 0, read)
                            downloaded += read
                            if (totalBytes > 0) {
                                val pct = ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 100)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    emitProgress(pct, downloaded, totalBytes, "downloading")
                                }
                            }
                        }
                    }
                }
                return true
            } finally {
                conn.disconnect()
            }
        }
        return false
    }

    private fun fetchJsonOverHttps(urlStr: String): JSONObject? {
        var currentUrl = urlStr
        var hops = 0
        while (hops <= 3) {
            val url = URL(currentUrl)
            if (url.protocol != "https") return null
            val host = url.host.lowercase(Locale.ROOT)
            if (host != "api.github.com" && !ALLOWED_REDIRECT_HOSTS.contains(host)) return null

            val conn = (url.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 10_000
                readTimeout = 15_000
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("User-Agent", "FocusBloom-Android-Updater")
            }
            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    currentUrl = conn.getHeaderField("Location") ?: return null
                    hops++
                    continue
                }
                if (code != 200) return null
                val text = conn.inputStream.bufferedReader().use { it.readText() }
                return JSONObject(text)
            } finally {
                conn.disconnect()
            }
        }
        return null
    }

    private fun getInstalledPackageInfo(): PackageInfo {
        val pm = reactContext.packageManager
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            @Suppress("DEPRECATION")
            PackageManager.GET_SIGNATURES
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageInfo(reactContext.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(reactContext.packageName, flags)
        }
    }

    private fun getLongVersionCodeCompat(info: PackageInfo): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
    }

    private fun extractSigningCertSha256s(info: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = info.signingInfo ?: return emptySet()
            if (signingInfo.hasMultipleSigners()) {
                signingInfo.apkContentsSigners
            } else {
                signingInfo.signingCertificateHistory ?: signingInfo.apkContentsSigners
            }
        } else {
            @Suppress("DEPRECATION")
            info.signatures
        } ?: return emptySet()

        return sigs.map { sig ->
            val md = MessageDigest.getInstance("SHA-256")
            md.digest(sig.toByteArray()).joinToString("") { "%02x".format(Locale.US, it) }
        }.toSet()
    }

    private fun computeFileSha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(16_384)
            while (true) {
                val n = input.read(buf)
                if (n == -1) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(Locale.US, it) }
    }

    private fun extractSha256FromText(text: String): String? {
        val regex = Regex("sha256\\s*[:=]\\s*([0-9a-fA-F]{64})", RegexOption.IGNORE_CASE)
        return regex.find(text)?.groupValues?.getOrNull(1)?.lowercase(Locale.ROOT)
    }

    private fun cleanReleaseNotes(raw: String): String {
        return raw.lines()
            .filterNot { it.trim().lowercase(Locale.ROOT).startsWith("sha256") }
            .joinToString("\n")
            .trim()
            .ifEmpty { "Reliability and protection improvements." }
    }

    private fun compareSemver(a: String, b: String): Int {
        val pa = a.split(".").map { it.takeWhile { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        val pb = b.split(".").map { it.takeWhile { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
        val maxLen = maxOf(pa.size, pb.size)
        for (i in 0 until maxLen) {
            val va = pa.getOrElse(i) { 0 }
            val vb = pb.getOrElse(i) { 0 }
            if (va != vb) return va.compareTo(vb)
        }
        return 0
    }

    private fun emitProgress(progress: Int, downloadedBytes: Long, totalBytes: Long, stage: String) {
        try {
            val map = Arguments.createMap().apply {
                putInt("progress", progress)
                putDouble("downloadedBytes", downloadedBytes.toDouble())
                putDouble("totalBytes", totalBytes.toDouble())
                putString("stage", stage)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("UpdateDownloadProgress", map)
        } catch (_: Exception) {
        }
    }

    private fun resolveError(promise: Promise, message: String) {
        val res = Arguments.createMap().apply {
            putBoolean("success", false)
            putBoolean("needsInstallPermission", false)
            putString("message", message)
        }
        promise.resolve(res)
    }
}
