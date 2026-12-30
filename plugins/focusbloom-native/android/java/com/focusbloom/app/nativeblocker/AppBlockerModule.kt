package com.focusbloom.app.nativeblocker

import android.Manifest
import android.app.Activity
import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.util.Base64
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

/**
 * AppBlockerModule — React Native bridge for FocusBloom native enforcement.
 */
class AppBlockerModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val REQ_VPN_CONSENT = 4812
        private const val REQ_POST_NOTIF = 4813
        private const val REQ_DEVICE_ADMIN = 4814
    }

    private val bgExecutor = Executors.newSingleThreadExecutor()
    private var pendingVpnPromise: Promise? = null
    private var pendingAdminPromise: Promise? = null

    private val activityListener: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode == REQ_VPN_CONSENT) {
                val p = pendingVpnPromise
                pendingVpnPromise = null
                if (resultCode == Activity.RESULT_OK) {
                    FocusDnsVpnService.start(reactContext)
                    p?.resolve(true)
                } else {
                    p?.resolve(false)
                }
            } else if (requestCode == REQ_DEVICE_ADMIN) {
                val p = pendingAdminPromise
                pendingAdminPromise = null
                val active = FocusBloomDeviceAdmin.isAdminActive(reactContext)
                p?.resolve(active)
            }
        }
    }

    init {
        BlockerEngine.init(reactContext)
        reactContext.addActivityEventListener(activityListener)
        val plan = BlockerEngine.getPlan(reactContext)
        val focus = BlockerEngine.getActiveFocusSession(reactContext)
        if ((plan != null && (plan.isLocked || plan.rules.isNotEmpty() || plan.blockAllSocial)) || focus != null) {
            ProtectionWatchdogService.ensureRunning(reactContext)
        }
    }

    override fun getName(): String = "AppBlocker"

    override fun invalidate() {
        try {
            pendingVpnPromise?.resolve(false)
            pendingVpnPromise = null
            pendingAdminPromise?.resolve(false)
            pendingAdminPromise = null
        } catch (_: Exception) {
        }
        try {
            reactContext.removeActivityEventListener(activityListener)
        } catch (_: Exception) {
        }
        try {
            bgExecutor.shutdownNow()
        } catch (_: Exception) {
        }
        super.invalidate()
    }

    // ─── Permissions & Shield Health ───────────────────────────────────

    @ReactMethod
    fun checkPermissions(promise: Promise) {
        try {
            val accSetting = isAccessibilitySettingEnabled()
            val accBound = isAccessibilityBound()
            val map = Arguments.createMap().apply {
                putBoolean("usageAccess", hasUsageAccess())
                putBoolean("accessibility", accSetting && accBound)
                putBoolean("accessibilityNeedsRebind", accSetting && !accBound)
                putBoolean("overlay", hasOverlayPermission())
                putBoolean("notificationAccess", hasNotificationAccess())
                putBoolean("deviceAdmin", FocusBloomDeviceAdmin.isAdminActive(reactContext))
                putBoolean("deviceOwner", FocusBloomDeviceAdmin.isDeviceOwner(reactContext))
                putBoolean("batteryOptimizationExempt", isBatteryOptimizationExempt())
                putBoolean("postNotifications", hasPostNotificationsPermission())
                putBoolean("vpnPrepared", VpnService.prepare(reactContext) == null)
                putBoolean("vpnRunning", FocusDnsVpnService.isRunning)
                putBoolean("canInstallPackages", canRequestPackageInstalls())
                putInt("sdkInt", Build.VERSION.SDK_INT)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("PERM_CHECK_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun openUsageAccessSettings(promise: Promise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val direct = Intent(
                    Settings.ACTION_USAGE_ACCESS_SETTINGS,
                    Uri.parse("package:${reactContext.packageName}")
                ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                reactContext.startActivity(direct)
                promise.resolve(true)
                return
            } catch (_: Exception) {
            }
        }
        openSettingsIntent(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS), promise)
    }

    @ReactMethod
    fun openAccessibilitySettings(promise: Promise) {
        try {
            val componentStr = ComponentName(
                reactContext.packageName,
                AppBlockerService::class.java.name
            ).flattenToString()
            val args = Bundle().apply {
                putString(":settings:fragment_args_key", componentStr)
            }
            val direct = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                putExtra(":settings:fragment_args_key", componentStr)
                putExtra(":settings:show_fragment_args", args)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(direct)
            promise.resolve(true)
            return
        } catch (_: Exception) {
        }
        openSettingsIntent(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS), promise)
    }

    @ReactMethod
    fun openOverlaySettings(promise: Promise) {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:${reactContext.packageName}")
        )
        openSettingsIntent(intent, promise)
    }

    @ReactMethod
    fun openNotificationAccessSettings(promise: Promise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                val cn = ComponentName(reactContext, FocusBloomNotificationListener::class.java)
                val direct = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).apply {
                    putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, cn.flattenToString())
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(direct)
                promise.resolve(true)
                return
            } catch (_: Exception) {
            }
        }
        openSettingsIntent(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS), promise)
    }

    @ReactMethod
    fun openAppInfoSettings(promise: Promise) {
        val intent = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:${reactContext.packageName}")
        )
        openSettingsIntent(intent, promise)
    }

    @ReactMethod
    fun openDeviceAdminSettings(promise: Promise) {
        try {
            val direct = Intent().apply {
                component = android.content.ComponentName(
                    "com.android.settings",
                    "com.android.settings.Settings\$DeviceAdminSettingsActivity"
                )
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(direct)
            promise.resolve(true)
        } catch (_: Exception) {
            openSettingsIntent(Intent(Settings.ACTION_SECURITY_SETTINGS), promise)
        }
    }

    @ReactMethod
    fun requestDeviceAdmin(promise: Promise) {
        try {
            if (FocusBloomDeviceAdmin.isAdminActive(reactContext)) {
                promise.resolve(true)
                return
            }
            val adminComponent = FocusBloomDeviceAdmin.componentName(reactContext)
            val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent)
                putExtra(
                    DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "Greys out FocusBloom’s Uninstall button while your commitment plan is locked so you cannot impulsively delete it. Other apps stay uninstallable."
                )
            }
            val activity = currentActivity
            if (activity != null) {
                pendingAdminPromise?.resolve(false)
                pendingAdminPromise = promise
                activity.startActivityForResult(intent, REQ_DEVICE_ADMIN)
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                reactContext.startActivity(intent)
                promise.resolve(false)
            }
        } catch (_: Exception) {
            pendingAdminPromise = null
            openDeviceAdminSettings(promise)
        }
    }

    @ReactMethod
    fun deactivateDeviceAdmin(promise: Promise) {
        try {
            if (BlockerEngine.isStrictProtectionActive(reactContext)) {
                val res = Arguments.createMap().apply {
                    putBoolean("success", false)
                    putString("message", "Uninstall Guard stays locked until your active plan or strict focus session finishes.")
                }
                promise.resolve(res)
                return
            }
            val dpm = reactContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = FocusBloomDeviceAdmin.componentName(reactContext)
            if (dpm.isAdminActive(admin)) {
                dpm.removeActiveAdmin(admin)
            }
            val res = Arguments.createMap().apply {
                putBoolean("success", true)
                putString("message", "Uninstall Guard disabled. You can now uninstall FocusBloom normally.")
            }
            promise.resolve(res)
        } catch (e: Exception) {
            val res = Arguments.createMap().apply {
                putBoolean("success", false)
                putString("message", e.message ?: "Could not disable Uninstall Guard.")
            }
            promise.resolve(res)
        }
    }

    @ReactMethod
    fun requestBatteryOptimizationExemption(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val intent = Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:${reactContext.packageName}")
                ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                reactContext.startActivity(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            openSettingsIntent(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), promise)
        }
    }

    @ReactMethod
    fun requestPostNotificationsPermission(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val activity = currentActivity
                if (activity != null && !hasPostNotificationsPermission()) {
                    ActivityCompat.requestPermissions(
                        activity,
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQ_POST_NOTIF
                    )
                }
            }
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun enableDnsVpn(promise: Promise) {
        try {
            val prepareIntent = VpnService.prepare(reactContext)
            if (prepareIntent == null) {
                FocusDnsVpnService.start(reactContext)
                promise.resolve(true)
            } else {
                val activity = currentActivity
                if (activity == null) {
                    promise.resolve(false)
                    return
                }
                pendingVpnPromise?.resolve(false)
                pendingVpnPromise = promise
                activity.startActivityForResult(prepareIntent, REQ_VPN_CONSENT)
            }
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun disableDnsVpn(promise: Promise) {
        val plan = BlockerEngine.getPlan(reactContext)
        if (plan != null && plan.isLocked && plan.networkDnsShieldEnabled) {
            promise.resolve(false)
            return
        }
        FocusDnsVpnService.stop(reactContext)
        promise.resolve(true)
    }

    @ReactMethod
    fun clearDeviceOwner(promise: Promise) {
        val (ok, msg) = FocusBloomDeviceAdmin.clearDeviceOwnerIfUnlocked(reactContext)
        val res = Arguments.createMap().apply {
            putBoolean("success", ok)
            putString("message", msg)
        }
        promise.resolve(res)
    }

    @ReactMethod
    fun syncOnlineSocialDomains(promise: Promise) {
        bgExecutor.execute {
            val (ok, msg) = SocialDomainSyncManager.syncNowBlocking(reactContext)
            val status = SocialDomainSyncManager.getStatus(reactContext)
            val res = Arguments.createMap().apply {
                putBoolean("success", ok)
                putString("message", msg)
                putInt("domainCount", status.domainCount)
                putDouble("lastSyncUtcMs", status.lastSyncUtcMs.toDouble())
                putString("sourceName", status.sourceName)
                putBoolean("enabled", status.enabled)
            }
            promise.resolve(res)
        }
    }

    @ReactMethod
    fun setOnlineSocialSyncEnabled(enabled: Boolean, promise: Promise) {
        if (!enabled && BlockerEngine.isPlanActivelyLocked(reactContext) &&
            BlockerEngine.getPlan(reactContext)?.blockAllSocial == true
        ) {
            promise.resolve(false)
            return
        }
        SocialDomainSyncManager.setEnabled(reactContext, enabled)
        if (enabled) {
            SocialDomainSyncManager.syncIfStaleAsync(reactContext)
        }
        promise.resolve(true)
    }

    // ─── Plan Commitment, Hydration, Focus Session & XP ────────────────

    @ReactMethod
    fun commitPlan(planJsonStr: String, promise: Promise) {
        try {
            val obj = JSONObject(planJsonStr)
            val rulesObj = obj.optJSONObject("rules") ?: JSONObject()
            val rulesMap = mutableMapOf<String, Int>()
            val rKeys = rulesObj.keys()
            while (rKeys.hasNext()) {
                val k = rKeys.next()
                rulesMap[k] = rulesObj.optInt(k, 0).coerceAtLeast(0)
            }

            val daysSet = mutableSetOf<Int>()
            val daysArr = obj.optJSONArray("activeDaysOfWeek")
            if (daysArr != null) {
                for (i in 0 until daysArr.length()) {
                    daysSet.add(daysArr.optInt(i))
                }
            }

            val domainsSet = mutableSetOf<String>()
            val domArr = obj.optJSONArray("customBlockedDomains")
            if (domArr != null) {
                for (i in 0 until domArr.length()) {
                    val d = domArr.optString(i, "")
                    if (d.isNotBlank()) domainsSet.add(d)
                }
            }

            val lockPlan = obj.optBoolean("isLocked", false)
            val dnsEnabled = obj.optBoolean("networkDnsShieldEnabled", false)

            // Native defense-in-depth: refuse locking a brand-new strict plan unless ALL 5 core protections are active!
            if (lockPlan && !BlockerEngine.isPlanActivelyLocked(reactContext)) {
                val allCoreReady = FocusBloomDeviceAdmin.isAdminActive(reactContext) &&
                    hasUsageAccess() &&
                    hasOverlayPermission() &&
                    isAccessibilitySettingEnabled() &&
                    isAccessibilityBound() &&
                    isBatteryOptimizationExempt()
                if (!allCoreReady) {
                    val res = Arguments.createMap().apply {
                        putBoolean("success", false)
                        putString(
                            "message",
                            "Enable all 5 core protections (Uninstall Guard, Focus Shield, Usage Access, Block Screen, and Background Protection) before locking a strict plan."
                        )
                    }
                    promise.resolve(res)
                    return
                }
            }

            val mutedNotifSet = mutableSetOf<String>()
            val mutedNotifArr = obj.optJSONArray("mutedNotificationPackages")
            if (mutedNotifArr != null) {
                for (i in 0 until mutedNotifArr.length()) {
                    val pkg = mutedNotifArr.optString(i, "").trim()
                    if (pkg.isNotEmpty()) mutedNotifSet.add(pkg)
                }
            }

            val (ok, msg) = BlockerEngine.commitOrUpdatePlan(
                context = reactContext,
                planId = obj.optString("planId", "plan-${System.currentTimeMillis()}"),
                name = obj.optString("name", "Monthly Focus Plan"),
                lockPlan = lockPlan,
                strictMode = obj.optBoolean("strictMode", true),
                blockAllSocial = obj.optBoolean("blockAllSocial", true),
                freezeUpdatesWhileLocked = obj.optBoolean("freezeUpdatesWhileLocked", false),
                networkDnsShieldEnabled = dnsEnabled,
                durationDays = obj.optInt("durationDays", 30),
                activeDaysOfWeek = daysSet,
                rules = rulesMap,
                customBlockedDomains = domainsSet,
                mutedNotificationPackages = mutedNotifSet
            )

            if (ok) {
                ProtectionWatchdogService.ensureRunning(reactContext)
                FocusBloomNotificationListener.sweepBlockedNow(reactContext)
                if (dnsEnabled && VpnService.prepare(reactContext) == null) {
                    FocusDnsVpnService.start(reactContext)
                }
            }

            val res = Arguments.createMap().apply {
                putBoolean("success", ok)
                putString("message", msg)
            }
            promise.resolve(res)
        } catch (e: Exception) {
            promise.reject("COMMIT_PLAN_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun redeemGoldCoinsForExtraMinute(packageName: String, promise: Promise) {
        try {
            val (ok, msg) = BlockerEngine.redeemGoldCoinsForExtraMinute(reactContext, packageName)
            val res = Arguments.createMap().apply {
                putBoolean("success", ok)
                putString("message", msg)
            }
            promise.resolve(res)
        } catch (e: Exception) {
            promise.reject("COIN_REDEEM_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun getNativeSnapshot(promise: Promise) {
        bgExecutor.execute {
            try {
                BlockerEngine.syncWithUsageEvents(reactContext)
                val snap = BlockerEngine.getNativeSnapshotJson(reactContext)
                promise.resolve(snap.toString())
            } catch (e: Exception) {
                promise.reject("SNAPSHOT_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun startFocusSession(durationMinutes: Int, strict: Boolean, promise: Promise) {
        startFocusSessionSeconds(durationMinutes * 60, strict, promise)
    }

    @ReactMethod
    fun startFocusSessionSeconds(durationSeconds: Int, strict: Boolean, promise: Promise) {
        try {
            val session = BlockerEngine.startFocusSessionSeconds(reactContext, durationSeconds, strict)
            ProtectionWatchdogService.ensureRunning(reactContext)
            FocusBloomNotificationListener.sweepBlockedNow(reactContext)
            val res = Arguments.createMap().apply {
                putString("sessionId", session.sessionId)
                putBoolean("strict", session.strict)
                putInt("targetDurationSeconds", session.targetDurationSeconds)
            }
            promise.resolve(res)
        } catch (e: Exception) {
            promise.reject("FOCUS_START_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun endFocusSessionEarly(promise: Promise) {
        val (ok, msg) = BlockerEngine.endFocusSessionEarly(reactContext)
        val res = Arguments.createMap().apply {
            putBoolean("success", ok)
            putString("message", msg)
        }
        promise.resolve(res)
    }

    @ReactMethod
    fun awardHabitXp(habitId: String, habitName: String, promise: Promise) {
        val awarded = BlockerEngine.awardHabitXp(reactContext, habitId, habitName)
        promise.resolve(awarded)
    }

    @ReactMethod
    fun claimDailyQuest(questId: String, label: String, amount: Int, promise: Promise) {
        val awarded = BlockerEngine.claimDailyQuestXp(reactContext, questId, label, amount)
        promise.resolve(awarded)
    }

    @ReactMethod
    fun setThemePreference(mode: String, promise: Promise) {
        BlockerEngine.setThemePreference(reactContext, mode)
        promise.resolve(true)
    }

    @ReactMethod
    fun startBlockingService(promise: Promise) {
        ProtectionWatchdogService.ensureRunning(reactContext)
        promise.resolve(true)
    }

    // ─── Installed Apps Discovery (with Real Icons, Excluding Essential System Apps) ─

    @ReactMethod
    fun getInstalledApps(promise: Promise) {
        bgExecutor.execute {
            try {
                val pm = reactContext.packageManager
                val launcherIntent = Intent(Intent.ACTION_MAIN, null).apply {
                    addCategory(Intent.CATEGORY_LAUNCHER)
                }
                val resolved = pm.queryIntentActivities(launcherIntent, 0)
                val seen = mutableSetOf<String>()
                val arr = Arguments.createArray()

                // Identify default home launcher so we never let user accidentally block their launcher
                val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                val homePkg = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
                    ?.activityInfo?.packageName

                for (info in resolved) {
                    val pkg = info.activityInfo?.packageName ?: continue
                    if (!seen.add(pkg)) continue
                    if (SocialCatalog.isEssentialPackage(pkg)) continue
                    if (pkg == homePkg || pkg == "com.android.settings") continue

                    val label = info.loadLabel(pm)?.toString() ?: pkg
                    val isSocial = SocialCatalog.matchesSocialHeuristic(pkg, label)
                    val iconBase64 = try {
                        drawableToBase64Png(info.loadIcon(pm))
                    } catch (_: Exception) {
                        null
                    }

                    val item = Arguments.createMap().apply {
                        putString("packageName", pkg)
                        putString("name", label)
                        if (iconBase64 != null) putString("icon", iconBase64) else putNull("icon")
                        putBoolean("isSocial", isSocial)
                        putString("groupId", SocialCatalog.entryForPackage(pkg)?.groupId ?: "")
                    }
                    arr.pushMap(item)
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("APPS_ERR", e.message, e)
            }
        }
    }

    // ─── Helpers ───────────────────────────────────────────────────────

    private fun openSettingsIntent(intent: Intent, promise: Promise) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    private fun hasUsageAccess(): Boolean {
        return try {
            val appOps = reactContext.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                appOps.unsafeCheckOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    reactContext.packageName
                )
            } else {
                @Suppress("DEPRECATION")
                appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    reactContext.packageName
                )
            }
            mode == AppOpsManager.MODE_ALLOWED
        } catch (_: Exception) {
            false
        }
    }

    private fun isAccessibilitySettingEnabled(): Boolean {
        return try {
            val enabled = Settings.Secure.getString(
                reactContext.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: return false
            enabled.contains(reactContext.packageName) && enabled.contains("AppBlockerService")
        } catch (_: Exception) {
            false
        }
    }

    private fun isAccessibilityBound(): Boolean {
        return AppBlockerService.instance != null
    }

    private fun hasOverlayPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(reactContext)
        } else {
            true
        }
    }

    private fun hasNotificationAccess(): Boolean {
        return try {
            val enabled = Settings.Secure.getString(
                reactContext.contentResolver,
                "enabled_notification_listeners"
            ) ?: return false
            enabled.contains(reactContext.packageName)
        } catch (_: Exception) {
            false
        }
    }

    private fun isBatteryOptimizationExempt(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = reactContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.isIgnoringBatteryOptimizations(reactContext.packageName) ?: false
        } else {
            true
        }
    }

    private fun hasPostNotificationsPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun canRequestPackageInstalls(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactContext.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    private fun drawableToBase64Png(drawable: Drawable): String? {
        val size = 64
        val bitmap = if (drawable is BitmapDrawable && drawable.bitmap != null) {
            Bitmap.createScaledBitmap(drawable.bitmap, size, size, true)
        } else {
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            drawable.setBounds(0, 0, canvas.width, canvas.height)
            drawable.draw(canvas)
            bmp
        }
        val stream = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 85, stream)
        val encoded = Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP)
        return "data:image/png;base64,$encoded"
    }
}
