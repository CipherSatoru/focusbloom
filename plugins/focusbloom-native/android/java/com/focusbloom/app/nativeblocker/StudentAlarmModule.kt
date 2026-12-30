package com.focusbloom.app.nativeblocker

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * StudentAlarmModule — React Native bridge for unstoppable student wake-up alarms,
 * periodic study check-in pings, and bedtime / morning routine locks.
 */
class StudentAlarmModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "StudentAlarm"

    @ReactMethod
    fun getAlarms(promise: Promise) {
        promise.resolve(StudentAlarmEngine.getAlarmsJson(reactContext))
    }

    @ReactMethod
    fun saveAlarm(alarmJson: String, promise: Promise) {
        try {
            val ok = StudentAlarmEngine.upsertAlarm(reactContext, alarmJson)
            promise.resolve(ok)
        } catch (e: Exception) {
            promise.reject("ALARM_SAVE_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun deleteAlarm(alarmId: String, promise: Promise) {
        promise.resolve(StudentAlarmEngine.deleteAlarm(reactContext, alarmId))
    }

    @ReactMethod
    fun triggerAlarmNow(alarmId: String, promise: Promise) {
        // Test trigger: marks isTest=true so it NEVER unlocks Morning Lock or farms XP,
        // and rejects if another alarm is already ringing!
        promise.resolve(StudentAlarmEngine.activateWakeAlarmById(reactContext, alarmId, isTest = true))
    }

    @ReactMethod
    fun getRingingState(promise: Promise) {
        promise.resolve(StudentAlarmEngine.getSanitizedRingingStateJson(reactContext))
    }

    @ReactMethod
    fun verifyStudyCaptcha(input: String, promise: Promise) {
        promise.resolve(StudentAlarmEngine.verifyStudyCaptchaAndDismiss(reactContext, input))
    }

    @ReactMethod
    fun verifyTypingMission(input: String, promise: Promise) {
        promise.resolve(StudentAlarmEngine.verifyTypingAndDismiss(reactContext, input))
    }

    @ReactMethod
    fun verifyQrMission(scannedValue: String, promise: Promise) {
        promise.resolve(StudentAlarmEngine.verifyQrAndDismiss(reactContext, scannedValue))
    }

    @ReactMethod
    fun getCurrentMathQuestion(forceBackupHard: Boolean, promise: Promise) {
        promise.resolve(StudentAlarmEngine.getOrCreateCurrentMathQuestion(reactContext, forceBackupHard).toString())
    }

    @ReactMethod
    fun submitMathAnswer(answer: Int, promise: Promise) {
        promise.resolve(StudentAlarmEngine.submitNativeMathAnswer(reactContext, answer).toString())
    }

    @ReactMethod
    fun getStudyPingStatus(promise: Promise) {
        promise.resolve(StudentAlarmEngine.getStudyPingStatusJson(reactContext))
    }

    @ReactMethod
    fun configureStudyPing(intervalMinutes: Int, promise: Promise) {
        val ok = StudentAlarmEngine.configureStudyPing(reactContext, intervalMinutes)
        promise.resolve(ok)
    }

    @ReactMethod
    fun triggerTestStudyPing(promise: Promise) {
        val code = StudentAlarmEngine.triggerStudyPingNowForTest(reactContext)
        promise.resolve(code ?: "")
    }

    @ReactMethod
    fun getRoutines(promise: Promise) {
        val r = StudentAlarmEngine.getRoutines(reactContext)
        val (trustedUtc, tzOffset, dayKey) = BlockerEngine.getTrustedTimeTuple(reactContext)
        val map = Arguments.createMap().apply {
            putBoolean("bedtimeEnabled", r.bedtimeEnabled)
            putInt("bedtimeStartMin", r.bedtimeStartMin)
            putInt("bedtimeEndMin", r.bedtimeEndMin)
            putBoolean("morningLockEnabled", r.morningLockEnabled)
            putBoolean("bedtimeActiveNow", StudentAlarmEngine.isBedtimeActiveAt(reactContext, trustedUtc, tzOffset))
            putBoolean("morningLockActiveNow", StudentAlarmEngine.isMorningLockActiveForDay(reactContext, dayKey))
        }
        promise.resolve(map)
    }

    @ReactMethod
    fun saveRoutines(
        bedtimeEnabled: Boolean,
        bedtimeStartMin: Int,
        bedtimeEndMin: Int,
        morningLockEnabled: Boolean,
        promise: Promise
    ) {
        val (ok, msg) = StudentAlarmEngine.saveRoutines(
            reactContext,
            bedtimeEnabled,
            bedtimeStartMin,
            bedtimeEndMin,
            morningLockEnabled
        )
        val res = Arguments.createMap().apply {
            putBoolean("success", ok)
            putString("message", msg)
        }
        promise.resolve(res)
    }
}
