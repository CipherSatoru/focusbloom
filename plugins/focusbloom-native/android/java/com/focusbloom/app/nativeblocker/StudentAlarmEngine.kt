package com.focusbloom.app.nativeblocker

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom
import java.util.Calendar
import java.util.Locale

/**
 * StudentAlarmEngine — Persistent Direct-Boot-Safe Engine for:
 * 1. Unstoppable Student Wake-Up Alarms (strictly enforced Math / Typing / QR-Barcode missions,
 *    escalating volume, survives power-off/reboot until mission dismissal).
 * 2. Study Mode Periodic Presence Check-In ("Stay Awake Captcha Ping") with 60s grace window.
 * 3. Bedtime Wind-Down Lock & Morning Routine Lock.
 *
 * Concurrency guarantee (Zero Deadlock):
 * - NEVER acquires `BlockerEngine.lock` while holding `StudentAlarmEngine.lock`.
 * - Any BlockerEngine values needed (`isPlanLocked`, `logicalDayKey`, `bootCount`, `activeFocus`,
 *   `trustedUtcMs`, `tzOffsetMs`) are ALWAYS read BEFORE entering `synchronized(lock)`.
 */
object StudentAlarmEngine {

    private const val PREFS_NAME = "focusbloom_student_alarms_v2"
    private const val DAY_MS = 86_400_000L
    private val lock = Any()
    private val rng = SecureRandom()
    private val CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

    data class AlarmItem(
        val id: String,
        val hour: Int,
        val minute: Int,
        val daysOfWeek: Set<Int>,
        val label: String,
        val enabled: Boolean,
        val missionType: String, // "math" | "typing" | "qr"
        val mathDifficulty: String, // "easy" | "medium" | "hard"
        val mathCount: Int,
        val typingPhrase: String,
        val qrTargetValue: String,
        val qrTargetLabel: String,
        val escalatingVolume: Boolean,
        val startVolumePercent: Int
    )

    data class RingingState(
        val alarmId: String,
        val kind: String, // "wake_alarm" | "study_ping"
        val label: String,
        val missionType: String, // "math" | "typing" | "qr" | "captcha"
        val mathDifficulty: String,
        val mathCount: Int,
        val typingPhrase: String,
        val qrTargetValue: String,
        val qrTargetLabel: String,
        val captchaCode: String,
        val escalatingVolume: Boolean,
        val startVolumePercent: Int,
        val startedAtMs: Long,
        val graceEndElapsedMs: Long,
        val bootCount: Int,
        val isTest: Boolean,
        val startedElapsedMs: Long = 0L,
        val startedTrustedUtcMs: Long = 0L
    )

    data class StudentRoutines(
        val bedtimeEnabled: Boolean,
        val bedtimeStartMin: Int,
        val bedtimeEndMin: Int,
        val morningLockEnabled: Boolean,
        val morningUnlockedLogicalDay: String
    )

    private fun getPrefs(context: Context): SharedPreferences {
        val deviceCtx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            context.applicationContext.createDeviceProtectedStorageContext()
        } else {
            context.applicationContext
        }
        return deviceCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    // ─── Student Routines (Deadlock-Free + Tamper-Proof Time) ──────────

    fun getRoutines(context: Context): StudentRoutines {
        synchronized(lock) {
            return readRoutinesLocked(getPrefs(context))
        }
    }

    private fun readRoutinesLocked(prefs: SharedPreferences): StudentRoutines {
        return StudentRoutines(
            bedtimeEnabled = prefs.getBoolean("bedtime_enabled", false),
            bedtimeStartMin = prefs.getInt("bedtime_start_min", 23 * 60),
            bedtimeEndMin = prefs.getInt("bedtime_end_min", 6 * 60 + 30),
            morningLockEnabled = prefs.getBoolean("morning_lock_enabled", false),
            morningUnlockedLogicalDay = prefs.getString("morning_unlocked_day", "") ?: ""
        )
    }

    fun saveRoutines(
        context: Context,
        bedtimeEnabled: Boolean,
        bedtimeStartMin: Int,
        bedtimeEndMin: Int,
        morningLockEnabled: Boolean
    ): Pair<Boolean, String> {
        // Read BlockerEngine state BEFORE entering StudentAlarmEngine.lock (prevents AB-BA deadlock!)
        val isLocked = BlockerEngine.isPlanActivelyLocked(context)
        val safeStart = bedtimeStartMin.coerceIn(0, 1439)
        val safeEnd = bedtimeEndMin.coerceIn(0, 1439)

        synchronized(lock) {
            val prefs = getPrefs(context)
            val existing = readRoutinesLocked(prefs)
            if (isLocked && existing.bedtimeEnabled) {
                if (!bedtimeEnabled) {
                    return Pair(false, "Cannot turn off Bedtime Lock while your plan is locked.")
                }
                // B4: Lock bedtime schedule window against shrinking/moving while strict plan is locked
                if (safeStart != existing.bedtimeStartMin || safeEnd != existing.bedtimeEndMin) {
                    return Pair(false, "Cannot change Bedtime Lock hours while your strict plan is locked.")
                }
            }
            if (isLocked && existing.morningLockEnabled && !morningLockEnabled) {
                return Pair(false, "Cannot turn off Morning Routine Lock while your plan is locked.")
            }
            prefs.edit()
                .putBoolean("bedtime_enabled", bedtimeEnabled)
                .putInt("bedtime_start_min", safeStart)
                .putInt("bedtime_end_min", safeEnd)
                .putBoolean("morning_lock_enabled", morningLockEnabled)
                .apply()
            return Pair(true, "Student routines updated.")
        }
    }

    fun markMorningRoutineComplete(context: Context, logicalDayKey: String) {
        synchronized(lock) {
            getPrefs(context).edit().putString("morning_unlocked_day", logicalDayKey).apply()
        }
    }

    /**
     * Evaluates bedtime strictly using BlockerEngine's trusted UTC + anchored timezone offset (B4).
     */
    fun isBedtimeActiveAt(context: Context, trustedUtcMs: Long, anchoredTzOffsetMs: Long): Boolean {
        val r = getRoutines(context)
        if (!r.bedtimeEnabled) return false
        val localMs = trustedUtcMs + anchoredTzOffsetMs
        val msInDay = ((localMs % DAY_MS) + DAY_MS) % DAY_MS
        val nowMin = (msInDay / 60_000L).toInt()
        return if (r.bedtimeStartMin <= r.bedtimeEndMin) {
            nowMin in r.bedtimeStartMin until r.bedtimeEndMin
        } else {
            nowMin >= r.bedtimeStartMin || nowMin < r.bedtimeEndMin
        }
    }

    fun isMorningLockActiveForDay(context: Context, logicalDayKey: String): Boolean {
        val r = getRoutines(context)
        if (!r.morningLockEnabled) return false
        return r.morningUnlockedLogicalDay != logicalDayKey
    }

    // ─── Alarms CRUD & Scheduling ──────────────────────────────────────

    fun getAlarms(context: Context): List<AlarmItem> {
        synchronized(lock) {
            return readAlarmsLocked(getPrefs(context))
        }
    }

    fun getAlarmsJson(context: Context): String {
        synchronized(lock) {
            return getPrefs(context).getString("alarms_json", "[]") ?: "[]"
        }
    }

    fun upsertAlarm(context: Context, alarmJson: String): Boolean {
        val ok = synchronized(lock) {
            val prefs = getPrefs(context)
            val incoming = parseAlarm(JSONObject(alarmJson)) ?: return@synchronized false
            // B3: Reject editing/disabling a currently ringing alarm!
            val activeRinging = getRingingStateLocked(prefs)
            if (activeRinging != null && activeRinging.alarmId == incoming.id) {
                return@synchronized false
            }
            val list = readAlarmsLocked(prefs).toMutableList()
            val idx = list.indexOfFirst { it.id == incoming.id }
            if (idx >= 0) {
                list[idx] = incoming
            } else {
                list.add(incoming)
            }
            writeAlarmsLocked(prefs, list)
            true
        }
        if (ok) {
            rescheduleAllAlarms(context)
        }
        return ok
    }

    fun deleteAlarm(context: Context, alarmId: String): Boolean {
        val ok = synchronized(lock) {
            val prefs = getPrefs(context)
            if (getRingingStateLocked(prefs)?.alarmId == alarmId) return@synchronized false
            val list = readAlarmsLocked(prefs).filterNot { it.id == alarmId }
            writeAlarmsLocked(prefs, list)
            true
        }
        if (ok) {
            cancelScheduledAlarm(context, alarmId)
        }
        return ok
    }

    fun rescheduleAllAlarms(context: Context) {
        val alarms = getAlarms(context)
        for (alarm in alarms) {
            if (alarm.enabled) {
                scheduleAlarmTrigger(context, alarm)
            } else {
                cancelScheduledAlarm(context, alarm.id)
            }
        }
    }

    private fun scheduleAlarmTrigger(context: Context, alarm: AlarmItem) {
        val nextTriggerUtc = computeNextTriggerTimeMs(alarm) ?: return
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context.applicationContext, AlarmReceiver::class.java).apply {
            action = AlarmReceiver.ACTION_WAKE_ALARM_FIRE
            putExtra("alarm_id", alarm.id)
        }
        val reqCode = alarm.id.hashCode() and 0x7FFFFFFF
        val pi = PendingIntent.getBroadcast(
            context.applicationContext,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        try {
            val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                am.canScheduleExactAlarms()
            } else {
                true
            }
            if (canExact) {
                val showIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
                val showPi = PendingIntent.getActivity(
                    context.applicationContext,
                    reqCode,
                    showIntent ?: Intent(),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                am.setAlarmClock(AlarmManager.AlarmClockInfo(nextTriggerUtc, showPi), pi)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextTriggerUtc, pi)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, nextTriggerUtc, pi)
            }
        } catch (_: Exception) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextTriggerUtc, pi)
            }
        }
    }

    private fun cancelScheduledAlarm(context: Context, alarmId: String) {
        try {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(context.applicationContext, AlarmReceiver::class.java).apply {
                action = AlarmReceiver.ACTION_WAKE_ALARM_FIRE
                putExtra("alarm_id", alarmId)
            }
            val pi = PendingIntent.getBroadcast(
                context.applicationContext,
                alarmId.hashCode() and 0x7FFFFFFF,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.cancel(pi)
        } catch (_: Exception) {
        }
    }

    private fun computeNextTriggerTimeMs(alarm: AlarmItem): Long? {
        val now = Calendar.getInstance()
        val candidate = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, alarm.hour.coerceIn(0, 23))
            set(Calendar.MINUTE, alarm.minute.coerceIn(0, 59))
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        if (candidate.timeInMillis <= now.timeInMillis + 1500L) {
            candidate.add(Calendar.DAY_OF_YEAR, 1)
        }
        if (alarm.daysOfWeek.isEmpty()) {
            return candidate.timeInMillis
        }
        for (i in 0 until 8) {
            if (alarm.daysOfWeek.contains(candidate.get(Calendar.DAY_OF_WEEK))) {
                return candidate.timeInMillis
            }
            candidate.add(Calendar.DAY_OF_YEAR, 1)
        }
        return null
    }

    // ─── Study Presence Check-In ("Stay Awake Captcha Ping") ───────────

    fun getStudyPingStatusJson(context: Context): String {
        synchronized(lock) {
            val prefs = getPrefs(context)
            val interval = prefs.getInt("study_ping_interval_min", 0)
            val state = getRingingStateLocked(prefs)
            val isPingActive = state != null && state.kind == "study_ping"
            val obj = JSONObject().apply {
                put("enabled", interval > 0)
                put("intervalMinutes", if (interval > 0) interval else 15)
                put("activeChallengeCode", if (isPingActive) state?.captchaCode ?: "" else "")
                put("challengePending", isPingActive)
                put("challengeDeadlineMs", if (isPingActive) state?.graceEndElapsedMs ?: 0L else 0L)
                put("missedCount", prefs.getInt("study_ping_missed_count", 0))
            }
            return obj.toString()
        }
    }

    fun configureStudyPing(context: Context, intervalMinutes: Int): Boolean {
        // Read BlockerEngine BEFORE acquiring StudentAlarmEngine.lock (no deadlock!)
        val activeFocus = BlockerEngine.getActiveFocusSession(context)
        val boot = BlockerEngine.getBootCount(context)
        val safeInterval = intervalMinutes.coerceIn(0, 120)

        synchronized(lock) {
            val prefs = getPrefs(context)
            val existingInterval = prefs.getInt("study_ping_interval_min", 0)
            val existingNext = prefs.getLong("study_ping_next_elapsed", 0L)
            val nowElapsed = SystemClock.elapsedRealtime()

            // M2: While a Strict Focus Session is active with an existing check-in interval,
            // cannot turn off, lengthen interval, or snooze/reset study_ping_next_elapsed forward!
            if (activeFocus != null && activeFocus.strict && existingInterval > 0) {
                if (safeInterval == 0 || safeInterval > existingInterval) {
                    return false
                }
                if (safeInterval == existingInterval) {
                    // Do not push next check-in time forward!
                    return true
                }
                // Tightening (shorter interval): cap next check-in at min(existingNext, now + safeInterval)
                val tightenedNext = if (existingNext > nowElapsed) {
                    minOf(existingNext, nowElapsed + safeInterval * 60_000L)
                } else {
                    nowElapsed + safeInterval * 60_000L
                }
                prefs.edit()
                    .putInt("study_ping_interval_min", safeInterval)
                    .putLong("study_ping_next_elapsed", tightenedNext)
                    .putInt("study_ping_boot_count", boot)
                    .apply()
                return true
            }

            prefs.edit()
                .putInt("study_ping_interval_min", safeInterval)
                .putLong(
                    "study_ping_next_elapsed",
                    if (safeInterval > 0) nowElapsed + safeInterval * 60_000L else 0L
                )
                .putInt("study_ping_boot_count", boot)
                .apply()
            return true
        }
    }

    fun clearStudyPingSchedule(context: Context) {
        synchronized(lock) {
            getPrefs(context).edit()
                .remove("study_ping_interval_min")
                .remove("study_ping_next_elapsed")
                .apply()
        }
    }

    fun checkAndTriggerStudyPingIfDue(context: Context): Boolean {
        // Read BlockerEngine BEFORE acquiring StudentAlarmEngine.lock (no AB-BA deadlock!)
        val hasActiveFocus = BlockerEngine.getActiveFocusSession(context) != null
        val boot = BlockerEngine.getBootCount(context)
        val trustedUtcNow = BlockerEngine.getTrustedTimeTuple(context).first

        val shouldFire = synchronized(lock) {
            val prefs = getPrefs(context)
            if (getRingingStateLocked(prefs) != null) return@synchronized false
            if (!hasActiveFocus) {
                prefs.edit()
                    .remove("study_ping_interval_min")
                    .remove("study_ping_next_elapsed")
                    .apply()
                return@synchronized false
            }
            val interval = prefs.getInt("study_ping_interval_min", 0)
            if (interval <= 0) return@synchronized false

            val nowElapsed = SystemClock.elapsedRealtime()
            val savedBoot = prefs.getInt("study_ping_boot_count", -1)
            val nextElapsed = prefs.getLong("study_ping_next_elapsed", 0L)

            if (savedBoot != boot || nextElapsed <= 0L) {
                prefs.edit()
                    .putInt("study_ping_boot_count", boot)
                    .putLong("study_ping_next_elapsed", nowElapsed + interval * 60_000L)
                    .apply()
                return@synchronized false
            }

            if (nowElapsed >= nextElapsed) {
                val code = generateCaptchaCode(5)
                val state = RingingState(
                    alarmId = "study-ping-${System.currentTimeMillis()}",
                    kind = "study_ping",
                    label = "Study Check-In — Still Focused?",
                    missionType = "captcha",
                    mathDifficulty = "easy",
                    mathCount = 1,
                    typingPhrase = "",
                    qrTargetValue = "",
                    qrTargetLabel = "",
                    captchaCode = code,
                    escalatingVolume = true,
                    startVolumePercent = 45,
                    startedAtMs = System.currentTimeMillis(),
                    graceEndElapsedMs = nowElapsed + 60_000L,
                    bootCount = boot,
                    isTest = false,
                    startedElapsedMs = nowElapsed,
                    startedTrustedUtcMs = trustedUtcNow
                )
                writeRingingStateLocked(prefs, state)
                prefs.edit()
                    .putLong("study_ping_next_elapsed", nowElapsed + interval * 60_000L)
                    .apply()
                true
            } else {
                false
            }
        }

        if (shouldFire) {
            AlarmRingingService.startRinging(context)
        }
        return shouldFire
    }

    /**
     * Test study ping — REJECTS if any real alarm is already ringing (closes B3 overwrite attack!).
     */
    fun triggerStudyPingNowForTest(context: Context): String? {
        val boot = BlockerEngine.getBootCount(context)
        val trustedUtcNow = BlockerEngine.getTrustedTimeTuple(context).first
        val code = generateCaptchaCode(5)
        val started = synchronized(lock) {
            val prefs = getPrefs(context)
            if (getRingingStateLocked(prefs) != null) return@synchronized false
            val nowElapsed = SystemClock.elapsedRealtime()
            val state = RingingState(
                alarmId = "study-ping-test-${System.currentTimeMillis()}",
                kind = "study_ping",
                label = "Study Check-In (Test)",
                missionType = "captcha",
                mathDifficulty = "easy",
                mathCount = 1,
                typingPhrase = "",
                qrTargetValue = "",
                qrTargetLabel = "",
                captchaCode = code,
                escalatingVolume = true,
                startVolumePercent = 45,
                startedAtMs = System.currentTimeMillis(),
                graceEndElapsedMs = nowElapsed + 20_000L,
                bootCount = boot,
                isTest = true,
                startedElapsedMs = nowElapsed,
                startedTrustedUtcMs = trustedUtcNow
            )
            writeRingingStateLocked(prefs, state)
            true
        }
        if (!started) return null
        AlarmRingingService.startRinging(context)
        return code
    }

    // ─── Ringing State Persistence (Survives Reboot!) ──────────────────

    fun activateWakeAlarmById(context: Context, alarmId: String, isTest: Boolean = false): Boolean {
        val boot = BlockerEngine.getBootCount(context)
        val trustedUtcNow = BlockerEngine.getTrustedTimeTuple(context).first
        val activated = synchronized(lock) {
            val prefs = getPrefs(context)
            // B3: Never allow test or secondary trigger to overwrite an already-ringing alarm!
            if (getRingingStateLocked(prefs) != null) return@synchronized false

            val list = readAlarmsLocked(prefs).toMutableList()
            val alarm = list.find { it.id == alarmId } ?: return@synchronized false

            if (!isTest && alarm.daysOfWeek.isEmpty()) {
                val idx = list.indexOfFirst { it.id == alarmId }
                if (idx >= 0) {
                    list[idx] = alarm.copy(enabled = false)
                    writeAlarmsLocked(prefs, list)
                }
            }

            val nowElapsed = SystemClock.elapsedRealtime()
            val state = RingingState(
                alarmId = alarm.id,
                kind = "wake_alarm",
                label = alarm.label.ifBlank { "Wake-Up Alarm" },
                missionType = alarm.missionType,
                mathDifficulty = alarm.mathDifficulty,
                mathCount = alarm.mathCount.coerceIn(1, 8),
                typingPhrase = alarm.typingPhrase.ifBlank { "I am awake and ready to study today" },
                qrTargetValue = alarm.qrTargetValue,
                qrTargetLabel = alarm.qrTargetLabel.ifBlank { "Registered QR / Barcode" },
                captchaCode = "",
                escalatingVolume = alarm.escalatingVolume,
                startVolumePercent = alarm.startVolumePercent.coerceIn(30, 100),
                startedAtMs = System.currentTimeMillis(),
                graceEndElapsedMs = 0L,
                bootCount = boot,
                isTest = isTest,
                startedElapsedMs = nowElapsed,
                startedTrustedUtcMs = trustedUtcNow
            )
            writeRingingStateLocked(prefs, state)
            true
        }
        if (activated) {
            if (!isTest) rescheduleAllAlarms(context)
            AlarmRingingService.startRinging(context)
        }
        return activated
    }

    /**
     * Computes tamper-proof elapsed audio ringing time (excludes study-ping grace window).
     * Uses pure monotonic `elapsedRealtime()` on the same boot, and `BlockerEngine` trusted UTC
     * across reboots so manual phone clock shifts can never forge auto-stop or wake-up XP!
     * Must be called OUTSIDE `StudentAlarmEngine.lock`.
     */
    fun computeElapsedAudioMs(context: Context, state: RingingState): Long {
        val currentBoot = BlockerEngine.getBootCount(context)
        val sameBoot = state.bootCount == currentBoot
        if (sameBoot) {
            val nowElapsed = SystemClock.elapsedRealtime()
            if (state.kind == "study_ping" && state.graceEndElapsedMs > 0L) {
                return (nowElapsed - state.graceEndElapsedMs).coerceAtLeast(0L)
            }
            if (state.startedElapsedMs > 0L) {
                return (nowElapsed - state.startedElapsedMs).coerceAtLeast(0L)
            }
        }
        val trustedNow = BlockerEngine.getTrustedTimeTuple(context).first
        val graceMs = if (state.kind == "study_ping") 60_000L else 0L
        val baseTrusted = if (state.startedTrustedUtcMs > 0L) state.startedTrustedUtcMs else state.startedAtMs
        return (trustedNow - (baseTrusted + graceMs)).coerceAtLeast(0L)
    }

    fun getRingingState(context: Context): RingingState? {
        synchronized(lock) {
            return getRingingStateLocked(getPrefs(context))
        }
    }

    fun isAnyAlarmRinging(context: Context): Boolean {
        return getRingingState(context) != null
    }

    fun dismissActiveAlarm(
        context: Context,
        awardXp: Boolean = true,
        completedByUser: Boolean = true
    ) {
        val dismissedState = synchronized(lock) {
            val prefs = getPrefs(context)
            val prev = getRingingStateLocked(prefs)
            prefs.edit()
                .remove("ringing_state_json")
                .remove("math_mission_alarm_id")
                .remove("math_mission_answer")
                .remove("math_mission_question")
                .apply()
            prev
        }
        AlarmRingingService.stopRinging(context)

        // Dispatch BlockerEngine calls strictly OUTSIDE StudentAlarmEngine.lock (no deadlock!)
        // B4: Test alarms NEVER unlock Morning Routine Lock or award XP!
        if (dismissedState != null && !dismissedState.isTest) {
            val elapsedAudioMs = computeElapsedAudioMs(context, dismissedState)
            val alarmInstanceKey = "${dismissedState.alarmId}:${dismissedState.startedAtMs}"

            // Ensure -75 XP snooze penalty is NEVER dodged even if OEM killed AlarmRingingService across reboot!
            if (elapsedAudioMs >= 5 * 60_000L) {
                BlockerEngine.recordAlarmSnoozePenalty(context, alarmInstanceKey, dismissedState.kind)
            }

            if (dismissedState.kind == "wake_alarm") {
                if (completedByUser) {
                    val dayKey = BlockerEngine.getLogicalDayKey(context)
                    markMorningRoutineComplete(context, dayKey)
                    if (awardXp && elapsedAudioMs < 5 * 60_000L) {
                        BlockerEngine.awardMissionXp(
                            context = context,
                            missionType = "wake_alarm",
                            missionId = dismissedState.alarmId,
                            label = "Wake-up alarm mission completed",
                            amount = 65
                        )
                    }
                }
            } else if (dismissedState.kind == "study_ping" && completedByUser && awardXp) {
                val sameBoot = dismissedState.bootCount == BlockerEngine.getBootCount(context)
                val answeredOnTime = sameBoot && SystemClock.elapsedRealtime() < dismissedState.graceEndElapsedMs
                if (answeredOnTime) {
                    BlockerEngine.awardMissionXp(
                        context = context,
                        missionType = "study_ping",
                        missionId = dismissedState.alarmId,
                        label = "Study check-in answered on time",
                        amount = 20
                    )
                }
            }
        }
    }

    // ─── Strictly Scoped Mission Verifiers (B3 Closed) ─────────────────

    fun verifyStudyCaptchaAndDismiss(context: Context, input: String): Boolean {
        val state = getRingingState(context) ?: return true
        if (state.missionType != "captcha" || state.captchaCode.isEmpty()) return false
        val cleaned = input.trim().uppercase(Locale.ROOT)
        if (cleaned == state.captchaCode.uppercase(Locale.ROOT)) {
            dismissActiveAlarm(context, awardXp = true)
            return true
        }
        return false
    }

    fun verifyTypingAndDismiss(context: Context, input: String): Boolean {
        val state = getRingingState(context) ?: return true
        if (state.missionType != "typing") return false
        val normalize: (String) -> String = { s ->
            s.trim().lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")
        }
        if (normalize(input) == normalize(state.typingPhrase)) {
            dismissActiveAlarm(context, awardXp = true)
            return true
        }
        return false
    }

    fun verifyQrAndDismiss(context: Context, scannedValue: String): Boolean {
        val state = getRingingState(context) ?: return true
        if (state.missionType != "qr" || state.qrTargetValue.isBlank()) return false
        if (scannedValue.trim() == state.qrTargetValue.trim()) {
            dismissActiveAlarm(context, awardXp = true)
            return true
        }
        return false
    }

    /**
     * Native Math Challenge generator & verifier.
     * B3: If active alarm's missionType != "math", unconditionally enforces 8 HARD backup problems!
     */
    fun getOrCreateCurrentMathQuestion(context: Context, requestBackupHard: Boolean = false): JSONObject {
        synchronized(lock) {
            val prefs = getPrefs(context)
            val state = getRingingStateLocked(prefs)
                ?: return JSONObject().apply { put("active", false) }

            val mustUseHardBackup = (state.missionType != "math") || requestBackupHard
            val existingAlarmId = prefs.getString("math_mission_alarm_id", "")
            val existingBackup = prefs.getBoolean("math_mission_is_backup", false)

            if (existingAlarmId != state.alarmId || (mustUseHardBackup && !existingBackup)) {
                val total = if (mustUseHardBackup) 8 else state.mathCount.coerceIn(1, 8)
                val diff = if (mustUseHardBackup) "hard" else state.mathDifficulty
                val (q, ans) = generateSingleMathProblem(diff)
                prefs.edit()
                    .putString("math_mission_alarm_id", state.alarmId)
                    .putBoolean("math_mission_is_backup", mustUseHardBackup)
                    .putInt("math_mission_total", total)
                    .putInt("math_mission_solved", 0)
                    .putString("math_mission_diff", diff)
                    .putString("math_mission_question", q)
                    .putInt("math_mission_answer", ans)
                    .apply()
            }

            return JSONObject().apply {
                put("active", true)
                put("solved", prefs.getInt("math_mission_solved", 0))
                put("total", prefs.getInt("math_mission_total", if (mustUseHardBackup) 8 else state.mathCount))
                put("question", prefs.getString("math_mission_question", "12 + 15") ?: "12 + 15")
                put("isBackup", prefs.getBoolean("math_mission_is_backup", mustUseHardBackup))
            }
        }
    }

    fun submitNativeMathAnswer(context: Context, userAnswer: Int): JSONObject {
        var shouldDismiss = false
        val response = synchronized(lock) {
            val prefs = getPrefs(context)
            val state = getRingingStateLocked(prefs)
            if (state == null) {
                return@synchronized JSONObject().apply {
                    put("correct", true)
                    put("completed", true)
                }
            }
            // Ensure challenge was initialized with proper difficulty/total (cannot bypass 8-hard rule!)
            val initializedId = prefs.getString("math_mission_alarm_id", "")
            val initializedBackup = prefs.getBoolean("math_mission_is_backup", false)
            if (initializedId != state.alarmId || (state.missionType != "math" && !initializedBackup)) {
                return@synchronized JSONObject().apply {
                    put("correct", false)
                    put("completed", false)
                }
            }

            val expected = prefs.getInt("math_mission_answer", Int.MIN_VALUE)
            val total = prefs.getInt("math_mission_total", if (state.missionType != "math") 8 else state.mathCount)
            val solved = prefs.getInt("math_mission_solved", 0)
            val diff = prefs.getString("math_mission_diff", state.mathDifficulty) ?: state.mathDifficulty

            if (userAnswer == expected) {
                val nextSolved = solved + 1
                if (nextSolved >= total) {
                    shouldDismiss = true
                    JSONObject().apply {
                        put("correct", true)
                        put("completed", true)
                        put("solved", nextSolved)
                        put("total", total)
                    }
                } else {
                    val (nextQ, nextAns) = generateSingleMathProblem(diff)
                    prefs.edit()
                        .putInt("math_mission_solved", nextSolved)
                        .putString("math_mission_question", nextQ)
                        .putInt("math_mission_answer", nextAns)
                        .apply()
                    JSONObject().apply {
                        put("correct", true)
                        put("completed", false)
                        put("solved", nextSolved)
                        put("total", total)
                        put("question", nextQ)
                    }
                }
            } else {
                JSONObject().apply {
                    put("correct", false)
                    put("completed", false)
                    put("solved", solved)
                    put("total", total)
                    put("question", prefs.getString("math_mission_question", "") ?: "")
                }
            }
        }

        if (shouldDismiss) {
            dismissActiveAlarm(context, awardXp = true)
        }
        return response
    }

    private fun generateSingleMathProblem(difficulty: String): Pair<String, Int> {
        return when (difficulty.lowercase(Locale.ROOT)) {
            "easy" -> {
                val a = 12 + rng.nextInt(38)
                val b = 9 + rng.nextInt(35)
                if (rng.nextBoolean()) Pair("$a + $b", a + b)
                else {
                    val hi = maxOf(a, b) + 10
                    val lo = minOf(a, b)
                    Pair("$hi − $lo", hi - lo)
                }
            }
            "hard" -> {
                val a = 6 + rng.nextInt(14)
                val b = 4 + rng.nextInt(12)
                val product = a * b
                val c = 11 + rng.nextInt(minOf(39, maxOf(1, product - 12)))
                if (rng.nextBoolean()) Pair("($a × $b) + $c", product + c)
                else Pair("($a × $b) − $c", product - c)
            }
            else -> {
                val a = 4 + rng.nextInt(11)
                val b = 3 + rng.nextInt(9)
                val c = 7 + rng.nextInt(25)
                Pair("$a × $b + $c", a * b + c)
            }
        }
    }

    /**
     * Sanitized JSON exposed to React Native UI — NEVER exposes plaintext `qrTargetValue` (B3)!
     */
    fun getSanitizedRingingStateJson(context: Context): String? {
        val state = getRingingState(context) ?: return null
        val obj = JSONObject().apply {
            put("alarmId", state.alarmId)
            put("kind", state.kind)
            put("label", state.label)
            put("missionType", state.missionType)
            put("mathDifficulty", state.mathDifficulty)
            put("mathCount", state.mathCount)
            put("typingPhrase", if (state.missionType == "typing") state.typingPhrase else "")
            put("qrTargetLabel", state.qrTargetLabel)
            put("hasQrTarget", state.qrTargetValue.isNotBlank())
            put("captchaCode", if (state.missionType == "captcha") state.captchaCode else "")
            put("escalatingVolume", state.escalatingVolume)
            put("startVolumePercent", state.startVolumePercent)
            put("startedAtMs", state.startedAtMs)
            put("graceEndElapsedMs", state.graceEndElapsedMs)
            put("isTest", state.isTest)
        }
        return obj.toString()
    }

    fun generateCaptchaCode(length: Int): String {
        val sb = StringBuilder(length)
        for (i in 0 until length) {
            sb.append(CODE_ALPHABET[rng.nextInt(CODE_ALPHABET.length)])
        }
        return sb.toString()
    }

    private fun readAlarmsLocked(prefs: SharedPreferences): List<AlarmItem> {
        val raw = prefs.getString("alarms_json", "[]") ?: "[]"
        val out = mutableListOf<AlarmItem>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                parseAlarm(arr.getJSONObject(i))?.let { out.add(it) }
            }
        } catch (_: Exception) {
        }
        return out
    }

    private fun parseAlarm(obj: JSONObject): AlarmItem? {
        val id = obj.optString("id", "").trim()
        if (id.isEmpty()) return null
        val daysArr = obj.optJSONArray("daysOfWeek")
        val days = mutableSetOf<Int>()
        if (daysArr != null) {
            for (i in 0 until daysArr.length()) {
                days.add(daysArr.optInt(i))
            }
        }
        return AlarmItem(
            id = id,
            hour = obj.optInt("hour", 6).coerceIn(0, 23),
            minute = obj.optInt("minute", 30).coerceIn(0, 59),
            daysOfWeek = days,
            label = obj.optString("label", "Morning Study Alarm"),
            enabled = obj.optBoolean("enabled", true),
            missionType = obj.optString("missionType", "math"),
            mathDifficulty = obj.optString("mathDifficulty", "medium"),
            mathCount = obj.optInt("mathCount", 3).coerceIn(1, 8),
            typingPhrase = obj.optString("typingPhrase", "I am awake and ready to study today"),
            qrTargetValue = obj.optString("qrTargetValue", ""),
            qrTargetLabel = obj.optString("qrTargetLabel", ""),
            escalatingVolume = obj.optBoolean("escalatingVolume", true),
            startVolumePercent = obj.optInt("startVolumePercent", 45).coerceIn(30, 100)
        )
    }

    private fun writeAlarmsLocked(prefs: SharedPreferences, list: List<AlarmItem>) {
        val arr = JSONArray()
        for (a in list) {
            val daysArr = JSONArray()
            a.daysOfWeek.sorted().forEach { daysArr.put(it) }
            arr.put(JSONObject().apply {
                put("id", a.id)
                put("hour", a.hour)
                put("minute", a.minute)
                put("daysOfWeek", daysArr)
                put("label", a.label)
                put("enabled", a.enabled)
                put("missionType", a.missionType)
                put("mathDifficulty", a.mathDifficulty)
                put("mathCount", a.mathCount)
                put("typingPhrase", a.typingPhrase)
                put("qrTargetValue", a.qrTargetValue)
                put("qrTargetLabel", a.qrTargetLabel)
                put("escalatingVolume", a.escalatingVolume)
                put("startVolumePercent", a.startVolumePercent)
            })
        }
        prefs.edit().putString("alarms_json", arr.toString()).apply()
    }

    private fun getRingingStateLocked(prefs: SharedPreferences): RingingState? {
        val raw = prefs.getString("ringing_state_json", null) ?: return null
        return try {
            val obj = JSONObject(raw)
            RingingState(
                alarmId = obj.getString("alarmId"),
                kind = obj.optString("kind", "wake_alarm"),
                label = obj.optString("label", "Wake-Up Alarm"),
                missionType = obj.optString("missionType", "math"),
                mathDifficulty = obj.optString("mathDifficulty", "medium"),
                mathCount = obj.optInt("mathCount", 3),
                typingPhrase = obj.optString("typingPhrase", "I am awake and ready to study today"),
                qrTargetValue = obj.optString("qrTargetValue", ""),
                qrTargetLabel = obj.optString("qrTargetLabel", ""),
                captchaCode = obj.optString("captchaCode", ""),
                escalatingVolume = obj.optBoolean("escalatingVolume", true),
                startVolumePercent = obj.optInt("startVolumePercent", 45),
                startedAtMs = obj.optLong("startedAtMs", System.currentTimeMillis()),
                graceEndElapsedMs = obj.optLong("graceEndElapsedMs", 0L),
                bootCount = obj.optInt("bootCount", 0),
                isTest = obj.optBoolean("isTest", false),
                startedElapsedMs = obj.optLong("startedElapsedMs", 0L),
                startedTrustedUtcMs = obj.optLong("startedTrustedUtcMs", 0L)
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun writeRingingStateLocked(prefs: SharedPreferences, state: RingingState) {
        val obj = JSONObject().apply {
            put("alarmId", state.alarmId)
            put("kind", state.kind)
            put("label", state.label)
            put("missionType", state.missionType)
            put("mathDifficulty", state.mathDifficulty)
            put("mathCount", state.mathCount)
            put("typingPhrase", state.typingPhrase)
            put("qrTargetValue", state.qrTargetValue)
            put("qrTargetLabel", state.qrTargetLabel)
            put("captchaCode", state.captchaCode)
            put("escalatingVolume", state.escalatingVolume)
            put("startVolumePercent", state.startVolumePercent)
            put("startedAtMs", state.startedAtMs)
            put("graceEndElapsedMs", state.graceEndElapsedMs)
            put("bootCount", state.bootCount)
            put("isTest", state.isTest)
            put("startedElapsedMs", state.startedElapsedMs)
            put("startedTrustedUtcMs", state.startedTrustedUtcMs)
        }
        prefs.edit().putString("ringing_state_json", obj.toString()).apply()
    }
}
