package com.focusbloom.app.nativeblocker

import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * FocusBloomNotificationListener — Silences incoming notifications AND sweeps
 * already-posted notifications from blocked, quota-exhausted, or focus-paused apps.
 */
class FocusBloomNotificationListener : NotificationListenerService() {

    companion object {
        @Volatile
        var instance: FocusBloomNotificationListener? = null
            private set

        fun sweepBlockedNow(context: Context) {
            instance?.sweepActiveNotifications(context)
        }
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        instance = this
        sweepActiveNotifications(this)
    }

    override fun onListenerDisconnected() {
        if (instance === this) instance = null
        super.onListenerDisconnected()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        super.onNotificationPosted(sbn)
        sbn ?: return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return

        val decision = BlockerEngine.evaluatePackageBlock(this, pkg)
        if (decision.blocked) {
            try {
                cancelNotification(sbn.key)
            } catch (_: Exception) {
            }
        }
    }

    fun sweepActiveNotifications(context: Context) {
        try {
            val active = activeNotifications ?: return
            for (sbn in active) {
                val pkg = sbn.packageName ?: continue
                if (pkg == context.packageName) continue
                val decision = BlockerEngine.evaluatePackageBlock(context, pkg)
                if (decision.blocked) {
                    try {
                        cancelNotification(sbn.key)
                    } catch (_: Exception) {
                    }
                }
            }
        } catch (_: Exception) {
        }
    }
}
