package com.focusbloom.app.nativeblocker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * AlarmReceiver — Direct-boot-aware receiver firing scheduled student wake-up alarms.
 */
class AlarmReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_WAKE_ALARM_FIRE = "com.focusbloom.app.WAKE_ALARM_FIRE"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_WAKE_ALARM_FIRE) {
            val alarmId = intent.getStringExtra("alarm_id") ?: return
            StudentAlarmEngine.activateWakeAlarmById(context, alarmId)
        }
    }
}
