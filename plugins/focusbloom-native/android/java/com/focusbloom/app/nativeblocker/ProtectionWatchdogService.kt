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
        internal const val CHANNEL_ID = "focusbloom_shield_quiet_v2"
        private const val LEGACY_CHANNEL_ID = "focusbloom_shield_channel"
        private const val ALERT_CHANNEL_ID = "focusbloom_critical_alerts_v2"
        private const val LEGACY_ALERT_CHANNEL_ID = "focusbloom_alert_channel"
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
    private var lastFallbackForegroundPkg: String? = null
    private var lastFallbackForegroundClass: String? = null
    private var lastFallbackEventTs: Long = 0L
    private var lastFallbackOverlayMs: Long = 0L
    private var lastNotificationContent: String = ""
    private var lastAccessibilityAlertTitle: String? = null

    private val fallbackEnforceRunnable = object : Runnable {
        override fun run() {
            try {
                // Only run fallback polling when AccessibilityService is unbound/paused
                // (e.g. immediately after user force-stops and reopens FocusBloom!)
                if (AppBlockerService.instance == null) {
                    runUsageStatsFallbackEnforcement()
                } else {
                    lastFallbackForegroundPkg = null
                    lastFallbackForegroundClass = null
                    lastFallbackEventTs = 0L
                }
            } catch (_: Exception) {
            }
            handler.postDelayed(this, 1000L)
        }
    }

    private fun runUsageStatsFallbackEnforcement() {
        if (!BlockerEngine.isUserUnlocked(this)) return
        val plan = BlockerEngine.getPlan(this)
        val focus = BlockerEngine.getActiveFocusSession(this)
        if (plan == null && focus == null) return

        val pm = getSystemService(POWER_SERVICE) as? android.os.PowerManager
        val km = getSystemService(KEYGUARD_SERVICE) as? android.app.KeyguardManager
        if (pm?.isInteractive == false || km?.isKeyguardLocked == true) return

        val topPkg = detectCurrentForegroundPackage() ?: return
        if (topPkg == packageName || SocialCatalog.isEssentialPackage(topPkg)) return

        // Keep ticking daily allowance accurately (1s per 1000ms poll) even while Accessibility is unbound
        BlockerEngine.tickVisiblePackages(this, setOf(topPkg), 1)
        val decision = BlockerEngine.evaluatePackageBlock(this, topPkg)
        if (decision.blocked) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastFallbackOverlayMs < 900L) return
            lastFallbackOverlayMs = now
            BlockerEngine.recordBlockedAttempt(this, topPkg)
            FocusBloomNotificationListener.sweepBlockedNow(this)
            sendUserHome()
            BlockOverlayManager.show(
                context = this,
                title = decision.displayTitle,
                message = decision.detailMessage,
                subtitleBadge = if (decision.reason == "focus_session") "Focus Session" else "Background Shield",
                isTamperAlert = decision.reason == "clock_tamper",
                onReturnHome = { sendUserHome() }
            )
        }
    }

    private fun sendUserHome() {
        try {
            val home = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(home)
        } catch (_: Exception) {
        }
    }

    private fun detectCurrentForegroundPackage(): String? {
        return try {
            val usm = getSystemService(Context.USAGE_STATS_SERVICE) as? android.app.usage.UsageStatsManager
                ?: return lastFallbackForegroundPkg
            val now = System.currentTimeMillis()
            // Recover immediately if user rolled wall-clock backward while Accessibility was unbound
            if (lastFallbackEventTs > now + 2_000L) {
                lastFallbackEventTs = 0L
                lastFallbackForegroundPkg = null
                lastFallbackForegroundClass = null
            }
            // Use 60-minute lookback on cold start so already-open apps are caught immediately
            val windowStart = if (lastFallbackEventTs > 0L) {
                max(now - 60 * 60_000L, lastFallbackEventTs)
            } else {
                now - 60 * 60_000L
            }
            val events = usm.queryEvents(windowStart, now) ?: return lastFallbackForegroundPkg
            val event = android.app.usage.UsageEvents.Event()
            val isApi29Plus = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            var currentPkg = lastFallbackForegroundPkg
            var currentCls = lastFallbackForegroundClass
            var highestTs = lastFallbackEventTs

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                if (event.timeStamp <= lastFallbackEventTs) continue
                val pkg = event.packageName ?: continue
                val evtCls = event.className
                val isResumed = if (isApi29Plus) {
                    event.eventType == android.app.usage.UsageEvents.Event.ACTIVITY_RESUMED
                } else {
                    @Suppress("DEPRECATION")
                    event.eventType == android.app.usage.UsageEvents.Event.MOVE_TO_FOREGROUND
                }
                // Strictly use ACTIVITY_PAUSED (never ACTIVITY_STOPPED) and verify className so
                // intra-app transitions (SplashActivity -> MainActivity) never clear the active app!
                val isPaused = if (isApi29Plus) {
                    event.eventType == android.app.usage.UsageEvents.Event.ACTIVITY_PAUSED
                } else {
                    @Suppress("DEPRECATION")
                    event.eventType == android.app.usage.UsageEvents.Event.MOVE_TO_BACKGROUND
                }
                if (isResumed) {
                    currentPkg = pkg
                    currentCls = evtCls
                    if (event.timeStamp > highestTs) highestTs = event.timeStamp
                } else if (isPaused) {
                    val sameActivity = evtCls.isNullOrEmpty() || currentCls.isNullOrEmpty() || evtCls == currentCls
                    if (pkg == currentPkg && sameActivity) {
                        currentPkg = null
                        currentCls = null
                    }
                    if (event.timeStamp > highestTs) highestTs = event.timeStamp
                }
            }

            lastFallbackForegroundPkg = currentPkg
            lastFallbackForegroundClass = currentCls
            lastFallbackEventTs = highestTs
            currentPkg
        } catch (_: Exception) {
            lastFallbackForegroundPkg
        }
    }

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
                updateNotificationIfChanged()

                // Periodically refresh online social domain list & check for automatic app updates
                if (tickCounter == 2 || tickCounter % 360 == 0) {
                    SocialDomainSyncManager.syncIfStaleAsync(this@ProtectionWatchdogService)
                    AppUpdaterModule.checkAndPrepareAutoUpdateAsync(this@ProtectionWatchdogService)
                }

                val plan = BlockerEngine.getPlan(this@ProtectionWatchdogService)
                val focus = BlockerEngine.getActiveFocusSession(this@ProtectionWatchdogService)
                val hasAnyActiveGuard = (plan != null && (plan.isLocked || plan.blockAllSocial || plan.rules.isNotEmpty() || plan.customBlockedDomains.isNotEmpty())) ||
                    focus != null ||
                    StudentAlarmEngine.isAnyAlarmRinging(this@ProtectionWatchdogService)

                if (!hasAnyActiveGuard && tickCounter >= 2) {
                    // Nothing active to guard — stop foreground service cleanly so notification shade stays spotless
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return
                }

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
            val action = intent.action ?: return
            val pkg = intent.data?.schemeSpecificPart ?: return
            val replacing = intent.getBooleanExtra(Intent.EXTRA_REPLACING, false)
            when (action) {
                Intent.ACTION_PACKAGE_REMOVED,
                Intent.ACTION_PACKAGE_FULLY_REMOVED -> {
                    BlockerEngine.onPackageRemoved(context, pkg, replacing)
                }
                Intent.ACTION_PACKAGE_ADDED,
                Intent.ACTION_PACKAGE_REPLACED -> {
                    BlockerEngine.onPackageAdded(context, pkg, replacing)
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
        val pkgFilter = IntentFilter().apply {
            addAction(Intent.ACTION_PACKAGE_ADDED)
            addAction(Intent.ACTION_PACKAGE_REMOVED)
            addAction(Intent.ACTION_PACKAGE_FULLY_REMOVED)
            addAction(Intent.ACTION_PACKAGE_REPLACED)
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
        handler.postDelayed(fallbackEnforceRunnable, 1200L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        isRunning = true
        startAsForeground()
        updateNotification()
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (BlockerEngine.isStrictProtectionActive(this)) {
            scheduleFallbackHeartbeat(this, 3_000L)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isRunning = false
        handler.removeCallbacks(heartbeatRunnable)
        handler.removeCallbacks(fallbackEnforceRunnable)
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
        if (BlockerEngine.isStrictProtectionActive(this)) {
            scheduleFallbackHeartbeat(this, 5_000L)
        }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            // Remove older louder channels so upgrading devices immediately declutter the status bar
            try {
                nm.deleteNotificationChannel(LEGACY_CHANNEL_ID)
                nm.deleteNotificationChannel(LEGACY_ALERT_CHANNEL_ID)
            } catch (_: Exception) {
            }
            val shieldChannel = NotificationChannel(
                CHANNEL_ID,
                "Background Protection (Silent)",
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                description = "Minimized silent indicator required by Android while FocusBloom guards your plan."
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            val alertChannel = NotificationChannel(
                ALERT_CHANNEL_ID,
                "Critical Shield Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Only appears if Focus Shield is disabled during an active locked plan."
            }
            nm.createNotificationChannel(shieldChannel)
            nm.createNotificationChannel(alertChannel)
        }
    }

    private fun startAsForeground() {
        val (notification, text) = buildNotificationWithText()
        lastNotificationContent = text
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

    private fun buildNotificationWithText(): Pair<Notification, String> {
        val plan = BlockerEngine.getPlan(this)
        val focus = BlockerEngine.getActiveFocusSession(this)
        val contentText = when {
            focus != null -> {
                val mins = max(1, ((focus.endElapsedMs - SystemClock.elapsedRealtime()) / 60_000L).toInt() + 1)
                "Focus Session · $mins min left"
            }
            plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L -> {
                val days = max(1, ((plan.remainingCommitmentMs + 86_400_000L - 1) / 86_400_000L).toInt())
                "Plan locked · $days day${if (days == 1) "" else "s"} left"
            }
            else -> "Focus Shield active"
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

        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_focus_shield)
            .setContentTitle("FocusBloom")
            .setContentText(contentText)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setLocalOnly(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(pendingIntent)
            .build()
        return Pair(notification, contentText)
    }

    private fun updateNotification() = updateNotificationIfChanged()

    private fun updateNotificationIfChanged() {
        try {
            val (notification, text) = buildNotificationWithText()
            if (text == lastNotificationContent) return
            lastNotificationContent = text
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(NOTIFICATION_ID, notification)
        } catch (_: Exception) {
        }
    }

    private fun checkAccessibilityHealth() {
        val nm = getSystemService(NotificationManager::class.java)
        if (!BlockerEngine.isStrictProtectionActive(this)) {
            if (lastAccessibilityAlertTitle != null) {
                nm.cancel(ACCESSIBILITY_ALERT_ID)
                lastAccessibilityAlertTitle = null
            }
            return
        }
        val settingEnabled = try {
            val services = Settings.Secure.getString(
                contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: ""
            services.contains(packageName) && services.contains("AppBlockerService")
        } catch (_: Exception) {
            false
        }
        val isBound = AppBlockerService.instance != null

        if (!settingEnabled || !isBound) {
            val title = if (settingEnabled && !isBound) {
                "Focus Shield paused by Android"
            } else {
                "Focus Shield needs attention"
            }
            // Only notify ONCE per incident instead of re-posting every 10 seconds
            if (lastAccessibilityAlertTitle == title) return
            lastAccessibilityAlertTitle = title

            val settingsIntent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val pi = PendingIntent.getActivity(
                this,
                4103,
                settingsIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val text = if (settingEnabled && !isBound) {
                "Background Shield is still blocking restricted apps. Tap to toggle FocusBloom Shield OFF and ON to restore instant guard."
            } else {
                "Focus Shield was turned off. Tap to re-enable instant protection."
            }
            val alert = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_focus_shield)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build()
            nm.notify(ACCESSIBILITY_ALERT_ID, alert)
        } else {
            if (lastAccessibilityAlertTitle != null) {
                nm.cancel(ACCESSIBILITY_ALERT_ID)
                lastAccessibilityAlertTitle = null
            }
        }
    }
}
