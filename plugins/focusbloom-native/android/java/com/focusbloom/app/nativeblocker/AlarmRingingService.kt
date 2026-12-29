package com.focusbloom.app.nativeblocker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import com.focusbloom.app.R
import kotlin.math.ceil
import kotlin.math.min

/**
 * AlarmRingingService — Direct-Boot-Aware Unstoppable Student Alarm Service (`mediaPlayback`).
 *
 * Anti-Bypass Guarantees:
 * 1. Uses `AudioAttributes.USAGE_ALARM` (plays even on Silent / Vibrate / Do Not Disturb).
 * 2. Escalates `STREAM_ALARM` volume step-by-step every 8 seconds up to 100% max volume!
 * 3. Re-asserts current required alarm volume every 1.5s so pressing hardware Volume Down
 *    cannot mute the alarm.
 * 4. For Study Presence Check-In pings, plays a gentle chime during the 60s grace window,
 *    then automatically escalates into the full study reminder alarm if ignored!
 * 5. Persists across phone power-off / reboot via `StudentAlarmEngine` Device-Protected Storage
 *    and immediately resumes ringing on `LOCKED_BOOT_COMPLETED` / `BOOT_COMPLETED`.
 */
class AlarmRingingService : Service() {

    companion object {
        private const val CHANNEL_ID = "focusbloom_alarm_ringing_v2"
        private const val NOTIFICATION_ID = 4201
        const val ACTION_START = "com.focusbloom.app.ALARM_START"
        const val ACTION_STOP = "com.focusbloom.app.ALARM_STOP"

        @Volatile
        var isRunning: Boolean = false
            private set

        fun startRinging(context: Context) {
            try {
                val intent = Intent(context.applicationContext, AlarmRingingService::class.java).apply {
                    action = ACTION_START
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(intent)
                } else {
                    context.applicationContext.startService(intent)
                }
            } catch (_: Exception) {
            }
        }

        fun stopRinging(context: Context) {
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, AlarmRingingService::class.java).apply {
                action = ACTION_STOP
            }
            if (isRunning) {
                try {
                    appCtx.startService(intent)
                    return
                } catch (_: Exception) {
                }
            }
            try {
                appCtx.stopService(Intent(appCtx, AlarmRingingService::class.java))
            } catch (_: Exception) {
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var mediaPlayer: MediaPlayer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var currentVolumeFraction: Float = 0.45f
    private var alarmSoundStarted: Boolean = false
    private var ticksSinceSoundStarted: Int = 0

    private val escalationTickRunnable = object : Runnable {
        override fun run() {
            val state = StudentAlarmEngine.getRingingState(this@AlarmRingingService)
            if (state == null) {
                stopSelfCleanly()
                return
            }

            val nowElapsed = SystemClock.elapsedRealtime()
            val sameBoot = state.bootCount == BlockerEngine.getBootCount(this@AlarmRingingService)
            val inStudyGraceWindow = state.kind == "study_ping" && sameBoot && nowElapsed < state.graceEndElapsedMs

            if (!inStudyGraceWindow) {
                if (!alarmSoundStarted) {
                    currentVolumeFraction = (state.startVolumePercent / 100f).coerceIn(0.35f, 1.0f)
                    startAlarmAudioAndVibration()
                    alarmSoundStarted = true
                    ticksSinceSoundStarted = 0
                } else {
                    ticksSinceSoundStarted++
                    // Every ~7.5 seconds (5 ticks * 1.5s), escalate volume +10% up to 100%!
                    if (state.escalatingVolume && ticksSinceSoundStarted % 5 == 0) {
                        currentVolumeFraction = min(1.0f, currentVolumeFraction + 0.10f)
                    }
                    enforceMinimumAlarmVolume()
                }
            } else {
                // During 60s study-ping grace window: gentle pulse vibration every ~6s
                if (ticksSinceSoundStarted % 4 == 0) {
                    vibrateOnce(250L)
                }
                ticksSinceSoundStarted++
            }

            handler.postDelayed(this, 1500L)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createChannel()
        val state = StudentAlarmEngine.getRingingState(this)
        val notification = buildFullScreenNotification(state)

        // Always satisfy startForeground contract when started via startForegroundService (M1)
        if (!isRunning || intent?.action == ACTION_START) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }

        if (intent?.action == ACTION_STOP || state == null) {
            stopSelfCleanly()
            return START_NOT_STICKY
        }

        isRunning = true
        acquireWakeLock()
        launchAlarmScreenIfUnlocked()

        handler.removeCallbacks(escalationTickRunnable)
        handler.post(escalationTickRunnable)

        return START_STICKY
    }

    override fun onDestroy() {
        stopAudioAndVibration()
        releaseWakeLock()
        handler.removeCallbacks(escalationTickRunnable)
        isRunning = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun stopSelfCleanly() {
        handler.removeCallbacks(escalationTickRunnable)
        stopAudioAndVibration()
        releaseWakeLock()
        isRunning = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Wake-Up & Study Alarms",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Active wake-up missions and study check-in reminders."
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setBypassDnd(true)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildAlarmUiIntent(): Intent {
        // Deep-link directly into FocusBloom's alarm mission screen!
        return Intent(Intent.ACTION_VIEW, Uri.parse("focusbloom://alarm-ring")).apply {
            setPackage(packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
    }

    private fun buildFullScreenNotification(state: StudentAlarmEngine.RingingState?): Notification {
        val uiIntent = buildAlarmUiIntent()
        val fullScreenPi = PendingIntent.getActivity(
            this,
            4202,
            uiIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = state?.label ?: "FocusBloom Alarm"
        val body = when (state?.kind) {
            "study_ping" -> "Tap now and enter your check-in code before the study alarm escalates."
            else -> "Complete your wake-up mission to turn off the alarm."
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_focus_shield)
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(fullScreenPi)
            .setFullScreenIntent(fullScreenPi, true)
            .build()
    }

    private fun launchAlarmScreenIfUnlocked() {
        try {
            startActivity(buildAlarmUiIntent())
        } catch (_: Exception) {
        }
    }

    private fun startAlarmAudioAndVibration() {
        enforceMinimumAlarmVolume()
        try {
            val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

            val mp = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                setDataSource(this@AlarmRingingService, alarmUri)
                isLooping = true
                prepare()
                start()
            }
            mediaPlayer = mp
        } catch (_: Exception) {
        }

        startContinuousVibration()
    }

    private fun enforceMinimumAlarmVolume() {
        try {
            val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val maxVol = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            if (maxVol <= 0) return
            val targetVol = ceil(maxVol * currentVolumeFraction).toInt().coerceIn(1, maxVol)
            val currentVol = audio.getStreamVolume(AudioManager.STREAM_ALARM)
            if (currentVol < targetVol) {
                audio.setStreamVolume(AudioManager.STREAM_ALARM, targetVol, 0)
            }
        } catch (_: Exception) {
        }
    }

    private fun getVibratorCompat(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun vibrateOnce(ms: Long) {
        try {
            val v = getVibratorCompat() ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                v.vibrate(ms)
            }
        } catch (_: Exception) {
        }
    }

    private fun startContinuousVibration() {
        try {
            val v = getVibratorCompat() ?: return
            val pattern = longArrayOf(0, 600, 400, 600, 800)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createWaveform(pattern, 0))
            } else {
                @Suppress("DEPRECATION")
                v.vibrate(pattern, 0)
            }
        } catch (_: Exception) {
        }
    }

    private fun stopAudioAndVibration() {
        alarmSoundStarted = false
        try {
            mediaPlayer?.stop()
            mediaPlayer?.release()
        } catch (_: Exception) {
        }
        mediaPlayer = null
        try {
            getVibratorCompat()?.cancel()
        } catch (_: Exception) {
        }
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FocusBloom::AlarmWakeLock").apply {
                    acquire(15 * 60 * 1000L)
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) {
        }
        wakeLock = null
    }
}
