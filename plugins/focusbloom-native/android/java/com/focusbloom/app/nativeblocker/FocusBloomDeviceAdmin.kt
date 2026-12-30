package com.focusbloom.app.nativeblocker

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.UserManager
import android.util.Log

/**
 * FocusBloomDeviceAdmin — Device Admin & Computer-Proof Device Owner receiver.
 *
 * Canonical component name for one-time ADB setup:
 *   adb shell dpm set-device-owner com.focusbloom.app/com.focusbloom.app.nativeblocker.FocusBloomDeviceAdmin
 */
class FocusBloomDeviceAdmin : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        val plan = BlockerEngine.getPlan(context)
        if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L) {
            syncRestrictions(context, plan)
        }
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence {
        return if (BlockerEngine.isPlanActivelyLocked(context)) {
            "Your FocusBloom commitment is currently locked. Deactivating uninstall protection will weaken your shield."
        } else {
            "Deactivating FocusBloom uninstall protection."
        }
    }

    companion object {
        private const val TAG = "FocusBlossomAdmin"

        fun componentName(context: Context): ComponentName {
            return ComponentName(context.applicationContext, FocusBloomDeviceAdmin::class.java)
        }

        fun isAdminActive(context: Context): Boolean {
            return try {
                val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                dpm.isAdminActive(componentName(context))
            } catch (_: Exception) {
                false
            }
        }

        fun isDeviceOwner(context: Context): Boolean {
            return try {
                val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                dpm.isDeviceOwnerApp(context.packageName)
            } catch (_: Exception) {
                false
            }
        }

        fun syncRestrictions(context: Context, plan: BlockerEngine.CommitmentPlan) {
            if (!isDeviceOwner(context)) return
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = componentName(context)

            if (!plan.isLocked || plan.remainingCommitmentMs <= 0L) {
                releaseAllRestrictions(context)
                return
            }

            try {
                dpm.setUninstallBlocked(admin, context.packageName, true)

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    dpm.setUserControlDisabledPackages(admin, listOf(context.packageName))
                    dpm.setAutoTimeEnabled(admin, true)
                    dpm.setAutoTimeZoneEnabled(admin, true)
                } else {
                    dpm.addUserRestriction(admin, UserManager.DISALLOW_APPS_CONTROL)
                }

                dpm.addUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
                dpm.addUserRestriction(admin, UserManager.DISALLOW_CONFIG_DATE_TIME)
                dpm.addUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT)
                dpm.addUserRestriction(admin, UserManager.DISALLOW_ADD_USER)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    dpm.addUserRestriction(admin, UserManager.DISALLOW_ADD_MANAGED_PROFILE)
                }
                if (Build.VERSION.SDK_INT >= 34) {
                    dpm.addUserRestriction(admin, "no_add_clone_profile")
                }
                if (Build.VERSION.SDK_INT >= 35) {
                    dpm.addUserRestriction(admin, "no_add_private_profile")
                }

                // Split-tunnel DNS VPN Always-On (lockdownEnabled = false so regular HTTPS traffic flows!)
                if (plan.networkDnsShieldEnabled) {
                    dpm.addUserRestriction(admin, UserManager.DISALLOW_CONFIG_VPN)
                    try {
                        dpm.setAlwaysOnVpnPackage(admin, context.packageName, false)
                    } catch (_: Exception) {
                    }
                }

                // Suspend 0-min blocked apps + exhausted groups using aggregated sibling group usage (M2!)
                val usage = BlockerEngine.getUsageSecondsMap(context)
                val toSuspend = mutableSetOf<String>()
                val toUnsuspend = mutableSetOf<String>()

                val candidatePackages = (plan.rules.keys +
                    if (plan.blockAllSocial) {
                        SocialCatalog.ALL_SOCIAL_PACKAGES + SocialCatalog.CLONER_AND_WRAPPER_PACKAGES
                    } else {
                        emptySet()
                    } + BlockerEngine.getTrackedSuspendedPackages(context))

                for (pkg in candidatePackages) {
                    if (SocialCatalog.isEssentialPackage(pkg)) continue
                    val limit = BlockerEngine.resolveEffectiveDailyLimitSeconds(context, pkg)
                    if (limit == null) {
                        toUnsuspend.add(pkg)
                        continue
                    }
                    val groupUsed = BlockerEngine.getGroupUsedSeconds(context, pkg, usage)
                    if (limit == 0 || groupUsed >= limit) {
                        toSuspend.add(pkg)
                    } else {
                        toUnsuspend.add(pkg)
                    }
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    if (toSuspend.isNotEmpty()) {
                        dpm.setPackagesSuspended(admin, toSuspend.toTypedArray(), true)
                        BlockerEngine.recordSuspendedPackages(context, toSuspend)
                    }
                    if (toUnsuspend.isNotEmpty()) {
                        dpm.setPackagesSuspended(admin, toUnsuspend.toTypedArray(), false)
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error syncing Device Owner restrictions", e)
            }
        }

        fun suspendPackagesIfOwner(context: Context, packages: Collection<String>) {
            if (!isDeviceOwner(context)) return
            val filtered = packages.filter { !SocialCatalog.isEssentialPackage(it) }
            if (filtered.isEmpty()) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try {
                    val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                    dpm.setPackagesSuspended(componentName(context), filtered.toTypedArray(), true)
                    BlockerEngine.recordSuspendedPackages(context, filtered)
                } catch (_: Exception) {
                }
            }
        }

        fun suspendPackageIfOwner(context: Context, packageName: String) {
            suspendPackagesIfOwner(context, listOf(packageName))
        }

        fun unsuspendPackagesIfOwner(context: Context, packages: Collection<String>) {
            if (!isDeviceOwner(context) || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
            val target = packages.filter { it.isNotBlank() && !SocialCatalog.isEssentialPackage(it) }.distinct()
            if (target.isEmpty()) return
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = componentName(context)
            try {
                dpm.setPackagesSuspended(admin, target.toTypedArray(), false)
            } catch (e: Exception) {
                Log.e(TAG, "Error unsuspending packages for bonus minute", e)
            }
        }

        fun releaseAllRestrictions(context: Context) {
            if (!isDeviceOwner(context)) return
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = componentName(context)
            try {
                dpm.setUninstallBlocked(admin, context.packageName, false)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    dpm.setUserControlDisabledPackages(admin, emptyList())
                } else {
                    dpm.clearUserRestriction(admin, UserManager.DISALLOW_APPS_CONTROL)
                }
                dpm.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
                dpm.clearUserRestriction(admin, UserManager.DISALLOW_CONFIG_DATE_TIME)
                dpm.clearUserRestriction(admin, UserManager.DISALLOW_SAFE_BOOT)
                dpm.clearUserRestriction(admin, UserManager.DISALLOW_ADD_USER)
                dpm.clearUserRestriction(admin, UserManager.DISALLOW_CONFIG_VPN)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    dpm.clearUserRestriction(admin, UserManager.DISALLOW_ADD_MANAGED_PROFILE)
                }
                if (Build.VERSION.SDK_INT >= 34) {
                    dpm.clearUserRestriction(admin, "no_add_clone_profile")
                }
                if (Build.VERSION.SDK_INT >= 35) {
                    dpm.clearUserRestriction(admin, "no_add_private_profile")
                }
                try {
                    dpm.setAlwaysOnVpnPackage(admin, null, false)
                } catch (_: Exception) {
                }

                // Unsuspend EVERY known social, rule, AND dynamically tracked suspended package (M2!)
                val plan = BlockerEngine.getPlan(context)
                val allPackages = (SocialCatalog.ALL_SOCIAL_PACKAGES +
                    SocialCatalog.CLONER_AND_WRAPPER_PACKAGES +
                    BlockerEngine.getTrackedSuspendedPackages(context) +
                    (plan?.rules?.keys ?: emptySet())).toTypedArray()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && allPackages.isNotEmpty()) {
                    dpm.setPackagesSuspended(admin, allPackages, false)
                }
                BlockerEngine.clearTrackedSuspendedPackages(context)
            } catch (e: Exception) {
                Log.e(TAG, "Error releasing Device Owner restrictions", e)
            }
        }

        @Suppress("DEPRECATION")
        fun clearDeviceOwnerIfUnlocked(context: Context): Pair<Boolean, String> {
            if (!isDeviceOwner(context)) {
                return Pair(false, "Computer-Proof Mode is not currently active.")
            }
            if (BlockerEngine.isPlanActivelyLocked(context)) {
                return Pair(false, "Cannot remove Computer-Proof Mode while a strict plan is locked.")
            }
            return try {
                releaseAllRestrictions(context)
                val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                dpm.clearDeviceOwnerApp(context.packageName)
                Pair(true, "Computer-Proof Mode removed. You can now manage or uninstall FocusBloom normally.")
            } catch (_: Exception) {
                Pair(false, "Unable to remove Computer-Proof Mode right now. Please try again.")
            }
        }
    }
}
