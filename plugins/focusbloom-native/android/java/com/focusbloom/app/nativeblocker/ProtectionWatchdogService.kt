package com.focusbloom.app.nativeblocker

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.app.NotificationCompat
import com.focusbloom.app.R
import kotlin.math.max

/**
 * ProtectionWatchdogService — Direct-boot-aware foreground watchdog service (`specialUse`).
 *
 * Responsibilities:
 * - Maintains calm persistent notification showing active lock status.
 * - Periodically reconciles monotonic clock, UsageStatsManager.queryEvents (once unlocked),
 *   and Device Owner restriction sync/release.
 * - Listens to screen-off / user-present / time-set broadcasts.
 * - Schedules inexact `AlarmManager.setAndAllowWhileIdle` heartbeat & commitment-expiry check
 *   (Android 14–15 safe, never throws exact-alarm SecurityException).
 */
class ProtectionWatchdogService : Service() {

    companion object {
        private const val CHANNEL_ID = "focusbloom_shield_channel"
        private const val ALERT_CHANNEL_ID = "focusbloom_alert_channel"
        private const val NOTIFICATION_ID = 4101
        private const val ACCESSIBILITY_ALERT_ID = 4102
        private const val HEARTBEAT_INTERVAL_MS = 10_000L

        @Volatile
        var isRunning: Boolean = false
            private set

        fun ensureRunning(context: Context) {
            try {
                val intent = Intent(context.applicationContext, ProtectionWatchdogService::class.java)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(intent)
                } else {
                    context.applicationContext.startService(intent)
                }
            } catch (_: Exception) {
            }
        }

        fun scheduleFallbackHeartbeat(context: Context, delayMs: Long = 15 * 60 * 1000L) {
            try {
                val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
                val intent = Intent(context.applicationContext, FocusBloomBootReceiver::class.java).apply {
                    action = FocusBloomBootReceiver.ACTION_WATCHDOG_HEARTBEAT
                }
                val pi = PendingIntent.getBroadcast(
                    context.applicationContext,
                    4109,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val triggerAt = SystemClock.elapsedRealtime() + delayMs
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (_: Exception) {
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var receiverRegistered = false
    private var tickCounter = 0

    private val screenStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                Intent.ACTION_USER_PRESENT,
                Intent.ACTION_SCREEN_ON -> {
                    BlockerEngine.reconcileTimeAndRollover(context)
                    BlockerEngine.syncWithUsageEvents(context)
                    updateNotification()
                }
                Intent.ACTION_SCREEN_OFF -> {
                    BlockerEngine.reconcileTimeAndRollover(context)
                }
            }
        }
    }

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            try {
                tickCounter++
                BlockerEngine.reconcileTimeAndRollover(this@ProtectionWatchdogService)
                BlockerEngine.syncWithUsageEvents(this@ProtectionWatchdogService)
                StudentAlarmEngine.checkAndTriggerStudyPingIfDue(this@ProtectionWatchdogService)
                checkAccessibilityHealth()
                updateNotification()

                // Periodically refresh online social domain list & check for automatic app updates
                if (tickCounter == 2 || tickCounter % 360 == 0) {
                    SocialDomainSyncManager.syncIfStaleAsync(this@ProtectionWatchdogService)
                    AppUpdaterModule.checkAndPrepareAutoUpdateAsync(this@ProtectionWatchdogService)
                }

                val plan = BlockerEngine.getPlan(this@ProtectionWatchdogService)
                if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L) {
                    FocusBloomDeviceAdmin.syncRestrictions(this@ProtectionWatchdogService, plan)
                    val nextWake = minOf(plan.remainingCommitmentMs + 5_000L, 15 * 60 * 1000L)
                    scheduleFallbackHeartbeat(this@ProtectionWatchdogService, max(60_000L, nextWake))
                }
            } catch (_: Exception) {
            }
            handler.postDelayed(this, HEARTBEAT_INTERVAL_MS)
        }
    }

    private val packageAddedReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != Intent.ACTION_PACKAGE_ADDED) return
            val addedPkg = intent.data?.schemeSpecificPart ?: return
            val plan = BlockerEngine.getPlan(context) ?: return
            if (plan.isLocked && plan.blockAllSocial) {
                val label = try {
                    val ai = context.packageManager.getApplicationInfo(addedPkg, 0)
                    context.packageManager.getApplicationLabel(ai)?.toString()
                } catch (_: Exception) {
                    null
                }
                if (SocialCatalog.matchesSocialHeuristic(addedPkg, label)) {
                    FocusBloomDeviceAdmin.suspendPackageIfOwner(context, addedPkg)
                }
            }
        }
    }

    private var packageReceiverRegistered = false

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        BlockerEngine.init(this)
        createChannels()
        startAsForeground()

        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        val pkgFilter = IntentFilter(Intent.ACTION_PACKAGE_ADDED).apply {
            addDataScheme("package")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(screenStateReceiver, filter, RECEIVER_NOT_EXPORTED)
            registerReceiver(packageAddedReceiver, pkgFilter, RECEIVER_EXPORTED)
        } else {
            registerReceiver(screenStateReceiver, filter)
            registerReceiver(packageAddedReceiver, pkgFilter)
        }
        receiverRegistered = true
        packageReceiverRegistered = true

        handler.post(heartbeatRunnable)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        isRunning = true
        startAsForeground()
        updateNotification()
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (BlockerEngine.isPlanActivelyLocked(this)) {
            scheduleFallbackHeartbeat(this, 3_000L)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isRunning = false
        handler.removeCallbacks(heartbeatRunnable)
        if (receiverRegistered) {
            try {
                unregisterReceiver(screenStateReceiver)
            } catch (_: Exception) {
            }
            receiverRegistered = false
        }
        if (packageReceiverRegistered) {
            try {
                unregisterReceiver(packageAddedReceiver)
            } catch (_: Exception) {
            }
            packageReceiverRegistered = false
        }
        if (BlockerEngine.isPlanActivelyLocked(this)) {
            scheduleFallbackHeartbeat(this, 5_000L)
        }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val shieldChannel = NotificationChannel(
                CHANNEL_ID,
                "FocusBloom Shield",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows active FocusBloom protection and daily commitment status."
                setShowBadge(false)
            }
            val alertChannel = NotificationChannel(
                ALERT_CHANNEL_ID,
                "Shield Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alerts if Focus Shield permission is turned off during an active plan."
            }
            nm.createNotificationChannel(shieldChannel)
            nm.createNotificationChannel(alertChannel)
        }
    }

    private fun startAsForeground() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(): Notification {
        val plan = BlockerEngine.getPlan(this)
        val focus = BlockerEngine.getActiveFocusSession(this)
        val contentText = when {
            focus != null -> {
                val mins = max(1, ((focus.endElapsedMs - SystemClock.elapsedRealtime()) / 60_000L).toInt() + 1)
                "Focus Session active · $mins min remaining"
            }
            plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L -> {
                val days = max(1, ((plan.remainingCommitmentMs + 86_400_000L - 1) / 86_400_000L).toInt())
                "Strict plan locked · $days day${if (days == 1) "" else "s"} remaining"
            }
            else -> "Focus Shield standing by"
        }

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pendingIntent = if (launchIntent != null) {
            PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        } else {
            null
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_focus_shield)
            .setContentTitle("FocusBloom")
            .setContentText(contentText)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun updateNotification() {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(NOTIFICATION_ID, buildNotification())
        } catch (_: Exception) {
        }
    }

    private fun checkAccessibilityHealth() {
        if (!BlockerEngine.isPlanActivelyLocked(this)) return
        val enabled = try {
            val services = Settings.Secure.getString(
                contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: ""
            services.contains(packageName)
        } catch (_: Exception) {
            false
        }

        val nm = getSystemService(NotificationManager::class.java)
        if (!enabled) {
            val settingsIntent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val pi = PendingIntent.getActivity(
                this,
                4103,
                settingsIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val alert = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_focus_shield)
                .setContentTitle("Focus Shield needs attention")
                .setContentText("Focus Shield was turned off. Tap to re-enable protection.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build()
            nm.notify(ACCESSIBILITY_ALERT_ID, alert)
        } else {
            nm.cancel(ACCESSIBILITY_ALERT_ID)
        }
    }
}
