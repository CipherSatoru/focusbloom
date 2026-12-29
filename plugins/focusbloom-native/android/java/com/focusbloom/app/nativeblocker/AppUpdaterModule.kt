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
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.max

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
        internal const val EXPECTED_DOWNLOAD_PREFIX = "https://github.com/$REPO_OWNER/$REPO_NAME/releases/download/"
        internal const val AUTO_UPDATE_CHANNEL_ID = "focusbloom_updates_quiet_v2"
        private const val LEGACY_UPDATE_CHANNEL_ID = "focusbloom_updates_channel"
        private const val AUTO_UPDATE_NOTIF_ID = 4208
        private const val AUTO_UPDATE_PREFS = "focusbloom_auto_update_v1"
        private const val AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L
        private const val MAX_VERSION_GRACE_MS = 14L * 24L * 60L * 60L * 1000L // 2 weeks max on old version

        internal val ALLOWED_REDIRECT_HOSTS = setOf(
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com"
        )

        private val bgUpdateExecutor = Executors.newSingleThreadExecutor()

        @Volatile
        private var autoUpdateInFlight = false

        data class ExpiryState(
            val hasPendingUpdate: Boolean,
            val expired: Boolean,
            val isRollback: Boolean,
            val targetVersion: String,
            val targetCode: Long,
            val daysRemaining: Int,
            val msRemaining: Long
        )

        private fun parseIso8601UtcMs(iso: String?): Long {
            if (iso.isNullOrBlank()) return 0L
            val patterns = listOf(
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
            )
            for (p in patterns) {
                try {
                    val sdf = SimpleDateFormat(p, Locale.US).apply {
                        timeZone = TimeZone.getTimeZone("UTC")
                    }
                    val parsed = sdf.parse(iso.trim())?.time ?: 0L
                    if (parsed > 1_700_000_000_000L) return parsed
                } catch (_: Exception) {
                }
            }
            return 0L
        }

        private fun recordUpdateAvailabilityStatic(
            ctx: Context,
            installedCode: Long,
            targetVersion: String,
            targetCode: Long?,
            isRollback: Boolean,
            publishedAtMs: Long
        ) {
            val prefs = ctx.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
            val trustedNow = BlockerEngine.getTrustedTimeTuple(ctx).first
            val firstSeenKey = "first_seen_update_for_code_$installedCode"
            val existingFirstSeen = prefs.getLong(firstSeenKey, 0L)
            val firstSeen = if (existingFirstSeen > 0L) minOf(existingFirstSeen, trustedNow) else trustedNow

            val validPublished = if (publishedAtMs > 1_700_000_000_000L && publishedAtMs <= trustedNow + 86_400_000L) {
                publishedAtMs
            } else {
                0L
            }
            // For rollbacks, never anchor expiry to a historical release date > 24h before firstSeen (prevents Day-0 instant lockout!)
            val refMs = when {
                isRollback -> firstSeen
                validPublished > 0L -> minOf(validPublished, firstSeen)
                else -> firstSeen
            }
            val prevRef = prefs.getLong("pending_reference_ms_for_$installedCode", 0L)
            val earliestRef = if (prevRef > 0L) minOf(prevRef, refMs) else refMs

            prefs.edit()
                .putLong("pending_for_installed_code", installedCode)
                .putString("pending_target_version", targetVersion)
                .putLong("pending_target_code", targetCode ?: -1L)
                .putBoolean("pending_is_rollback", isRollback)
                .putLong(firstSeenKey, firstSeen)
                .putLong("pending_reference_ms_for_$installedCode", earliestRef)
                .apply()
        }

        private fun clearUpdateAvailabilityStatic(ctx: Context, installedCode: Long) {
            val prefs = ctx.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
            prefs.edit()
                .remove("pending_for_installed_code")
                .remove("pending_target_version")
                .remove("pending_target_code")
                .remove("pending_is_rollback")
                .remove("first_seen_update_for_code_$installedCode")
                .remove("pending_reference_ms_for_$installedCode")
                .apply()
        }

        fun computeExpiryStateStatic(ctx: Context, installedCode: Long): ExpiryState {
            val prefs = ctx.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
            val pendingForCode = prefs.getLong("pending_for_installed_code", -1L)
            val refMs = prefs.getLong("pending_reference_ms_for_$installedCode", 0L)
            if (pendingForCode != installedCode || refMs <= 0L) {
                return ExpiryState(
                    hasPendingUpdate = false,
                    expired = false,
                    isRollback = false,
                    targetVersion = "",
                    targetCode = -1L,
                    daysRemaining = 14,
                    msRemaining = MAX_VERSION_GRACE_MS
                )
            }
            val trustedNow = BlockerEngine.getTrustedTimeTuple(ctx).first
            val elapsedMs = max(0L, trustedNow - refMs)
            val msRemaining = max(0L, MAX_VERSION_GRACE_MS - elapsedMs)
            val expired = elapsedMs >= MAX_VERSION_GRACE_MS
            val daysRemaining = if (expired) 0 else max(1, ceil(msRemaining / 86_400_000.0).toInt())
            return ExpiryState(
                hasPendingUpdate = true,
                expired = expired,
                isRollback = prefs.getBoolean("pending_is_rollback", false),
                targetVersion = prefs.getString("pending_target_version", "") ?: "",
                targetCode = prefs.getLong("pending_target_code", -1L),
                daysRemaining = daysRemaining,
                msRemaining = msRemaining
            )
        }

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
         * - Always treats GitHub's Latest release as authoritative (supports seamless rollbacks!).
         * - Tracks 14-day version expiry using trusted monotonic/network UTC (only for in-place installable releases!).
         * - Downloads & verifies SHA-256 + package + matching signing cert.
         */
        fun checkAndPrepareAutoUpdateAsync(context: Context, force: Boolean = false) {
            val appCtx = context.applicationContext
            if (!BlockerEngine.isUserUnlocked(appCtx)) return
            if (autoUpdateInFlight || UpdateDownloadService.isDownloading()) return

            val prefs = appCtx.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
            val now = BlockerEngine.getTrustedTimeTuple(appCtx).first
            val lastCheck = prefs.getLong("last_auto_check_ms", 0L)
            if (!force && lastCheck > 0L && now >= lastCheck && (now - lastCheck) < AUTO_CHECK_INTERVAL_MS) return

            autoUpdateInFlight = true
            bgUpdateExecutor.execute {
                try {
                    prefs.edit().putLong("last_auto_check_ms", BlockerEngine.getTrustedTimeTuple(appCtx).first).apply()
                    val installed = getInstalledPackageInfoStatic(appCtx)
                    val currentCode = getLongVersionCodeStatic(installed)
                    val currentVer = installed.versionName ?: "2.3.1"
                    val releaseJson = fetchJsonOverHttpsStatic(LATEST_RELEASE_API) ?: return@execute
                    val tagName = releaseJson.optString("tag_name", "").trim()
                    val latestVer = tagName.removePrefix("v").removePrefix("V")
                    val body = releaseJson.optString("body", "")
                    var publishedAtMs = parseIso8601UtcMs(releaseJson.optString("published_at", ""))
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
                    var manifestRollback = false
                    if (manifestUrl != null) {
                        val mJson = fetchJsonOverHttpsStatic(manifestUrl)
                        if (mJson != null) {
                            val sha = mJson.optString("sha256", "").trim().lowercase(Locale.ROOT)
                            if (sha.matches(Regex("^[0-9a-f]{64}$"))) expectedSha = sha
                            if (mJson.has("versionCode")) {
                                manifestCode = mJson.optLong("versionCode", -1L).takeIf { it > 0L }
                            }
                            manifestRollback = mJson.optBoolean("isRollback", false)
                            val mPub = parseIso8601UtcMs(mJson.optString("publishedAt", ""))
                            if (mPub > 0L && (publishedAtMs <= 0L || mPub < publishedAtMs)) {
                                publishedAtMs = mPub
                            }
                        }
                    }

                    // Installed build is newer than latest non-rollback public release -> not outdated!
                    if (manifestCode != null && manifestCode <= currentCode) {
                        if (!manifestRollback || manifestCode == currentCode) {
                            clearUpdateAvailabilityStatic(appCtx, currentCode)
                        }
                        return@execute
                    }
                    if (manifestCode == null && (latestVer.isEmpty() || latestVer.equals(currentVer, ignoreCase = true))) {
                        clearUpdateAvailabilityStatic(appCtx, currentCode)
                        return@execute
                    }

                    val plan = BlockerEngine.getPlan(appCtx)
                    val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                    val isRollback = manifestRollback
                    val installableInPlace = manifestCode != null && manifestCode > currentCode &&
                        (expectedSha != null || (!isLocked && !isRollback))

                    if (installableInPlace) {
                        recordUpdateAvailabilityStatic(appCtx, currentCode, latestVer, manifestCode, isRollback, publishedAtMs)
                    } else {
                        return@execute
                    }

                    if (!isAutoUpdateEnabled(appCtx)) return@execute
                    val expiry = computeExpiryStateStatic(appCtx, currentCode)

                    val effectiveFrozen = isLocked && plan != null && plan.freezeUpdatesWhileLocked && !isRollback && !expiry.expired
                    if (effectiveFrozen) return@execute
                    if ((isLocked || isRollback || expiry.expired) && expectedSha == null) return@execute
                    if (manifestCode == null || manifestCode <= currentCode) return@execute

                    val updatesDir = File(appCtx.cacheDir, "updates").apply { mkdirs() }
                    val stagedFile = File(updatesDir, "focusbloom-ready-$manifestCode.apk")
                    if (!stagedFile.exists() || !verifyApkStatic(appCtx, stagedFile, installed, expectedSha, allowRollback = isRollback)) {
                        val tempFile = File(updatesDir, "focusbloom-auto-tmp.apk")
                        if (tempFile.exists()) tempFile.delete()
                        if (!downloadQuietlyStatic(apkUrl, tempFile)) {
                            tempFile.delete()
                            return@execute
                        }
                        if (!verifyApkStatic(appCtx, tempFile, installed, expectedSha, allowRollback = isRollback)) {
                            tempFile.delete()
                            return@execute
                        }
                        if (stagedFile.exists()) stagedFile.delete()
                        tempFile.renameTo(stagedFile)
                    }

                    saveReadyApkMetadataStatic(appCtx, stagedFile, manifestCode, latestVer, expectedSha, isRollback)

                    // Re-check freeze & checksum policy right before silent commit in case user locked plan mid-download
                    val freshPlan = BlockerEngine.getPlan(appCtx)
                    val stillLocked = freshPlan != null && freshPlan.isLocked && freshPlan.remainingCommitmentMs > 0L
                    val stillFrozen = stillLocked && freshPlan != null && freshPlan.freezeUpdatesWhileLocked && !isRollback && !expiry.expired
                    if (stillFrozen) return@execute
                    if (stillLocked && expectedSha == null) return@execute

                    // In Device Owner mode, Android allows silent zero-tap commit!
                    if (FocusBloomDeviceAdmin.isDeviceOwner(appCtx)) {
                        BlockerEngine.grantSelfUpdateWindow(appCtx, 90_000L)
                        commitPackageInstallerSilentStatic(appCtx, stagedFile)
                        cancelUpdateReadyNotificationStatic(appCtx)
                        return@execute
                    }

                    // Standard Android: post a quiet one-tap notification to launch the OS installer
                    postUpdateReadyNotificationStatic(appCtx, latestVer, isRollback)
                } catch (_: Exception) {
                } finally {
                    autoUpdateInFlight = false
                }
            }
        }

        internal fun getInstalledPackageInfoStatic(ctx: Context): PackageInfo {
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

        internal fun getLongVersionCodeStatic(info: PackageInfo): Long {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode
            else @Suppress("DEPRECATION") info.versionCode.toLong()
        }

        private fun extractSha256Static(text: String): String? {
            val regex = Regex("sha256\\s*[:=]\\s*([0-9a-fA-F]{64})", RegexOption.IGNORE_CASE)
            return regex.find(text)?.groupValues?.getOrNull(1)?.lowercase(Locale.ROOT)
        }

        private fun fetchJsonOverHttpsStatic(urlStr: String): JSONObject? {
            return try {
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
                null
            } catch (_: Exception) {
                null
            }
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

        internal fun verifyApkArchiveStatic(
            ctx: Context,
            apkFile: File,
            installed: PackageInfo,
            expectedSha: String?,
            allowRollback: Boolean = false
        ): Triple<Boolean, String, Long> {
            if (!apkFile.exists() || apkFile.length() < 100_000L) {
                return Triple(false, "The downloaded update file is incomplete.", -1L)
            }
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
                if (!actual.equals(expectedSha, ignoreCase = true)) {
                    return Triple(false, "Update verification failed: checksum did not match.", -1L)
                }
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
            } ?: return Triple(false, "The downloaded update file could not be read.", -1L)

            if (archive.packageName != ctx.packageName) {
                return Triple(false, "Update rejected: package identifier does not match FocusBloom.", -1L)
            }
            val archiveCode = getLongVersionCodeStatic(archive)
            val installedCode = getLongVersionCodeStatic(installed)
            if (allowRollback) {
                if (archiveCode == installedCode) {
                    return Triple(false, "You already have this exact build installed.", archiveCode)
                }
            } else {
                if (archiveCode <= installedCode) {
                    return Triple(false, "Update rejected: downgrades and duplicate versions are blocked.", archiveCode)
                }
            }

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
            if (curCerts.isEmpty() || newCerts.isEmpty() || curCerts != newCerts) {
                return Triple(false, "Update rejected: signing certificate does not match FocusBloom.", archiveCode)
            }
            return Triple(true, "Verified", archiveCode)
        }

        private fun verifyApkStatic(
            ctx: Context,
            apkFile: File,
            installed: PackageInfo,
            expectedSha: String?,
            allowRollback: Boolean = false
        ): Boolean = verifyApkArchiveStatic(ctx, apkFile, installed, expectedSha, allowRollback).first

        internal fun saveReadyApkMetadataStatic(
            ctx: Context,
            stagedFile: File,
            versionCode: Long,
            versionName: String,
            expectedSha: String?,
            isRollback: Boolean
        ) {
            ctx.applicationContext
                .getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString("ready_apk_path", stagedFile.absolutePath)
                .putLong("ready_version_code", versionCode)
                .putString("ready_version_name", versionName)
                .putString("ready_expected_sha256", expectedSha ?: "")
                .putBoolean("ready_is_rollback", isRollback)
                .apply()
        }

        internal fun commitPackageInstallerSilentStatic(ctx: Context, apkFile: File) {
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

        internal fun launchStandardApkInstallerStatic(ctx: Context, apkFile: File): Boolean {
            return try {
                BlockerEngine.grantSelfUpdateWindow(ctx, 90_000L)
                val uri = FileProvider.getUriForFile(
                    ctx,
                    "${ctx.packageName}.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                ctx.startActivity(installIntent)
                true
            } catch (_: Exception) {
                BlockerEngine.revokeSelfUpdateWindow(ctx)
                false
            }
        }

        internal fun ensureUpdateChannelQuiet(ctx: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager ?: return
                    nm.deleteNotificationChannel(LEGACY_UPDATE_CHANNEL_ID)
                    nm.createNotificationChannel(
                        android.app.NotificationChannel(
                            AUTO_UPDATE_CHANNEL_ID,
                            "App Updates",
                            android.app.NotificationManager.IMPORTANCE_LOW
                        ).apply {
                            description = "Quiet progress while downloading and notice when a verified update is ready."
                            setShowBadge(false)
                        }
                    )
                } catch (_: Exception) {
                }
            }
        }

        internal fun postUpdateReadyNotificationStatic(ctx: Context, versionName: String, isRollback: Boolean = false) {
            try {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager ?: return
                ensureUpdateChannelQuiet(ctx)
                val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                } ?: return
                val pi = PendingIntent.getActivity(
                    ctx,
                    AUTO_UPDATE_NOTIF_ID,
                    launch,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val title = if (isRollback) "Stable FocusBloom v$versionName ready" else "FocusBloom v$versionName ready"
                val notif = androidx.core.app.NotificationCompat.Builder(ctx, AUTO_UPDATE_CHANNEL_ID)
                    .setSmallIcon(com.focusbloom.app.R.drawable.ic_focus_shield)
                    .setContentTitle(title)
                    .setContentText("Verified update downloaded. Tap to install.")
                    .setSilent(true)
                    .setOnlyAlertOnce(true)
                    .setPriority(androidx.core.app.NotificationCompat.PRIORITY_LOW)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build()
                nm.notify(AUTO_UPDATE_NOTIF_ID, notif)
            } catch (_: Exception) {
            }
        }

        internal fun cancelUpdateReadyNotificationStatic(ctx: Context) {
            try {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
                nm?.cancel(AUTO_UPDATE_NOTIF_ID)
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
        val expectedSha256: String?,
        val isRollback: Boolean = false,
        val mandatoryExpired: Boolean = false,
        val requiresManualDowngrade: Boolean = false
    )

    private val executor = Executors.newSingleThreadExecutor()

    @Volatile
    private var pendingCandidate: VerifiedReleaseCandidate? = null

    private val serviceProgressBridge: (UpdateDownloadService.DownloadSnapshot) -> Unit = { snap ->
        emitDownloadSnapshot(snap)
    }

    init {
        UpdateDownloadService.progressListener = serviceProgressBridge
    }

    override fun getName(): String = "AppUpdater"

    override fun invalidate() {
        // ONLY detach UI progress bridge and stop short metadata checks — NEVER stop UpdateDownloadService!
        if (UpdateDownloadService.progressListener === serviceProgressBridge) {
            UpdateDownloadService.progressListener = null
        }
        try {
            executor.shutdownNow()
        } catch (_: Exception) {
        }
        super.invalidate()
    }

    @ReactMethod
    fun getUpdateExpiryStatus(promise: Promise) {
        try {
            val installed = getInstalledPackageInfo()
            val installedCode = getLongVersionCodeCompat(installed)
            val currentVersionName = installed.versionName ?: "2.3.1"
            val expiry = computeExpiryStateStatic(reactContext, installedCode)
            val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.packageManager.canRequestPackageInstalls()
            } else {
                true
            }
            val map = Arguments.createMap().apply {
                putBoolean("hasPendingUpdate", expiry.hasPendingUpdate)
                putBoolean("expired", expiry.expired)
                putBoolean("isRollback", expiry.isRollback)
                putString("targetVersion", expiry.targetVersion)
                putDouble("targetVersionCode", expiry.targetCode.toDouble())
                putInt("daysRemaining", expiry.daysRemaining)
                putDouble("msRemaining", expiry.msRemaining.toDouble())
                putString("currentVersion", currentVersionName)
                putDouble("currentVersionCode", installedCode.toDouble())
                putBoolean("canInstallNow", canInstall)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("UPD_EXPIRY_ERR", e.message, e)
        }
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
                val prefs = reactContext.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
                val installed = getInstalledPackageInfo()
                val installedCode = getLongVersionCodeCompat(installed)
                val expiry = computeExpiryStateStatic(reactContext, installedCode)
                val readyPath = prefs.getString("ready_apk_path", null)
                val readyCode = prefs.getLong("ready_version_code", 0L)
                val readyName = prefs.getString("ready_version_name", "") ?: ""
                val readyExpectedSha = prefs.getString("ready_expected_sha256", null)?.takeIf { it.length == 64 }
                val readyRollback = prefs.getBoolean("ready_is_rollback", false)

                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                val allowBypassFreeze = expiry.expired || readyRollback || expiry.isRollback
                if (isLocked && plan != null && plan.freezeUpdatesWhileLocked && !allowBypassFreeze) {
                    val res = Arguments.createMap().apply {
                        putBoolean("prompted", false)
                        putBoolean("needsInstallPermission", false)
                        putString("readyVersionName", "")
                    }
                    promise.resolve(res)
                    return@execute
                }

                if (!readyPath.isNullOrBlank() && readyCode > installedCode) {
                    val file = File(readyPath)
                    val checksumAllowed = (!isLocked && !readyRollback) || readyExpectedSha != null
                    if (checksumAllowed && file.exists() && verifyApkStatic(reactContext, file, installed, readyExpectedSha, allowRollback = readyRollback)) {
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
                        cancelUpdateReadyNotificationStatic(reactContext)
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
                putString("versionName", info.versionName ?: "2.3.1")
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
                val installed = getInstalledPackageInfo()
                val installedCode = getLongVersionCodeCompat(installed)
                val expiry = computeExpiryStateStatic(reactContext, installedCode)
                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                val allowBypassFreeze = expiry.expired || (candidate?.isRollback == true) || expiry.isRollback
                val frozen = isLocked && plan != null && plan.freezeUpdatesWhileLocked && !allowBypassFreeze
                val candidateOk = candidate != null && (!isLocked || candidate.expectedSha256 != null)

                var stagedOk = false
                if (!candidateOk && !frozen) {
                    val prefs = reactContext.applicationContext.getSharedPreferences(AUTO_UPDATE_PREFS, Context.MODE_PRIVATE)
                    val readyPath = prefs.getString("ready_apk_path", null)
                    val readyCode = prefs.getLong("ready_version_code", 0L)
                    val readySha = prefs.getString("ready_expected_sha256", null)?.takeIf { it.length == 64 }
                    val readyRollback = prefs.getBoolean("ready_is_rollback", false)
                    if (!readyPath.isNullOrBlank() &&
                        readyCode > installedCode &&
                        (!isLocked || readySha != null)
                    ) {
                        val file = File(readyPath)
                        stagedOk = file.exists() && verifyApkStatic(reactContext, file, installed, readySha, allowRollback = readyRollback)
                    }
                }

                // Grant narrow self-update window when a valid, non-frozen, checksum-backed update or mandatory expiry exists
                if (!frozen && (candidateOk || stagedOk || expiry.expired)) {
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
                val currentVersionName = installed.versionName ?: "2.3.1"
                val currentVersionCode = getLongVersionCodeCompat(installed)

                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                val planFreeze = isLocked && plan != null && plan.freezeUpdatesWhileLocked
                val canInstall = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    reactContext.packageManager.canRequestPackageInstalls()
                } else {
                    true
                }

                val releaseJson = fetchJsonOverHttps(LATEST_RELEASE_API)
                    ?: run {
                        val cachedExpiry = computeExpiryStateStatic(reactContext, currentVersionCode)
                        val res = Arguments.createMap().apply {
                            putBoolean("checked", false)
                            putBoolean("updateAvailable", cachedExpiry.hasPendingUpdate)
                            putBoolean("isRollback", cachedExpiry.isRollback)
                            putBoolean("mandatoryExpired", cachedExpiry.expired)
                            putInt("daysUntilMandatory", cachedExpiry.daysRemaining)
                            putBoolean("requiresManualDowngrade", cachedExpiry.targetCode in 1 until currentVersionCode)
                            putString("currentVersion", currentVersionName)
                            putString("latestVersion", if (cachedExpiry.targetVersion.isNotBlank()) cachedExpiry.targetVersion else currentVersionName)
                            putDouble("apkSizeBytes", 0.0)
                            putString("releaseNotes", "")
                            putBoolean("hasChecksum", false)
                            putBoolean("frozenByPlan", planFreeze && !cachedExpiry.expired && !cachedExpiry.isRollback)
                            putBoolean("canInstallNow", canInstall)
                            putString("statusMessage", "Could not reach the update server right now. Connect to the internet and try again.")
                        }
                        promise.resolve(res)
                        return@execute
                    }

                val tagName = releaseJson.optString("tag_name", "").trim()
                val latestVersion = tagName.removePrefix("v").removePrefix("V")
                val body = releaseJson.optString("body", "").trim()
                var publishedAtMs = parseIso8601UtcMs(releaseJson.optString("published_at", ""))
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
                var manifestRollback = false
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
                        manifestRollback = mJson.optBoolean("isRollback", false)
                        val mPub = parseIso8601UtcMs(mJson.optString("publishedAt", ""))
                        if (mPub > 0L && (publishedAtMs <= 0L || mPub < publishedAtMs)) {
                            publishedAtMs = mPub
                        }
                    }
                }

                // Latest GitHub Release is authoritative:
                // - Higher versionCode (including seamless rollbacks from rollback-release.yml) installs in-place & tracks 14-day expiry.
                // - Lower versionCode without isRollback means installed build is newer than latest public release -> NOT outdated!
                // - Lower versionCode with isRollback=true surfaces an advisory rollback notice, never an unskippable lockout!
                val isNewerCode = if (manifestVersionCode != null) {
                    manifestVersionCode > currentVersionCode
                } else {
                    latestVersion.isNotEmpty() && compareSemver(latestVersion, currentVersionName) > 0
                }
                val isLowerCode = manifestVersionCode != null && manifestVersionCode < currentVersionCode
                val isRollback = (isNewerCode && manifestRollback) || (isLowerCode && manifestRollback)
                val requiresManualDowngrade = isLowerCode && manifestRollback
                val updateAvailable = apkUrl != null && (isNewerCode || (isLowerCode && manifestRollback))

                val installableInPlace = updateAvailable && !requiresManualDowngrade &&
                    (expectedSha256 != null || (!isLocked && !isRollback))

                if (installableInPlace) {
                    recordUpdateAvailabilityStatic(
                        reactContext,
                        currentVersionCode,
                        latestVersion,
                        manifestVersionCode,
                        isRollback,
                        publishedAtMs
                    )
                } else if (!updateAvailable) {
                    clearUpdateAvailabilityStatic(reactContext, currentVersionCode)
                }

                val expiry = computeExpiryStateStatic(reactContext, currentVersionCode)
                val effectiveFrozen = planFreeze && !isRollback && !expiry.expired
                val eligibleToInstall = updateAvailable && !effectiveFrozen &&
                    ((!isLocked && !isRollback && !expiry.expired) || expectedSha256 != null)

                if (eligibleToInstall && apkUrl != null) {
                    pendingCandidate = VerifiedReleaseCandidate(
                        versionName = latestVersion,
                        versionCode = manifestVersionCode,
                        apkDownloadUrl = apkUrl,
                        apkSizeBytes = apkSize,
                        releaseNotes = cleanReleaseNotes(body),
                        expectedSha256 = expectedSha256,
                        isRollback = isRollback,
                        mandatoryExpired = expiry.expired,
                        requiresManualDowngrade = requiresManualDowngrade
                    )
                } else {
                    pendingCandidate = null
                }

                val res = Arguments.createMap().apply {
                    putBoolean("checked", true)
                    putBoolean("updateAvailable", updateAvailable)
                    putBoolean("isRollback", isRollback)
                    putBoolean("mandatoryExpired", expiry.expired && installableInPlace)
                    putInt("daysUntilMandatory", expiry.daysRemaining)
                    putBoolean("requiresManualDowngrade", requiresManualDowngrade)
                    putString("currentVersion", currentVersionName)
                    putString("latestVersion", if (latestVersion.isNotEmpty()) latestVersion else currentVersionName)
                    putDouble("apkSizeBytes", apkSize.toDouble())
                    putString("releaseNotes", cleanReleaseNotes(body))
                    putBoolean("hasChecksum", expectedSha256 != null)
                    putBoolean("frozenByPlan", effectiveFrozen)
                    putBoolean("canInstallNow", canInstall)
                    putString(
                        "statusMessage",
                        when {
                            !updateAvailable -> "You are on the latest version ($currentVersionName)."
                            requiresManualDowngrade -> "Advisory rollback v$latestVersion has a lower Android build code than v$currentVersionName. Publish via Rollback Release workflow for 1-tap seamless rollback."
                            expiry.expired && installableInPlace -> "This version ($currentVersionName) expired after 14 days. Install v$latestVersion to continue."
                            isRollback -> "Rollback recommended: switch to stable release v$latestVersion (required within ${expiry.daysRemaining}d)."
                            effectiveFrozen -> "Updates are paused while your strict plan has Update Freeze turned on (auto-unlocks if required after 14 days)."
                            else -> "Version $latestVersion is ready to install (required within ${expiry.daysRemaining}d)."
                        }
                    )
                }
                promise.resolve(res)
            } catch (e: Exception) {
                val installedFallback = try {
                    getInstalledPackageInfo()
                } catch (_: Exception) {
                    null
                }
                val fallbackVer = installedFallback?.versionName ?: "2.3.1"
                val fallbackCode = installedFallback?.let { getLongVersionCodeCompat(it) } ?: -1L
                val cachedExpiry = if (fallbackCode > 0L) computeExpiryStateStatic(reactContext, fallbackCode) else null
                val res = Arguments.createMap().apply {
                    putBoolean("checked", false)
                    putBoolean("updateAvailable", cachedExpiry?.hasPendingUpdate == true)
                    putBoolean("isRollback", cachedExpiry?.isRollback == true)
                    putBoolean("mandatoryExpired", cachedExpiry?.expired == true)
                    putInt("daysUntilMandatory", cachedExpiry?.daysRemaining ?: 14)
                    putBoolean("requiresManualDowngrade", false)
                    putString("currentVersion", fallbackVer)
                    putString("latestVersion", cachedExpiry?.targetVersion?.takeIf { it.isNotBlank() } ?: fallbackVer)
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
    fun getActiveDownloadStatus(promise: Promise) {
        try {
            val snap = UpdateDownloadService.currentSnapshot
            val map = Arguments.createMap().apply {
                putBoolean("active", snap.active)
                putString("stage", snap.stage)
                putInt("progress", snap.progress)
                putDouble("downloadedBytes", snap.downloadedBytes.toDouble())
                putDouble("totalBytes", snap.totalBytes.toDouble())
                putString("versionName", snap.versionName)
                putDouble("versionCode", snap.versionCode.toDouble())
                putBoolean("isRollback", snap.isRollback)
                putString("errorMessage", snap.errorMessage)
            }
            promise.resolve(map)
        } catch (_: Exception) {
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun downloadAndInstallUpdate(promise: Promise) {
        executor.execute {
            try {
                // If a background foreground download is ALREADY running, re-attach instead of restarting!
                if (UpdateDownloadService.isDownloading()) {
                    val live = UpdateDownloadService.currentSnapshot
                    emitDownloadSnapshot(live)
                    val res = Arguments.createMap().apply {
                        putBoolean("success", true)
                        putBoolean("startedInBackground", true)
                        putBoolean("needsInstallPermission", false)
                        putBoolean("requiresManualRollback", false)
                        putString(
                            "message",
                            "Download already in progress (${live.progress}%). Safe to switch tabs or close the app."
                        )
                    }
                    promise.resolve(res)
                    return@execute
                }

                val candidate = pendingCandidate
                if (candidate == null) {
                    resolveError(promise, "No verified update is ready. Tap Check for Updates first.")
                    return@execute
                }

                val installed = getInstalledPackageInfo()
                val installedCode = getLongVersionCodeCompat(installed)
                val expiry = computeExpiryStateStatic(reactContext, installedCode)
                val plan = BlockerEngine.getPlan(reactContext)
                val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
                val allowBypassFreeze = candidate.isRollback || candidate.mandatoryExpired || expiry.expired
                if (isLocked && plan != null && plan.freezeUpdatesWhileLocked && !allowBypassFreeze) {
                    resolveError(promise, "Updates are frozen until your locked plan ends.")
                    return@execute
                }

                // Fail closed if locked, rollback, or mandatory expiry and release has no SHA-256 checksum
                if ((isLocked || candidate.isRollback || candidate.mandatoryExpired || expiry.expired) && candidate.expectedSha256 == null) {
                    resolveError(promise, "This update cannot be installed because it is missing a verification checksum.")
                    return@execute
                }

                // Check install-unknown-apps permission for non-Device-Owner
                val isDeviceOwner = FocusBloomDeviceAdmin.isDeviceOwner(reactContext)
                if (!isDeviceOwner && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    !reactContext.packageManager.canRequestPackageInstalls()
                ) {
                    val res = Arguments.createMap().apply {
                        putBoolean("success", false)
                        putBoolean("startedInBackground", false)
                        putBoolean("needsInstallPermission", true)
                        putBoolean("requiresManualRollback", false)
                        putString("message", "Allow FocusBloom to install updates first, then tap Download & Install again.")
                    }
                    promise.resolve(res)
                    return@execute
                }

                if (candidate.requiresManualDowngrade) {
                    val res = Arguments.createMap().apply {
                        putBoolean("success", false)
                        putBoolean("startedInBackground", false)
                        putBoolean("needsInstallPermission", false)
                        putBoolean("requiresManualRollback", true)
                        putString(
                            "message",
                            "v${candidate.versionName} has a lower Android build code than your installed app. Publish via the Rollback Release workflow for 1-tap rollback."
                        )
                    }
                    promise.resolve(res)
                    return@execute
                }

                // Launch persistent foreground UpdateDownloadService so closing the app or switching tabs NEVER cancels download!
                val started = UpdateDownloadService.startDownload(
                    context = reactContext,
                    url = candidate.apkDownloadUrl,
                    versionName = candidate.versionName,
                    versionCode = candidate.versionCode ?: -1L,
                    expectedSize = candidate.apkSizeBytes,
                    expectedSha256 = candidate.expectedSha256,
                    isRollback = candidate.isRollback,
                    isMandatory = candidate.mandatoryExpired || expiry.expired,
                    autoLaunchIfForeground = true
                )
                if (!started) {
                    resolveError(promise, "Could not start background update download. Please try again.")
                    return@execute
                }

                val res = Arguments.createMap().apply {
                    putBoolean("success", true)
                    putBoolean("startedInBackground", true)
                    putBoolean("needsInstallPermission", false)
                    putBoolean("requiresManualRollback", false)
                    putString("message", "Downloading in background — safe to switch tabs or leave FocusBloom.")
                }
                promise.resolve(res)
            } catch (e: Exception) {
                BlockerEngine.revokeSelfUpdateWindow(reactContext)
                resolveError(promise, "Could not start the update right now. Please try again.")
            }
        }
    }

    private fun emitDownloadSnapshot(snap: UpdateDownloadService.DownloadSnapshot) {
        try {
            if (!reactContext.hasActiveReactInstance()) return
            val map = Arguments.createMap().apply {
                putBoolean("active", snap.active)
                putInt("progress", snap.progress)
                putDouble("downloadedBytes", snap.downloadedBytes.toDouble())
                putDouble("totalBytes", snap.totalBytes.toDouble())
                putString("stage", snap.stage)
                putString("versionName", snap.versionName)
                putDouble("versionCode", snap.versionCode.toDouble())
                putBoolean("isRollback", snap.isRollback)
                putString("errorMessage", snap.errorMessage)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("UpdateDownloadProgress", map)
        } catch (_: Exception) {
        }
    }

    // ─── Native Verification & Networking ──────────────────────────────

    private fun verifyDownloadedApk(apkFile: File, allowRollback: Boolean = false): Triple<Boolean, String, Long> {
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
        } ?: return Triple(false, "The downloaded update file could not be read.", -1L)

        if (archiveInfo.packageName != reactContext.packageName) {
            return Triple(false, "Update rejected: package identifier does not match FocusBloom.", -1L)
        }

        val installed = getInstalledPackageInfo()
        val installedCode = getLongVersionCodeCompat(installed)
        val archiveCode = getLongVersionCodeCompat(archiveInfo)
        if (allowRollback) {
            if (archiveCode == installedCode) {
                return Triple(false, "You already have this exact build installed.", archiveCode)
            }
        } else {
            if (archiveCode <= installedCode) {
                return Triple(false, "Update rejected: downgrades and duplicate versions are blocked.", archiveCode)
            }
        }

        val installedCerts = extractSigningCertSha256s(installed)
        val archiveCerts = extractSigningCertSha256s(archiveInfo)
        if (installedCerts.isEmpty() || archiveCerts.isEmpty() || installedCerts != archiveCerts) {
            return Triple(false, "Update rejected: signing certificate does not match your installed FocusBloom.", archiveCode)
        }

        return Triple(true, "Verified", archiveCode)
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
        return try {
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
            null
        } catch (_: Exception) {
            null
        }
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
