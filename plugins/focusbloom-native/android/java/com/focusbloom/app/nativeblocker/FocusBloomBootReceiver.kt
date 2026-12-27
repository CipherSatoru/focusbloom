package com.focusbloom.app.nativeblocker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.VpnService

/**
 * FocusBloomBootReceiver — Direct-boot-aware receiver handling reboot, unlock,
 * package upgrade (MY_PACKAGE_REPLACED), clock/timezone changes, newly installed
 * social apps, and watchdog fallback heartbeats.
 */
class FocusBloomBootReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_WATCHDOG_HEARTBEAT = "com.focusbloom.app.WATCHDOG_HEARTBEAT"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        BlockerEngine.init(context)

        when (action) {
            Intent.ACTION_LOCKED_BOOT_COMPLETED,
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_USER_UNLOCKED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            "android.intent.action.QUICKBOOT_POWERON",
            "com.htc.intent.action.QUICKBOOT_POWERON",
            ACTION_WATCHDOG_HEARTBEAT -> {
                if (action == Intent.ACTION_MY_PACKAGE_REPLACED) {
                    BlockerEngine.revokeSelfUpdateWindow(context)
                }
                BlockerEngine.reconcileTimeAndRollover(context)
                BlockerEngine.triggerAsyncNetworkTimeCheck(context)
                StudentAlarmEngine.rescheduleAllAlarms(context)
                if (StudentAlarmEngine.isAnyAlarmRinging(context)) {
                    AlarmRingingService.startRinging(context)
                }
                val plan = BlockerEngine.getPlan(context)
                if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L) {
                    ProtectionWatchdogService.ensureRunning(context)
                    FocusBloomDeviceAdmin.syncRestrictions(context, plan)
                    if (plan.networkDnsShieldEnabled && BlockerEngine.isUserUnlocked(context) && VpnService.prepare(context) == null) {
                        FocusDnsVpnService.start(context)
                    }
                } else if (plan != null && !plan.isLocked) {
                    FocusBloomDeviceAdmin.releaseAllRestrictions(context)
                }
            }

            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED -> {
                BlockerEngine.reconcileTimeAndRollover(context)
                BlockerEngine.triggerAsyncNetworkTimeCheck(context)
            }

            Intent.ACTION_PACKAGE_ADDED -> {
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
    }
}
