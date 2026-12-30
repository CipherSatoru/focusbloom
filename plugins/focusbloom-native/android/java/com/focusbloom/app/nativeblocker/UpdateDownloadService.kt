package com.focusbloom.app.nativeblocker

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.focusbloom.app.R
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * UpdateDownloadService — Persistent Foreground Service for FocusBloom APK downloads (`specialUse`).
 *
 * Guarantees:
 * 1. Decoupled from React Native / MainActivity lifecycle — switching tabs, leaving Settings,
 *    locking the screen, or closing the app NEVER stops or cancels the download.
 * 2. Resumable HTTP Range downloads (`206 Partial Content`) with automatic retry across transient
 *    Wi-Fi / mobile switches and strict HTTPS + GitHub host allowlist on every redirect hop.
 * 3. Single-flight deduplication — tapping Download again re-attaches to the live progress instead
 *    of deleting and restarting from 0%.
 * 4. Full native verification (SHA-256 + packageName + versionCode + matching signing certificate)
 *    and atomic staging into `focusbloom_auto_update_v1` ready prefs.
 * 5. Quiet notification hygiene — silent low-importance progress bar ONLY while downloading,
 *    auto-removed on completion, and posts a single silent "Tap to install" notice only if the
 *    download finishes while FocusBloom is in the background.
 */
class UpdateDownloadService : Service() {

    data class DownloadSnapshot(
        val active: Boolean = false,
        val stage: String = "idle", // "idle" | "downloading" | "verifying" | "installing" | "ready" | "error"
        val progress: Int = 0,
        val downloadedBytes: Long = 0L,
        val totalBytes: Long = 0L,
        val versionName: String = "",
        val versionCode: Long = 0L,
        val isRollback: Boolean = false,
        val errorMessage: String = ""
    )

    companion object {
        const val ACTION_START_DOWNLOAD = "com.focusbloom.app.UPDATE_START_DOWNLOAD"
        private const val EXTRA_URL = "url"
        private const val EXTRA_VERSION_NAME = "version_name"
        private const val EXTRA_VERSION_CODE = "version_code"
        private const val EXTRA_EXPECTED_SIZE = "expected_size"
        private const val EXTRA_EXPECTED_SHA256 = "expected_sha256"
        private const val EXTRA_IS_ROLLBACK = "is_rollback"
        private const val EXTRA_IS_MANDATORY = "is_mandatory"
        private const val EXTRA_AUTO_LAUNCH = "auto_launch"

        private const val PROGRESS_NOTIFICATION_ID = 4209
        private const val MAX_DOWNLOAD_RETRIES = 3

        private val downloadExecutor = Executors.newSingleThreadExecutor()
        private val downloadRunning = AtomicBoolean(false)

        @Volatile
        var currentSnapshot: DownloadSnapshot = DownloadSnapshot()
            private set

        @Volatile
        var progressListener: ((DownloadSnapshot) -> Unit)? = null

        fun isDownloading(): Boolean = downloadRunning.get()

        fun startDownload(
            context: Context,
            url: String,
            versionName: String,
            versionCode: Long,
            expectedSize: Long,
            expectedSha256: String?,
            isRollback: Boolean,
            isMandatory: Boolean,
            autoLaunchIfForeground: Boolean
        ): Boolean {
            if (!url.startsWith(AppUpdaterModule.EXPECTED_DOWNLOAD_PREFIX)) return false
            if (downloadRunning.get()) {
                // Already downloading — re-emit live snapshot so UI attaches immediately
                progressListener?.invoke(currentSnapshot)
                return true
            }

            val appCtx = context.applicationContext
            val intent = Intent(appCtx, UpdateDownloadService::class.java).apply {
                action = ACTION_START_DOWNLOAD
                putExtra(EXTRA_URL, url)
                putExtra(EXTRA_VERSION_NAME, versionName)
                putExtra(EXTRA_VERSION_CODE, versionCode)
                putExtra(EXTRA_EXPECTED_SIZE, expectedSize)
                putExtra(EXTRA_EXPECTED_SHA256, expectedSha256 ?: "")
                putExtra(EXTRA_IS_ROLLBACK, isRollback)
                putExtra(EXTRA_IS_MANDATORY, isMandatory)
                putExtra(EXTRA_AUTO_LAUNCH, autoLaunchIfForeground)
            }
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(intent)
                } else {
                    appCtx.startService(intent)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        private fun publishState(snapshot: DownloadSnapshot) {
            currentSnapshot = snapshot
            try {
                progressListener?.invoke(snapshot)
            } catch (_: Exception) {
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        AppUpdaterModule.ensureUpdateChannelQuiet(this)

        val versionName = intent?.getStringExtra(EXTRA_VERSION_NAME).orEmpty().ifBlank { "update" }
        val url = intent?.getStringExtra(EXTRA_URL).orEmpty()
        val versionCode = intent?.getLongExtra(EXTRA_VERSION_CODE, -1L) ?: -1L
        val expectedSize = intent?.getLongExtra(EXTRA_EXPECTED_SIZE, 0L) ?: 0L
        val expectedSha = intent?.getStringExtra(EXTRA_EXPECTED_SHA256).orEmpty().ifBlank { null }
        val isRollback = intent?.getBooleanExtra(EXTRA_IS_ROLLBACK, false) ?: false
        val isMandatory = intent?.getBooleanExtra(EXTRA_IS_MANDATORY, false) ?: false
        val autoLaunch = intent?.getBooleanExtra(EXTRA_AUTO_LAUNCH, true) ?: true

        // Always satisfy startForeground contract immediately on Android 8-15
        val initialNotif = buildProgressNotification(
            versionName = versionName,
            progress = currentSnapshot.progress,
            indeterminate = true,
            statusLine = "Preparing verified download…"
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(PROGRESS_NOTIFICATION_ID, initialNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(PROGRESS_NOTIFICATION_ID, initialNotif)
        }

        if (intent?.action != ACTION_START_DOWNLOAD || url.isBlank()) {
            if (!downloadRunning.get()) {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            return START_NOT_STICKY
        }

        if (!downloadRunning.compareAndSet(false, true)) {
            // Already running: keep existing worker alive and notify UI
            progressListener?.invoke(currentSnapshot)
            return START_NOT_STICKY
        }

        downloadExecutor.execute {
            runDownloadPipeline(
                url = url,
                versionName = versionName,
                versionCode = versionCode,
                expectedSize = expectedSize,
                expectedSha = expectedSha,
                isRollback = isRollback,
                isMandatory = isMandatory,
                autoLaunch = autoLaunch
            )
        }

        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun runDownloadPipeline(
        url: String,
        versionName: String,
        versionCode: Long,
        expectedSize: Long,
        expectedSha: String?,
        isRollback: Boolean,
        isMandatory: Boolean,
        autoLaunch: Boolean
    ) {
        val appCtx = applicationContext
        var wakeLock: PowerManager.WakeLock? = null
        try {
            try {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FocusBloom::UpdateDownload").apply {
                    acquire(10 * 60 * 1000L)
                }
            } catch (_: Exception) {
            }

            // Re-validate strict lock/freeze/checksum policy inside service
            val installed = AppUpdaterModule.getInstalledPackageInfoStatic(appCtx)
            val installedCode = AppUpdaterModule.getLongVersionCodeStatic(installed)
            val expiry = AppUpdaterModule.computeExpiryStateStatic(appCtx, installedCode)
            val plan = BlockerEngine.getPlan(appCtx)
            val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L
            val allowBypassFreeze = isRollback || isMandatory || expiry.expired
            if (isLocked && plan != null && plan.freezeUpdatesWhileLocked && !allowBypassFreeze) {
                failDownload(versionName, versionCode, isRollback, "Updates are frozen until your locked plan ends.")
                return
            }
            if ((isLocked || isRollback || isMandatory || expiry.expired) && expectedSha == null) {
                failDownload(versionName, versionCode, isRollback, "Update is missing a verification checksum.")
                return
            }

            val updatesDir = File(appCtx.cacheDir, "updates").apply { mkdirs() }
            val safeCodeTag = if (versionCode > 0L) versionCode.toString() else versionName.replace(Regex("[^0-9A-Za-z._-]"), "_")
            val stagedFile = File(updatesDir, "focusbloom-ready-$safeCodeTag.apk")
            val partFile = File(updatesDir, "focusbloom-download-$safeCodeTag.apk.part")

            // If a fully verified APK for this exact build is already staged, skip network download!
            val alreadyVerified = stagedFile.exists() && AppUpdaterModule.verifyApkArchiveStatic(
                ctx = appCtx,
                apkFile = stagedFile,
                installed = installed,
                expectedSha = expectedSha,
                allowRollback = isRollback
            ).first

            if (!alreadyVerified) {
                publishState(
                    DownloadSnapshot(
                        active = true,
                        stage = "downloading",
                        progress = 0,
                        downloadedBytes = partFile.takeIf { it.exists() }?.length() ?: 0L,
                        totalBytes = expectedSize,
                        versionName = versionName,
                        versionCode = versionCode,
                        isRollback = isRollback
                    )
                )

                var downloadedOk = false
                for (attempt in 1..MAX_DOWNLOAD_RETRIES) {
                    downloadedOk = downloadResumableStrict(
                        initialUrl = url,
                        partFile = partFile,
                        expectedSize = expectedSize,
                        versionName = versionName,
                        versionCode = versionCode,
                        isRollback = isRollback
                    )
                    if (downloadedOk) break
                    if (attempt < MAX_DOWNLOAD_RETRIES) {
                        try {
                            Thread.sleep(1500L * attempt)
                        } catch (_: InterruptedException) {
                            break
                        }
                    }
                }

                if (!downloadedOk || !partFile.exists() || partFile.length() == 0L) {
                    failDownload(
                        versionName,
                        versionCode,
                        isRollback,
                        "Download interrupted. Check your connection and tap to resume."
                    )
                    return
                }

                publishState(
                    DownloadSnapshot(
                        active = true,
                        stage = "verifying",
                        progress = 100,
                        downloadedBytes = partFile.length(),
                        totalBytes = partFile.length(),
                        versionName = versionName,
                        versionCode = versionCode,
                        isRollback = isRollback
                    )
                )
                updateProgressNotification(versionName, 100, true, "Verifying update security…")

                val verifyResult = AppUpdaterModule.verifyApkArchiveStatic(
                    ctx = appCtx,
                    apkFile = partFile,
                    installed = installed,
                    expectedSha = expectedSha,
                    allowRollback = isRollback
                )
                if (!verifyResult.first) {
                    partFile.delete()
                    failDownload(versionName, versionCode, isRollback, verifyResult.second)
                    return
                }

                val archiveCode = verifyResult.third
                if (archiveCode > 0L && archiveCode < installedCode) {
                    partFile.delete()
                    failDownload(
                        versionName,
                        versionCode,
                        isRollback,
                        "v$versionName has a lower build code ($archiveCode < $installedCode). Publish via Rollback Release workflow for 1-tap rollback."
                    )
                    return
                }

                if (stagedFile.exists()) stagedFile.delete()
                if (!partFile.renameTo(stagedFile)) {
                    partFile.copyTo(stagedFile, overwrite = true)
                    partFile.delete()
                }
            }

            // Persist verified ready APK so even if user closed the app, 1-tap install is ready!
            val finalCode = if (versionCode > 0L) versionCode else {
                AppUpdaterModule.verifyApkArchiveStatic(appCtx, stagedFile, installed, expectedSha, isRollback).third
            }
            AppUpdaterModule.saveReadyApkMetadataStatic(
                ctx = appCtx,
                stagedFile = stagedFile,
                versionCode = finalCode,
                versionName = versionName,
                expectedSha = expectedSha,
                isRollback = isRollback
            )

            // Re-check freeze policy in case user locked plan mid-download
            val freshPlan = BlockerEngine.getPlan(appCtx)
            val stillLocked = freshPlan != null && freshPlan.isLocked && freshPlan.remainingCommitmentMs > 0L
            val stillFrozen = stillLocked && freshPlan != null && freshPlan.freezeUpdatesWhileLocked && !isRollback && !isMandatory && !expiry.expired
            if (stillFrozen || (stillLocked && expectedSha == null)) {
                publishState(
                    DownloadSnapshot(
                        active = false,
                        stage = "ready",
                        progress = 100,
                        downloadedBytes = stagedFile.length(),
                        totalBytes = stagedFile.length(),
                        versionName = versionName,
                        versionCode = finalCode,
                        isRollback = isRollback
                    )
                )
                return
            }

            val isDeviceOwner = FocusBloomDeviceAdmin.isDeviceOwner(appCtx)
            val appInForeground = isAppInForeground(appCtx)

            if (isDeviceOwner) {
                publishState(
                    DownloadSnapshot(
                        active = false,
                        stage = "installing",
                        progress = 100,
                        downloadedBytes = stagedFile.length(),
                        totalBytes = stagedFile.length(),
                        versionName = versionName,
                        versionCode = finalCode,
                        isRollback = isRollback
                    )
                )
                BlockerEngine.grantSelfUpdateWindow(appCtx, 90_000L)
                AppUpdaterModule.commitPackageInstallerSilentStatic(appCtx, stagedFile)
                AppUpdaterModule.cancelUpdateReadyNotificationStatic(appCtx)
            } else if (autoLaunch && appInForeground && canRequestInstalls(appCtx)) {
                publishState(
                    DownloadSnapshot(
                        active = false,
                        stage = "installing",
                        progress = 100,
                        downloadedBytes = stagedFile.length(),
                        totalBytes = stagedFile.length(),
                        versionName = versionName,
                        versionCode = finalCode,
                        isRollback = isRollback
                    )
                )
                val launched = AppUpdaterModule.launchStandardApkInstallerStatic(appCtx, stagedFile)
                if (launched) {
                    AppUpdaterModule.cancelUpdateReadyNotificationStatic(appCtx)
                } else {
                    AppUpdaterModule.postUpdateReadyNotificationStatic(appCtx, versionName, isRollback)
                }
            } else {
                // Finished cleanly in background (or install permission not yet granted):
                // keep staged verified APK ready and post ONE quiet tap-to-install notification.
                publishState(
                    DownloadSnapshot(
                        active = false,
                        stage = "ready",
                        progress = 100,
                        downloadedBytes = stagedFile.length(),
                        totalBytes = stagedFile.length(),
                        versionName = versionName,
                        versionCode = finalCode,
                        isRollback = isRollback
                    )
                )
                AppUpdaterModule.postUpdateReadyNotificationStatic(appCtx, versionName, isRollback)
            }
        } catch (_: Exception) {
            failDownload(
                versionName,
                versionCode,
                isRollback,
                "Could not finish downloading the update right now. Tap to try again."
            )
        } finally {
            try {
                wakeLock?.let { if (it.isHeld) it.release() }
            } catch (_: Exception) {
            }
            downloadRunning.set(false)
            try {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } catch (_: Exception) {
            }
            stopSelf()
        }
    }

    private fun failDownload(versionName: String, versionCode: Long, isRollback: Boolean, msg: String) {
        publishState(
            DownloadSnapshot(
                active = false,
                stage = "error",
                progress = 0,
                downloadedBytes = 0L,
                totalBytes = 0L,
                versionName = versionName,
                versionCode = versionCode,
                isRollback = isRollback,
                errorMessage = msg
            )
        )
    }

    private fun downloadResumableStrict(
        initialUrl: String,
        partFile: File,
        expectedSize: Long,
        versionName: String,
        versionCode: Long,
        isRollback: Boolean
    ): Boolean {
        if (!initialUrl.startsWith(AppUpdaterModule.EXPECTED_DOWNLOAD_PREFIX)) return false
        var currentUrl = initialUrl
        var redirects = 0
        var existingBytes = if (partFile.exists()) partFile.length() else 0L
        if (expectedSize > 0L && existingBytes >= expectedSize) {
            // Possibly already complete on disk from a previous interrupted rename
            return true
        }

        while (redirects <= 5) {
            val parsed = URL(currentUrl)
            if (parsed.protocol != "https" ||
                !AppUpdaterModule.ALLOWED_REDIRECT_HOSTS.contains(parsed.host.lowercase(Locale.ROOT))
            ) {
                return false
            }

            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "FocusBloom-Android-Updater")
                if (existingBytes > 0L) {
                    setRequestProperty("Range", "bytes=$existingBytes-")
                }
            }

            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val location = conn.getHeaderField("Location") ?: return false
                    currentUrl = location
                    redirects++
                    continue
                }
                if (code == 416) {
                    // Range not satisfiable (stale partial file) -> restart clean
                    partFile.delete()
                    existingBytes = 0L
                    redirects++
                    continue
                }
                if (code != 200 && code != 206) return false

                val appendMode = (code == 206 && existingBytes > 0L)
                if (!appendMode) {
                    existingBytes = 0L
                }
                val contentLen = conn.contentLengthLong
                val totalBytes = when {
                    appendMode && contentLen > 0L -> existingBytes + contentLen
                    !appendMode && contentLen > 0L -> contentLen
                    expectedSize > 0L -> expectedSize
                    else -> 0L
                }

                var downloaded = existingBytes
                conn.inputStream.use { input ->
                    FileOutputStream(partFile, appendMode).use { output ->
                        val buf = ByteArray(32_768)
                        var lastEmittedPct = -1
                        var lastNotifPct = -5
                        while (true) {
                            val read = input.read(buf)
                            if (read == -1) break
                            output.write(buf, 0, read)
                            downloaded += read
                            val pct = if (totalBytes > 0L) {
                                ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                            } else {
                                0
                            }
                            if (pct != lastEmittedPct) {
                                lastEmittedPct = pct
                                publishState(
                                    DownloadSnapshot(
                                        active = true,
                                        stage = "downloading",
                                        progress = pct,
                                        downloadedBytes = downloaded,
                                        totalBytes = totalBytes,
                                        versionName = versionName,
                                        versionCode = versionCode,
                                        isRollback = isRollback
                                    )
                                )
                            }
                            if (pct - lastNotifPct >= 5) {
                                lastNotifPct = pct
                                updateProgressNotification(
                                    versionName = versionName,
                                    progress = pct,
                                    indeterminate = totalBytes <= 0L,
                                    statusLine = "Downloading update… $pct%"
                                )
                            }
                        }
                        output.flush()
                    }
                }
                return totalBytes <= 0L || downloaded >= totalBytes
            } catch (_: Exception) {
                return false
            } finally {
                conn.disconnect()
            }
        }
        return false
    }

    private fun buildProgressNotification(
        versionName: String,
        progress: Int,
        indeterminate: Boolean,
        statusLine: String
    ): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val pi = if (launchIntent != null) {
            PendingIntent.getActivity(
                this,
                PROGRESS_NOTIFICATION_ID,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        } else {
            null
        }
        return NotificationCompat.Builder(this, AppUpdaterModule.AUTO_UPDATE_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_focus_shield)
            .setContentTitle("FocusBloom v$versionName")
            .setContentText(statusLine)
            .setProgress(100, progress.coerceIn(0, 100), indeterminate)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pi)
            .build()
    }

    private fun updateProgressNotification(
        versionName: String,
        progress: Int,
        indeterminate: Boolean,
        statusLine: String
    ) {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(
                PROGRESS_NOTIFICATION_ID,
                buildProgressNotification(versionName, progress, indeterminate, statusLine)
            )
        } catch (_: Exception) {
        }
    }

    private fun isAppInForeground(ctx: Context): Boolean {
        return try {
            val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
            val procs = am.runningAppProcesses ?: return false
            procs.any {
                it.processName == ctx.packageName &&
                    it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun canRequestInstalls(ctx: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }
}
