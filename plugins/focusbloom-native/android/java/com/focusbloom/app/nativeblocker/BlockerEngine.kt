package com.focusbloom.app.nativeblocker

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.SystemClock
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max

/**
 * BlockerEngine — Authoritative, thread-safe native enforcement engine.
 *
 * Stored in Device-Protected Storage (`createDeviceProtectedStorageContext()`) so Direct Boot
 * (`LOCKED_BOOT_COMPLETED`) never crashes.
 *
 * All DevicePolicyManager Binder IPC is strictly dispatched AFTER releasing `lock` to
 * eliminate main-thread stalls and re-entrancy hazards.
 */
object BlockerEngine {

    private const val TAG = "FocusBlossomEngine"
    private const val PREFS_NAME = "focusbloom_native_engine_v2"
    private const val DAY_MS = 86_400_000L
    private const val CLOCK_DRIFT_TOLERANCE_MS = 3 * 60 * 1000L // 3 minutes

    private val lock = Any()
    private val networkExecutor = Executors.newSingleThreadExecutor()

    @Volatile
    private var lastNetworkCheckElapsedMs: Long = 0L

    data class CommitmentPlan(
        val planId: String,
        val name: String,
        val isLocked: Boolean,
        val strictMode: Boolean,
        val blockAllSocial: Boolean,
        val freezeUpdatesWhileLocked: Boolean,
        val networkDnsShieldEnabled: Boolean,
        val createdAtUtcMs: Long,
        val durationDays: Int,
        val remainingCommitmentMs: Long,
        val anchoredTzOffsetMs: Long,
        val activeDaysOfWeek: Set<Int>, // Calendar.SUNDAY(1)..Calendar.SATURDAY(7)
        val rules: Map<String, Int>, // packageName -> dailyLimitSeconds (0 = fully blocked)
        val customBlockedDomains: Set<String>
    )

    data class BlockDecision(
        val blocked: Boolean,
        val reason: String,
        val displayTitle: String,
        val detailMessage: String,
        val usedSecondsToday: Int,
        val limitSecondsToday: Int
    )

    data class ActiveFocusSession(
        val sessionId: String,
        val strict: Boolean,
        val targetDurationSeconds: Int,
        val remainingMs: Long,
        val endElapsedMs: Long,
        val startBootCount: Int
    )

    private data class PostLockDpmAction(
        val syncPlan: CommitmentPlan? = null,
        val releaseAll: Boolean = false,
        val suspendPackages: Set<String> = emptySet(),
        val markMorningCompleteDay: String? = null,
        val clearStudyPing: Boolean = false
    )

    private fun storageContext(context: Context): Context {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            context.applicationContext.createDeviceProtectedStorageContext()
        } else {
            context.applicationContext
        }
    }

    private fun getPrefs(context: Context): SharedPreferences {
        return storageContext(context).getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    private fun dispatchPostLockDpm(context: Context, action: PostLockDpmAction) {
        if (action.releaseAll) {
            FocusBloomDeviceAdmin.releaseAllRestrictions(context)
        } else if (action.syncPlan != null) {
            FocusBloomDeviceAdmin.syncRestrictions(context, action.syncPlan)
        }
        if (action.suspendPackages.isNotEmpty()) {
            FocusBloomDeviceAdmin.suspendPackagesIfOwner(context, action.suspendPackages)
        }
        if (action.markMorningCompleteDay != null) {
            StudentAlarmEngine.markMorningRoutineComplete(context, action.markMorningCompleteDay)
        }
        if (action.clearStudyPing) {
            StudentAlarmEngine.clearStudyPingSchedule(context)
        }
    }

    fun init(context: Context) {
        val postAction = synchronized(lock) {
            val prefs = getPrefs(context)
            reconcileTimeAndRolloverLocked(context, prefs)
        }
        dispatchPostLockDpm(context, postAction)
        triggerAsyncNetworkTimeCheck(context)
    }

    fun getBootCount(context: Context): Int {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)
            } else {
                0
            }
        } catch (_: Exception) {
            0
        }
    }

    fun isAutoTimeEnabled(context: Context): Boolean {
        return try {
            Settings.Global.getInt(context.contentResolver, Settings.Global.AUTO_TIME, 1) == 1
        } catch (_: Exception) {
            true
        }
    }

    fun isAutoTimeZoneEnabled(context: Context): Boolean {
        return try {
            Settings.Global.getInt(context.contentResolver, Settings.Global.AUTO_TIME_ZONE, 1) == 1
        } catch (_: Exception) {
            true
        }
    }

    fun isUserUnlocked(context: Context): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                val um = context.getSystemService(Context.USER_SERVICE) as? UserManager
                um?.isUserUnlocked ?: true
            } else {
                true
            }
        } catch (_: Exception) {
            false
        }
    }

    // ─── Tracked Suspended Packages Ledger (No Permanent Suspension Leaks) ─

    fun recordSuspendedPackages(context: Context, packages: Collection<String>) {
        if (packages.isEmpty()) return
        synchronized(lock) {
            val prefs = getPrefs(context)
            val set = (prefs.getStringSet("suspended_packages_set", emptySet()) ?: emptySet()).toMutableSet()
            set.addAll(packages)
            prefs.edit().putStringSet("suspended_packages_set", set).apply()
        }
    }

    fun getTrackedSuspendedPackages(context: Context): Set<String> {
        synchronized(lock) {
            return (getPrefs(context).getStringSet("suspended_packages_set", emptySet()) ?: emptySet()).toSet()
        }
    }

    fun clearTrackedSuspendedPackages(context: Context) {
        synchronized(lock) {
            getPrefs(context).edit().remove("suspended_packages_set").apply()
        }
    }

    // ─── Plan Serialization & Strict Monotonic Immutability ────────────

    fun getPlan(context: Context): CommitmentPlan? {
        val (plan, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)
            Pair(readPlanLocked(prefs), action)
        }
        dispatchPostLockDpm(context, postAction)
        return plan
    }

    private fun readPlanLocked(prefs: SharedPreferences): CommitmentPlan? {
        val raw = prefs.getString("plan_json", null) ?: return null
        return try {
            val obj = JSONObject(raw)
            val rulesObj = obj.optJSONObject("rules") ?: JSONObject()
            val rulesMap = mutableMapOf<String, Int>()
            val keys = rulesObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                rulesMap[k] = rulesObj.optInt(k, 0).coerceAtLeast(0)
            }

            val daysArr = obj.optJSONArray("activeDaysOfWeek")
            val daysSet = mutableSetOf<Int>()
            if (daysArr != null && daysArr.length() > 0) {
                for (i in 0 until daysArr.length()) {
                    daysSet.add(daysArr.optInt(i))
                }
            } else {
                daysSet.addAll(listOf(1, 2, 3, 4, 5, 6, 7))
            }

            val domainsArr = obj.optJSONArray("customBlockedDomains")
            val domainsSet = mutableSetOf<String>()
            if (domainsArr != null) {
                for (i in 0 until domainsArr.length()) {
                    val d = SocialCatalog.normalizeHost(domainsArr.optString(i, ""))
                    if (d.isNotEmpty()) domainsSet.add(d)
                }
            }

            CommitmentPlan(
                planId = obj.optString("planId", "plan-default"),
                name = obj.optString("name", "Focus Plan"),
                isLocked = obj.optBoolean("isLocked", false),
                strictMode = obj.optBoolean("strictMode", true),
                blockAllSocial = obj.optBoolean("blockAllSocial", true),
                freezeUpdatesWhileLocked = obj.optBoolean("freezeUpdatesWhileLocked", false),
                networkDnsShieldEnabled = obj.optBoolean("networkDnsShieldEnabled", false),
                createdAtUtcMs = obj.optLong("createdAtUtcMs", System.currentTimeMillis()),
                durationDays = obj.optInt("durationDays", 30),
                remainingCommitmentMs = obj.optLong("remainingCommitmentMs", 0L).coerceAtLeast(0L),
                anchoredTzOffsetMs = obj.optLong("anchoredTzOffsetMs", TimeZone.getDefault().getOffset(System.currentTimeMillis()).toLong()),
                activeDaysOfWeek = daysSet,
                rules = rulesMap,
                customBlockedDomains = domainsSet
            )
        } catch (e: Exception) {
            Log.e(TAG, "Failed to parse plan_json", e)
            null
        }
    }

    private fun writePlanLocked(prefs: SharedPreferences, plan: CommitmentPlan?) {
        if (plan == null) {
            prefs.edit().remove("plan_json").apply()
            return
        }
        val obj = JSONObject().apply {
            put("planId", plan.planId)
            put("name", plan.name)
            put("isLocked", plan.isLocked)
            put("strictMode", plan.strictMode)
            put("blockAllSocial", plan.blockAllSocial)
            put("freezeUpdatesWhileLocked", plan.freezeUpdatesWhileLocked)
            put("networkDnsShieldEnabled", plan.networkDnsShieldEnabled)
            put("createdAtUtcMs", plan.createdAtUtcMs)
            put("durationDays", plan.durationDays)
            put("remainingCommitmentMs", plan.remainingCommitmentMs)
            put("anchoredTzOffsetMs", plan.anchoredTzOffsetMs)

            val daysArr = JSONArray()
            plan.activeDaysOfWeek.sorted().forEach { daysArr.put(it) }
            put("activeDaysOfWeek", daysArr)

            val rulesObj = JSONObject()
            plan.rules.forEach { (pkg, sec) -> rulesObj.put(pkg, sec) }
            put("rules", rulesObj)

            val domArr = JSONArray()
            plan.customBlockedDomains.sorted().forEach { domArr.put(it) }
            put("customBlockedDomains", domArr)
        }
        prefs.edit().putString("plan_json", obj.toString()).apply()
    }

    private fun friendlyAppName(context: Context, packageName: String): String {
        SocialCatalog.entryForPackage(packageName)?.let { return it.displayName }
        return try {
            val ai = context.packageManager.getApplicationInfo(packageName, 0)
            context.packageManager.getApplicationLabel(ai)?.toString() ?: "that app"
        } catch (_: Exception) {
            "that app"
        }
    }

    /**
     * Save or tighten a commitment plan.
     * Enforces FULL native monotonic immutability (including implicit `blockAllSocial` & sibling rules!).
     */
    fun commitOrUpdatePlan(
        context: Context,
        planId: String,
        name: String,
        lockPlan: Boolean,
        strictMode: Boolean,
        blockAllSocial: Boolean,
        freezeUpdatesWhileLocked: Boolean,
        networkDnsShieldEnabled: Boolean,
        durationDays: Int,
        activeDaysOfWeek: Set<Int>,
        rules: Map<String, Int>,
        customBlockedDomains: Set<String>
    ): Pair<Boolean, String> {
        var postAction = PostLockDpmAction()
        val result: Pair<Boolean, String> = synchronized(lock) {
            val prefs = getPrefs(context)
            val reconcileAction = reconcileTimeAndRolloverLocked(context, prefs)
            val existing = readPlanLocked(prefs)
            val systemNetUtc = getSystemNetworkUtcMsOrNull()
            val nowUtc = systemNetUtc ?: getTrustedUtcMsLocked(context, prefs)
            val requestedDurationMs = durationDays.coerceIn(1, 365).toLong() * DAY_MS

            val sanitizedRules = rules
                .filterKeys { !SocialCatalog.isEssentialPackage(it) }
                .mapValues { it.value.coerceAtLeast(0) }
            val sanitizedDomains = customBlockedDomains
                .map { SocialCatalog.normalizeHost(it) }
                .filter { it.isNotEmpty() && it.contains('.') }
                .toSet()
            val sanitizedDays = if (activeDaysOfWeek.isEmpty()) setOf(1, 2, 3, 4, 5, 6, 7) else activeDaysOfWeek

            if (existing != null && existing.isLocked && existing.remainingCommitmentMs > 0L) {
                if (!lockPlan) {
                    postAction = reconcileAction
                    return@synchronized Pair(false, "Cannot unlock an active strict commitment before it ends.")
                }
                if (existing.strictMode && !strictMode) {
                    postAction = reconcileAction
                    return@synchronized Pair(false, "Cannot turn off Strict Mode while a plan is locked.")
                }
                if (existing.blockAllSocial && !blockAllSocial) {
                    postAction = reconcileAction
                    return@synchronized Pair(false, "Cannot turn off Block All Social Media while locked.")
                }
                if (existing.freezeUpdatesWhileLocked && !freezeUpdatesWhileLocked) {
                    postAction = reconcileAction
                    return@synchronized Pair(false, "Cannot unfreeze updates while locked.")
                }
                if (existing.networkDnsShieldEnabled && !networkDnsShieldEnabled) {
                    postAction = reconcileAction
                    return@synchronized Pair(false, "Cannot turn off Network Domain Shield while locked.")
                }
                if (!sanitizedDays.containsAll(existing.activeDaysOfWeek)) {
                    postAction = reconcileAction
                    return@synchronized Pair(false, "Cannot remove scheduled days while locked. You can only add days.")
                }
                if (!sanitizedDomains.containsAll(existing.customBlockedDomains)) {
                    postAction = reconcileAction
                    return@synchronized Pair(false, "Cannot remove blocked websites while locked.")
                }
                // Check all previously explicit rules are kept & never increased
                for ((pkg, oldLimit) in existing.rules) {
                    val newLimit = sanitizedRules[pkg]
                    if (newLimit == null) {
                        postAction = reconcileAction
                        return@synchronized Pair(false, "Cannot remove ${friendlyAppName(context, pkg)} from a locked plan.")
                    }
                    if (newLimit > oldLimit) {
                        postAction = reconcileAction
                        return@synchronized Pair(false, "Cannot increase daily limit for ${friendlyAppName(context, pkg)} while locked.")
                    }
                }
                // CRITICAL (B1): Also check EVERY incoming rule against effective existing limit
                // (closes implicit `blockAllSocial` 0s bypass & sibling package override!)
                for ((pkg, newLimit) in sanitizedRules) {
                    val effectiveOld = resolveDailyLimitSecondsLocked(context, existing, pkg)
                    if (effectiveOld != null && newLimit > effectiveOld) {
                        postAction = reconcileAction
                        return@synchronized Pair(
                            false,
                            "Cannot increase daily limit for ${friendlyAppName(context, pkg)} while locked."
                        )
                    }
                }

                val newRemainingMs = if (durationDays > 0) {
                    max(existing.remainingCommitmentMs, requestedDurationMs)
                } else {
                    existing.remainingCommitmentMs
                }
                val tightened = existing.copy(
                    name = name.ifBlank { existing.name },
                    strictMode = existing.strictMode || strictMode,
                    blockAllSocial = existing.blockAllSocial || blockAllSocial,
                    freezeUpdatesWhileLocked = existing.freezeUpdatesWhileLocked || freezeUpdatesWhileLocked,
                    networkDnsShieldEnabled = existing.networkDnsShieldEnabled || networkDnsShieldEnabled,
                    durationDays = if (durationDays > 0) max(existing.durationDays, durationDays) else existing.durationDays,
                    remainingCommitmentMs = newRemainingMs,
                    activeDaysOfWeek = existing.activeDaysOfWeek + sanitizedDays,
                    rules = sanitizedRules,
                    customBlockedDomains = existing.customBlockedDomains + sanitizedDomains
                )
                writePlanLocked(prefs, tightened)
                mirrorHiddenVaultLocked(context, prefs, readUsageMapLocked(prefs))
                postAction = PostLockDpmAction(syncPlan = tightened)
                return@synchronized Pair(true, "Locked plan tightened.")
            }

            val anchoredTz = TimeZone.getDefault().getOffset(nowUtc).toLong()
            val newPlan = CommitmentPlan(
                planId = planId.ifBlank { "plan-$nowUtc" },
                name = name.ifBlank { "Focus Plan" },
                isLocked = lockPlan,
                strictMode = strictMode,
                blockAllSocial = blockAllSocial,
                freezeUpdatesWhileLocked = freezeUpdatesWhileLocked,
                networkDnsShieldEnabled = networkDnsShieldEnabled,
                createdAtUtcMs = nowUtc,
                durationDays = durationDays.coerceIn(1, 365),
                remainingCommitmentMs = if (lockPlan) requestedDurationMs else 0L,
                anchoredTzOffsetMs = anchoredTz,
                activeDaysOfWeek = sanitizedDays,
                rules = sanitizedRules,
                customBlockedDomains = sanitizedDomains
            )
            writePlanLocked(prefs, newPlan)
            if (lockPlan) {
                mirrorHiddenVaultLocked(context, prefs, readUsageMapLocked(prefs))
            }
            // Anchor clock cleanly; mark network-verified ONLY if we obtained verified network UTC!
            anchorClockLocked(
                context = context,
                prefs = prefs,
                trustedUtcMs = nowUtc,
                resetLogicalDayIfUnset = true,
                networkVerified = (systemNetUtc != null),
                clearPendingRebootSync = true
            )
            if (lockPlan) {
                postAction = PostLockDpmAction(syncPlan = newPlan)
            }
            Pair(true, if (lockPlan) "Plan locked." else "Plan saved.")
        }

        dispatchPostLockDpm(context, postAction)
        if (lockPlan && result.first) {
            triggerAsyncNetworkTimeCheck(context, force = true)
        }
        return result
    }

    fun isPlanActivelyLocked(context: Context): Boolean {
        val plan = getPlan(context) ?: return false
        return plan.isLocked && plan.remainingCommitmentMs > 0L
    }

    fun isStrictProtectionActive(context: Context): Boolean {
        if (isPlanActivelyLocked(context)) return true
        val focus = getActiveFocusSession(context)
        return focus != null && focus.strict
    }

    // ─── Time, Timezone & Cross-Reboot Tamper Protection (B2 Closed) ───

    private fun anchorClockLocked(
        context: Context,
        prefs: SharedPreferences,
        trustedUtcMs: Long,
        resetLogicalDayIfUnset: Boolean,
        networkVerified: Boolean,
        clearPendingRebootSync: Boolean
    ) {
        val bootCount = getBootCount(context)
        val elapsed = SystemClock.elapsedRealtime()
        val plan = readPlanLocked(prefs)
        val tzOffset = plan?.anchoredTzOffsetMs ?: TimeZone.getDefault().getOffset(trustedUtcMs).toLong()
        val computedDayIndex = (trustedUtcMs + tzOffset) / DAY_MS

        val edit = prefs.edit()
            .putLong("anchor_utc_ms", trustedUtcMs)
            .putLong("anchor_elapsed_ms", elapsed)
            .putInt("anchor_boot_count", bootCount)
            .putLong("last_tick_elapsed_ms", elapsed)
            .putLong("last_known_utc_ms", trustedUtcMs)
            .putBoolean("clock_network_verified", networkVerified)

        if (clearPendingRebootSync) {
            edit.putBoolean("pending_reboot_network_sync", false)
        }

        if (resetLogicalDayIfUnset || !prefs.contains("logical_day_index")) {
            val prevIdx = if (prefs.contains("logical_day_index")) prefs.getLong("logical_day_index", computedDayIndex) else computedDayIndex
            val monotonicIdx = max(prevIdx, computedDayIndex)
            edit.putLong("logical_day_index", monotonicIdx)
            edit.putLong("logical_day_start_utc_ms", monotonicIdx * DAY_MS - tzOffset)
        }
        edit.apply()
    }

    private fun getTrustedUtcMsLocked(context: Context, prefs: SharedPreferences): Long {
        val wallNow = System.currentTimeMillis()
        val anchorUtc = prefs.getLong("anchor_utc_ms", 0L)
        if (anchorUtc == 0L) return wallNow

        val bootCount = getBootCount(context)
        val anchorBoot = prefs.getInt("anchor_boot_count", -1)
        val elapsedNow = SystemClock.elapsedRealtime()
        val anchorElapsed = prefs.getLong("anchor_elapsed_ms", elapsedNow)

        return if (bootCount == anchorBoot && elapsedNow >= anchorElapsed) {
            anchorUtc + (elapsedNow - anchorElapsed)
        } else {
            max(prefs.getLong("last_known_utc_ms", anchorUtc), anchorUtc)
        }
    }

    fun reconcileTimeAndRollover(context: Context) {
        val postAction = synchronized(lock) {
            val prefs = getPrefs(context)
            reconcileTimeAndRolloverLocked(context, prefs)
        }
        dispatchPostLockDpm(context, postAction)
    }

    private fun reconcileTimeAndRolloverLocked(context: Context, prefs: SharedPreferences): PostLockDpmAction {
        val wallNow = System.currentTimeMillis()
        val elapsedNow = SystemClock.elapsedRealtime()
        val bootCount = getBootCount(context)

        val anchorUtc = prefs.getLong("anchor_utc_ms", 0L)
        if (anchorUtc == 0L) {
            val netUtc = getSystemNetworkUtcMsOrNull()
            anchorClockLocked(
                context = context,
                prefs = prefs,
                trustedUtcMs = netUtc ?: wallNow,
                resetLogicalDayIfUnset = true,
                networkVerified = (netUtc != null),
                clearPendingRebootSync = true
            )
            return PostLockDpmAction()
        }

        val anchorBoot = prefs.getInt("anchor_boot_count", -1)
        val anchorElapsed = prefs.getLong("anchor_elapsed_ms", elapsedNow)
        val lastTickElapsed = prefs.getLong("last_tick_elapsed_ms", elapsedNow)
        val wasNetworkVerified = prefs.getBoolean("clock_network_verified", false)
        val plan = readPlanLocked(prefs)
        val isLocked = plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L

        var tampered = prefs.getBoolean("clock_tampered", false)
        var verifiedDeltaMs = 0L

        if (bootCount == anchorBoot && elapsedNow >= lastTickElapsed) {
            // Same boot: pure monotonic delta is 100% immune to clock manipulation
            verifiedDeltaMs = elapsedNow - lastTickElapsed
            val expectedWall = anchorUtc + (elapsedNow - anchorElapsed)
            val drift = abs(wallNow - expectedWall)

            if (isLocked && (drift > CLOCK_DRIFT_TOLERANCE_MS || !isAutoTimeEnabled(context) || !isAutoTimeZoneEnabled(context))) {
                if (!tampered) {
                    recordTamperEventLocked(prefs, "clock_or_timezone_tamper", "Detected clock drift (${drift / 1000}s) or manual time/timezone")
                }
                tampered = true
            } else if (drift <= CLOCK_DRIFT_TOLERANCE_MS && isAutoTimeEnabled(context) && isAutoTimeZoneEnabled(context)) {
                tampered = false
            }
        } else {
            // Reboot occurred!
            val networkUtc = getSystemNetworkUtcMsOrNull()
            val lastKnownUtc = prefs.getLong("last_known_utc_ms", anchorUtc)

            if (networkUtc != null && networkUtc >= lastKnownUtc) {
                // CRITICAL (B2): Only credit cross-reboot delta if clock was ALREADY network-verified before reboot!
                verifiedDeltaMs = if (wasNetworkVerified) (networkUtc - lastKnownUtc).coerceAtLeast(0L) else 0L
                anchorClockLocked(
                    context = context,
                    prefs = prefs,
                    trustedUtcMs = networkUtc,
                    resetLogicalDayIfUnset = false,
                    networkVerified = true,
                    clearPendingRebootSync = true
                )
                tampered = isLocked && (!isAutoTimeEnabled(context) || !isAutoTimeZoneEnabled(context))
            } else {
                // Offline reboot: fail closed, mark pending reboot sync (only eligible if wasNetworkVerified!)
                verifiedDeltaMs = 0L
                val safeUtc = max(lastKnownUtc, anchorUtc)
                prefs.edit()
                    .putLong("anchor_utc_ms", safeUtc)
                    .putLong("anchor_elapsed_ms", elapsedNow)
                    .putInt("anchor_boot_count", bootCount)
                    .putLong("last_tick_elapsed_ms", elapsedNow)
                    .putBoolean("pending_reboot_network_sync", wasNetworkVerified)
                    .putLong("pre_reboot_verified_utc_ms", if (wasNetworkVerified) safeUtc else 0L)
                    .apply()
                if (isLocked && (wallNow < lastKnownUtc - CLOCK_DRIFT_TOLERANCE_MS || !isAutoTimeEnabled(context))) {
                    tampered = true
                    recordTamperEventLocked(prefs, "reboot_clock_tamper", "Unverified clock change across reboot")
                }
            }
        }

        val focusJustCompleted = updateActiveFocusSessionClockLocked(context, prefs, verifiedDeltaMs)

        val currentTrustedUtc = getTrustedUtcMsLocked(context, prefs)
        val edit = prefs.edit()
            .putLong("last_tick_elapsed_ms", elapsedNow)
            .putBoolean("clock_tampered", tampered)
            .putLong("last_known_utc_ms", max(prefs.getLong("last_known_utc_ms", 0L), currentTrustedUtc))

        var updatedPlan = plan
        var postAction = PostLockDpmAction(
            markMorningCompleteDay = if (focusJustCompleted) dayIndexToKey(prefs.getLong("logical_day_index", currentTrustedUtc / DAY_MS)) else null,
            clearStudyPing = focusJustCompleted
        )

        if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L && verifiedDeltaMs > 0L) {
            val newRemaining = (plan.remainingCommitmentMs - verifiedDeltaMs).coerceAtLeast(0L)
            updatedPlan = if (newRemaining == 0L) {
                markPlanCompletedForXpLocked(prefs, plan)
                plan.copy(isLocked = false, remainingCommitmentMs = 0L)
            } else {
                plan.copy(remainingCommitmentMs = newRemaining)
            }
            writePlanLocked(prefs, updatedPlan)
            if (!updatedPlan.isLocked) {
                postAction = postAction.copy(releaseAll = true)
            }
        }

        val tzOffset = updatedPlan?.anchoredTzOffsetMs ?: TimeZone.getDefault().getOffset(currentTrustedUtc).toLong()
        val storedDayIndex = prefs.getLong("logical_day_index", (currentTrustedUtc + tzOffset) / DAY_MS)
        val storedDayStartUtc = prefs.getLong("logical_day_start_utc_ms", storedDayIndex * DAY_MS - tzOffset)
        val candidateDayIndex = (currentTrustedUtc + tzOffset) / DAY_MS

        if (!tampered && candidateDayIndex > storedDayIndex && (currentTrustedUtc - storedDayStartUtc) >= DAY_MS) {
            val previousDayKey = dayIndexToKey(storedDayIndex)
            evaluateDailyComplianceXpLocked(prefs, previousDayKey, updatedPlan)
            edit.putLong("logical_day_index", candidateDayIndex)
            edit.putLong("logical_day_start_utc_ms", candidateDayIndex * DAY_MS - tzOffset)
            edit.remove("usage_seconds_json")
            edit.putInt("tamper_events_today", 0)
            edit.putInt("blocked_attempts_today", 0)
            edit.apply()

            if (updatedPlan != null && updatedPlan.isLocked) {
                postAction = postAction.copy(syncPlan = updatedPlan)
            }
        } else {
            edit.apply()
        }

        return postAction
    }

    private fun getSystemNetworkUtcMsOrNull(): Long? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                SystemClock.currentNetworkTimeClock().millis()
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Verified HTTPS Date check (strict TLS):
     * - If `clock_network_verified == false` (plan was locked offline): re-anchors WITHOUT
     *   subtracting any `netMs - lastKnown` jump (closes pre-lock clock rollback exploit B2!).
     * - Only credits offline reboot delta when `pending_reboot_network_sync == true` AND clock
     *   was ALREADY network-verified prior to reboot!
     */
    fun triggerAsyncNetworkTimeCheck(context: Context, force: Boolean = false) {
        val elapsedNow = SystemClock.elapsedRealtime()
        if (!force && lastNetworkCheckElapsedMs > 0L && elapsedNow - lastNetworkCheckElapsedMs < 5 * 60 * 1000L) {
            return
        }
        lastNetworkCheckElapsedMs = elapsedNow

        networkExecutor.execute {
            val netMs = fetchVerifiedHttpsDateMs() ?: return@execute
            val postAction = synchronized(lock) {
                val prefs = getPrefs(context)
                val wasVerified = prefs.getBoolean("clock_network_verified", false)
                val pendingReboot = prefs.getBoolean("pending_reboot_network_sync", false)
                val preRebootUtc = prefs.getLong("pre_reboot_verified_utc_ms", 0L)
                val lastKnown = prefs.getLong("last_known_utc_ms", 0L)

                var action = PostLockDpmAction()

                if (!wasVerified) {
                    // First network verification after an offline lock: re-anchor ONLY, zero commitment deduction!
                    anchorClockLocked(
                        context = context,
                        prefs = prefs,
                        trustedUtcMs = netMs,
                        resetLogicalDayIfUnset = false,
                        networkVerified = true,
                        clearPendingRebootSync = true
                    )
                } else if (pendingReboot && preRebootUtc > 0L && netMs >= preRebootUtc) {
                    // Genuine verified offline-reboot progression: credit elapsed real-world time
                    val offlineDelta = (netMs - preRebootUtc).coerceAtLeast(0L)
                    val elapsedThisBoot = SystemClock.elapsedRealtime()
                    val uncreditedDelta = (offlineDelta - elapsedThisBoot).coerceAtLeast(0L)
                    val plan = readPlanLocked(prefs)
                    if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L && uncreditedDelta > 0L) {
                        val newRemaining = (plan.remainingCommitmentMs - uncreditedDelta).coerceAtLeast(0L)
                        val updated = if (newRemaining == 0L) {
                            markPlanCompletedForXpLocked(prefs, plan)
                            plan.copy(isLocked = false, remainingCommitmentMs = 0L)
                        } else {
                            plan.copy(remainingCommitmentMs = newRemaining)
                        }
                        writePlanLocked(prefs, updated)
                        if (!updated.isLocked) {
                            action = PostLockDpmAction(releaseAll = true)
                        }
                    }
                    anchorClockLocked(
                        context = context,
                        prefs = prefs,
                        trustedUtcMs = netMs,
                        resetLogicalDayIfUnset = false,
                        networkVerified = true,
                        clearPendingRebootSync = true
                    )
                } else if (netMs >= lastKnown) {
                    // Same boot, already verified: simply refresh anchor without altering remainingCommitmentMs
                    // (monotonic elapsedRealtime handles same-boot countdown accurately!)
                    anchorClockLocked(
                        context = context,
                        prefs = prefs,
                        trustedUtcMs = netMs,
                        resetLogicalDayIfUnset = false,
                        networkVerified = true,
                        clearPendingRebootSync = true
                    )
                }

                val reconcileAction = reconcileTimeAndRolloverLocked(context, prefs)
                if (action.releaseAll || reconcileAction.releaseAll) {
                    PostLockDpmAction(releaseAll = true)
                } else {
                    reconcileAction.takeIf { it.syncPlan != null } ?: action
                }
            }
            dispatchPostLockDpm(context, postAction)
        }
    }

    private fun fetchVerifiedHttpsDateMs(): Long? {
        val endpoints = listOf("https://cloudflare.com", "https://www.google.com")
        for (urlStr in endpoints) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "HEAD"
                    connectTimeout = 5000
                    readTimeout = 5000
                    instanceFollowRedirects = false
                }
                val dateMs = conn.date
                if (dateMs > 1_700_000_000_000L) {
                    return dateMs
                }
            } catch (_: Exception) {
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    fun getTrustedTimeTuple(context: Context): Triple<Long, Long, String> {
        val (tuple, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)
            val plan = readPlanLocked(prefs)
            val utc = getTrustedUtcMsLocked(context, prefs)
            val tz = plan?.anchoredTzOffsetMs ?: TimeZone.getDefault().getOffset(utc).toLong()
            val idx = prefs.getLong("logical_day_index", (utc + tz) / DAY_MS)
            Pair(Triple(utc, tz, dayIndexToKey(idx)), action)
        }
        dispatchPostLockDpm(context, postAction)
        return tuple
    }

    fun getLogicalDayKey(context: Context): String {
        return getTrustedTimeTuple(context).third
    }

    fun isClockTampered(context: Context): Boolean {
        synchronized(lock) {
            return getPrefs(context).getBoolean("clock_tampered", false)
        }
    }

    private fun dayIndexToKey(dayIndex: Long): String {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.timeInMillis = dayIndex * DAY_MS
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        )
    }

    private fun isTodayInPlanScheduleLocked(prefs: SharedPreferences, plan: CommitmentPlan): Boolean {
        val idx = prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS)
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.timeInMillis = idx * DAY_MS
        val dow = cal.get(Calendar.DAY_OF_WEEK)
        return plan.activeDaysOfWeek.contains(dow)
    }

    // ─── Active Focus Session (Survives Reboots — M1 Fixed) ────────────

    fun startFocusSession(context: Context, durationMinutes: Int, strict: Boolean): ActiveFocusSession {
        return startFocusSessionSeconds(context, durationMinutes.coerceIn(1, 1440) * 60, strict)
    }

    fun startFocusSessionSeconds(context: Context, durationSeconds: Int, strict: Boolean): ActiveFocusSession {
        synchronized(lock) {
            val prefs = getPrefs(context)
            val existing = getActiveFocusSessionLocked(context, prefs)
            if (existing != null && existing.strict) {
                return existing
            }
            val nowElapsed = SystemClock.elapsedRealtime()
            val sec = durationSeconds.coerceIn(30, 86_400)
            val durMs = sec * 1000L
            val boot = getBootCount(context)
            val session = ActiveFocusSession(
                sessionId = "focus-${System.currentTimeMillis()}",
                strict = strict,
                targetDurationSeconds = sec,
                remainingMs = durMs,
                endElapsedMs = nowElapsed + durMs,
                startBootCount = boot
            )
            prefs.edit()
                .putString("focus_session_id", session.sessionId)
                .putBoolean("focus_session_strict", session.strict)
                .putInt("focus_session_target_sec", session.targetDurationSeconds)
                .putLong("focus_session_remaining_ms", durMs)
                .putLong("focus_session_end_elapsed", session.endElapsedMs)
                .putInt("focus_session_boot_count", boot)
                .apply()
            return session
        }
    }

    fun endFocusSessionEarly(context: Context): Pair<Boolean, String> {
        val res = synchronized(lock) {
            val prefs = getPrefs(context)
            val active = getActiveFocusSessionLocked(context, prefs) ?: return@synchronized Pair(true, "No active session.")
            if (active.strict) {
                return@synchronized Pair(false, "Strict Focus Session cannot be ended early.")
            }
            clearFocusSessionLocked(prefs)
            Pair(true, "Focus session ended early (XP forfeited).")
        }
        if (res.first) {
            StudentAlarmEngine.clearStudyPingSchedule(context)
        }
        return res
    }

    fun getActiveFocusSession(context: Context): ActiveFocusSession? {
        var completedDayKey: String? = null
        val session = synchronized(lock) {
            val prefs = getPrefs(context)
            val active = getActiveFocusSessionLocked(context, prefs)
            if (active == null && prefs.getBoolean("focus_just_completed", false)) {
                prefs.edit().remove("focus_just_completed").apply()
                completedDayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
            }
            active
        }
        if (completedDayKey != null) {
            StudentAlarmEngine.markMorningRoutineComplete(context, completedDayKey!!)
            StudentAlarmEngine.clearStudyPingSchedule(context)
        }
        return session
    }

    private fun updateActiveFocusSessionClockLocked(
        context: Context,
        prefs: SharedPreferences,
        verifiedDeltaMs: Long
    ): Boolean {
        val id = prefs.getString("focus_session_id", null) ?: return false
        val currentBoot = getBootCount(context)
        val storedBoot = prefs.getInt("focus_session_boot_count", -1)
        val storedRemaining = prefs.getLong("focus_session_remaining_ms", 0L)
        val targetSec = prefs.getInt("focus_session_target_sec", 0)
        val nowElapsed = SystemClock.elapsedRealtime()

        val newRemaining = if (storedBoot == currentBoot) {
            max(0L, prefs.getLong("focus_session_end_elapsed", 0L) - nowElapsed)
        } else {
            (storedRemaining - verifiedDeltaMs).coerceAtLeast(0L)
        }

        if (newRemaining <= 0L) {
            if (targetSec >= 600) {
                awardFocusSessionXpLocked(prefs, id, targetSec / 60)
            }
            clearFocusSessionLocked(prefs)
            return true
        } else {
            prefs.edit()
                .putLong("focus_session_remaining_ms", newRemaining)
                .putLong("focus_session_end_elapsed", nowElapsed + newRemaining)
                .putInt("focus_session_boot_count", currentBoot)
                .apply()
            return false
        }
    }

    private fun getActiveFocusSessionLocked(context: Context, prefs: SharedPreferences): ActiveFocusSession? {
        val id = prefs.getString("focus_session_id", null) ?: return null
        val currentBoot = getBootCount(context)
        val storedBoot = prefs.getInt("focus_session_boot_count", -1)
        val targetSec = prefs.getInt("focus_session_target_sec", 0)
        val strict = prefs.getBoolean("focus_session_strict", true)
        val nowElapsed = SystemClock.elapsedRealtime()

        val remainingMs = if (storedBoot == currentBoot) {
            max(0L, prefs.getLong("focus_session_end_elapsed", 0L) - nowElapsed)
        } else {
            val persistedRem = prefs.getLong("focus_session_remaining_ms", 0L).coerceAtLeast(0L)
            if (persistedRem > 0L) {
                prefs.edit()
                    .putInt("focus_session_boot_count", currentBoot)
                    .putLong("focus_session_end_elapsed", nowElapsed + persistedRem)
                    .apply()
            }
            persistedRem
        }

        if (remainingMs <= 0L) {
            if (targetSec >= 600) {
                awardFocusSessionXpLocked(prefs, id, targetSec / 60)
                prefs.edit().putBoolean("focus_just_completed", true).apply()
            }
            clearFocusSessionLocked(prefs)
            return null
        }

        prefs.edit().putLong("focus_session_remaining_ms", remainingMs).apply()
        return ActiveFocusSession(id, strict, targetSec, remainingMs, nowElapsed + remainingMs, currentBoot)
    }

    private fun clearFocusSessionLocked(prefs: SharedPreferences) {
        prefs.edit()
            .remove("focus_session_id")
            .remove("focus_session_strict")
            .remove("focus_session_target_sec")
            .remove("focus_session_remaining_ms")
            .remove("focus_session_end_elapsed")
            .remove("focus_session_boot_count")
            .apply()
    }

    // ─── Usage Quota Accounting & Blocking Decisions ───────────────────

    fun getUsageSecondsMap(context: Context): Map<String, Int> {
        val (map, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)
            Pair(readUsageMapLocked(prefs), action)
        }
        dispatchPostLockDpm(context, postAction)
        return map
    }

    /**
     * Aggregated daily used seconds across sibling packages (e.g., Instagram + Instagram Lite).
     */
    fun getGroupUsedSeconds(context: Context, packageName: String, usageSnapshot: Map<String, Int>? = null): Int {
        val usage = usageSnapshot ?: getUsageSecondsMap(context)
        val entry = SocialCatalog.entryForPackage(packageName)
        return if (entry != null) {
            entry.packages.sumOf { usage[it] ?: 0 }
        } else {
            usage[packageName] ?: 0
        }
    }

    private fun readUsageMapLocked(prefs: SharedPreferences): MutableMap<String, Int> {
        val raw = prefs.getString("usage_seconds_json", null) ?: return mutableMapOf()
        val result = mutableMapOf<String, Int>()
        try {
            val obj = JSONObject(raw)
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                result[k] = obj.optInt(k, 0).coerceAtLeast(0)
            }
        } catch (_: Exception) {
        }
        return result
    }

    private fun writeUsageMapLocked(prefs: SharedPreferences, map: Map<String, Int>, context: Context? = null) {
        val obj = JSONObject()
        map.forEach { (k, v) -> obj.put(k, v) }
        prefs.edit().putString("usage_seconds_json", obj.toString()).apply()
        if (context != null) {
            mirrorHiddenVaultLocked(context, prefs, map)
        }
    }

    private fun hiddenVaultFile(context: Context): File {
        return File(storageContext(context).filesDir, ".fb_guard_vault")
    }

    private fun readHiddenVaultLocked(context: Context): JSONObject {
        return try {
            val f = hiddenVaultFile(context)
            if (f.exists()) JSONObject(f.readText()) else JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun mirrorHiddenVaultLocked(
        context: Context,
        prefs: SharedPreferences,
        usage: Map<String, Int>
    ) {
        try {
            val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
            val plan = readPlanLocked(prefs)
            val existing = readHiddenVaultLocked(context)
            val prevDay = existing.optString("dayKey", "")
            val floorObj = if (prevDay == dayKey) {
                existing.optJSONObject("usageFloor") ?: JSONObject()
            } else {
                JSONObject()
            }
            for ((pkg, sec) in usage) {
                val prev = floorObj.optInt(pkg, 0)
                if (sec > prev) floorObj.put(pkg, sec)
            }
            val rulesObj = existing.optJSONObject("rememberedRules") ?: JSONObject()
            if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L) {
                for ((pkg, limit) in plan.rules) {
                    val prev = if (rulesObj.has(pkg)) rulesObj.optInt(pkg, limit) else limit
                    rulesObj.put(pkg, minOf(prev, limit))
                }
            }
            val vault = JSONObject().apply {
                put("dayKey", dayKey)
                put("usageFloor", floorObj)
                put("rememberedRules", rulesObj)
                put("planId", plan?.planId ?: existing.optString("planId", ""))
                put("updatedAtMs", System.currentTimeMillis())
            }
            hiddenVaultFile(context).writeText(vault.toString())
        } catch (_: Exception) {
        }
    }

    /**
     * Triggered when any app is uninstalled.
     * - Increments `installed_apps_version` so JS refreshes its app list live.
     * - If a guarded app is uninstalled while a locked plan is active, preserves its exact
     *   daily usage floor and rule inside the hidden vault so uninstalling + reinstalling
     *   NEVER resets its daily timer or bypasses the lock!
     */
    fun onPackageRemoved(context: Context, packageName: String, replacing: Boolean) {
        if (packageName.isBlank() || packageName == context.packageName) return
        val postAction = synchronized(lock) {
            val prefs = getPrefs(context)
            val reconcileAction = reconcileTimeAndRolloverLocked(context, prefs)
            val nextVer = prefs.getInt("installed_apps_version", 1) + 1
            val edit = prefs.edit().putInt("installed_apps_version", nextVer)

            if (!replacing) {
                val plan = readPlanLocked(prefs)
                val usage = readUsageMapLocked(prefs)
                val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
                if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L) {
                    val limit = resolveDailyLimitSecondsLocked(context, plan, packageName)
                    if (limit != null) {
                        val uninstalled = (prefs.getStringSet("uninstalled_guarded_packages", emptySet()) ?: emptySet()).toMutableSet()
                        uninstalled.add(packageName)
                        edit.putStringSet("uninstalled_guarded_packages", uninstalled)

                        val ledger = try {
                            JSONObject(prefs.getString("hidden_deleted_rules_json", "{}") ?: "{}")
                        } catch (_: Exception) {
                            JSONObject()
                        }
                        ledger.put(
                            packageName,
                            JSONObject().apply {
                                put("planId", plan.planId)
                                put("limitSec", limit)
                                put("usedSec", usage[packageName] ?: 0)
                                put("dayKey", dayKey)
                                put("uninstalledAtMs", System.currentTimeMillis())
                            }
                        )
                        edit.putString("hidden_deleted_rules_json", ledger.toString())
                        mirrorHiddenVaultLocked(context, prefs, usage)
                    }
                }
            }
            edit.apply()
            reconcileAction
        }
        dispatchPostLockDpm(context, postAction)
    }

    /**
     * Triggered when any app is installed or reinstalled.
     * - Increments `installed_apps_version` so JS refreshes immediately.
     * - Restores the package's hidden usage floor & locked rule so uninstalling and reinstalling
     *   immediately NEVER resets today's usage or bypasses a locked rule!
     */
    fun onPackageAdded(context: Context, packageName: String, replacing: Boolean) {
        if (packageName.isBlank() || packageName == context.packageName) return
        var suspendPkg = false
        val postAction = synchronized(lock) {
            val prefs = getPrefs(context)
            val reconcileAction = reconcileTimeAndRolloverLocked(context, prefs)
            val nextVer = prefs.getInt("installed_apps_version", 1) + 1
            val edit = prefs.edit().putInt("installed_apps_version", nextVer)

            val uninstalled = (prefs.getStringSet("uninstalled_guarded_packages", emptySet()) ?: emptySet()).toMutableSet()
            val wasUninstalledGuarded = uninstalled.remove(packageName)
            edit.putStringSet("uninstalled_guarded_packages", uninstalled)

            val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
            val usage = readUsageMapLocked(prefs)
            var usageChanged = false

            // 1. Restore today's monotonic usage floor from hidden vault + deleted-rules ledger
            val vault = readHiddenVaultLocked(context)
            if (vault.optString("dayKey", "") == dayKey) {
                val floorSec = vault.optJSONObject("usageFloor")?.optInt(packageName, 0) ?: 0
                if (floorSec > (usage[packageName] ?: 0)) {
                    usage[packageName] = floorSec
                    usageChanged = true
                }
            }

            val ledger = try {
                JSONObject(prefs.getString("hidden_deleted_rules_json", "{}") ?: "{}")
            } catch (_: Exception) {
                JSONObject()
            }
            val savedEntry = ledger.optJSONObject(packageName)
            var plan = readPlanLocked(prefs)

            if (savedEntry != null) {
                if (savedEntry.optString("dayKey", "") == dayKey) {
                    val savedUsed = savedEntry.optInt("usedSec", 0)
                    if (savedUsed > (usage[packageName] ?: 0)) {
                        usage[packageName] = savedUsed
                        usageChanged = true
                    }
                }
                if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L &&
                    savedEntry.optString("planId", "") == plan.planId
                ) {
                    val savedLimit = savedEntry.optInt("limitSec", 0).coerceAtLeast(0)
                    val existingLimit = plan.rules[packageName]
                    if (existingLimit == null || existingLimit > savedLimit) {
                        val updatedRules = plan.rules.toMutableMap()
                        updatedRules[packageName] = savedLimit
                        plan = plan.copy(rules = updatedRules)
                        writePlanLocked(prefs, plan)
                    }
                    if (!replacing && wasUninstalledGuarded) {
                        recordTamperEventLocked(prefs, "reinstall_bypass_attempt", packageName)
                    }
                }
            } else if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L &&
                vault.optString("planId", "") == plan.planId
            ) {
                val vaultRules = vault.optJSONObject("rememberedRules")
                if (vaultRules != null && vaultRules.has(packageName)) {
                    val vaultLimit = vaultRules.optInt(packageName, 0).coerceAtLeast(0)
                    val existingLimit = plan.rules[packageName]
                    if (existingLimit == null || existingLimit > vaultLimit) {
                        val updatedRules = plan.rules.toMutableMap()
                        updatedRules[packageName] = vaultLimit
                        plan = plan.copy(rules = updatedRules)
                        writePlanLocked(prefs, plan)
                    }
                }
            }

            if (usageChanged) {
                writeUsageMapLocked(prefs, usage, context)
            }

            if (plan != null && plan.isLocked && plan.remainingCommitmentMs > 0L) {
                val effectiveLimit = resolveDailyLimitSecondsLocked(context, plan, packageName)
                if (effectiveLimit != null) {
                    val usedNow = groupUsedLocked(usage, packageName)
                    if (effectiveLimit == 0 || usedNow >= effectiveLimit) {
                        suspendPkg = true
                    }
                }
            }

            edit.apply()
            reconcileAction
        }
        dispatchPostLockDpm(context, postAction)
        if (suspendPkg) {
            FocusBloomDeviceAdmin.suspendPackageIfOwner(context, packageName)
        }
    }

    fun tickVisiblePackages(context: Context, visiblePackages: Set<String>, deltaSeconds: Int = 1) {
        if (visiblePackages.isEmpty() || deltaSeconds <= 0) return
        val postAction = synchronized(lock) {
            val prefs = getPrefs(context)
            val reconcileAction = reconcileTimeAndRolloverLocked(context, prefs)
            if (getActiveFocusSessionLocked(context, prefs) != null) return@synchronized reconcileAction

            val plan = readPlanLocked(prefs) ?: return@synchronized reconcileAction
            if (!isTodayInPlanScheduleLocked(prefs, plan)) return@synchronized reconcileAction

            val usage = readUsageMapLocked(prefs)
            var changed = false
            val newlyExhaustedPackages = mutableSetOf<String>()

            for (pkg in visiblePackages) {
                val limit = resolveDailyLimitSecondsLocked(context, plan, pkg)
                if (limit != null && limit > 0) {
                    val prevGroup = groupUsedLocked(usage, pkg)
                    val nextPkg = (usage[pkg] ?: 0) + deltaSeconds
                    usage[pkg] = nextPkg
                    changed = true
                    val nextGroup = groupUsedLocked(usage, pkg)
                    if (prevGroup < limit && nextGroup >= limit) {
                        val entry = SocialCatalog.entryForPackage(pkg)
                        if (entry != null) {
                            newlyExhaustedPackages.addAll(entry.packages)
                        } else {
                            newlyExhaustedPackages.add(pkg)
                        }
                    }
                }
            }

            if (changed) {
                writeUsageMapLocked(prefs, usage, context)
            }

            if (newlyExhaustedPackages.isNotEmpty() && plan.isLocked) {
                reconcileAction.copy(suspendPackages = reconcileAction.suspendPackages + newlyExhaustedPackages)
            } else {
                reconcileAction
            }
        }
        dispatchPostLockDpm(context, postAction)
    }

    private fun groupUsedLocked(usage: Map<String, Int>, packageName: String): Int {
        val entry = SocialCatalog.entryForPackage(packageName)
        return if (entry != null) {
            entry.packages.sumOf { usage[it] ?: 0 }
        } else {
            usage[packageName] ?: 0
        }
    }

    /**
     * Reconcile live tracked seconds with UsageStatsManager.queryEvents from local midnight.
     * Skipped while `clock_tampered == true` so manipulated OS wall-clock timestamps never corrupt quotas (M4).
     */
    fun syncWithUsageEvents(context: Context) {
        if (!isUserUnlocked(context)) return
        val postAction = synchronized(lock) {
            val prefs = getPrefs(context)
            val reconcileAction = reconcileTimeAndRolloverLocked(context, prefs)
            if (prefs.getBoolean("clock_tampered", false)) return@synchronized reconcileAction

            val plan = readPlanLocked(prefs) ?: return@synchronized reconcileAction
            val dayStartUtc = prefs.getLong("logical_day_start_utc_ms", 0L)
            if (dayStartUtc <= 0L) return@synchronized reconcileAction
            val nowUtc = System.currentTimeMillis()
            if (nowUtc <= dayStartUtc) return@synchronized reconcileAction

            val eventSeconds = queryExactForegroundSecondsSince(context, dayStartUtc, nowUtc)
            if (eventSeconds.isEmpty()) return@synchronized reconcileAction

            val usage = readUsageMapLocked(prefs)
            var changed = false
            for ((pkg, sec) in eventSeconds) {
                val limit = resolveDailyLimitSecondsLocked(context, plan, pkg)
                if (limit != null && limit > 0) {
                    val existing = usage[pkg] ?: 0
                    if (sec > existing) {
                        usage[pkg] = sec
                        changed = true
                    }
                }
            }
            if (changed) {
                writeUsageMapLocked(prefs, usage, context)
            }
            reconcileAction
        }
        dispatchPostLockDpm(context, postAction)
    }

    /**
     * Accurate per-app foreground seconds via UsageStatsManager.queryEvents.
     * Properly guards API 29+ constants (`ACTIVITY_RESUMED`/`PAUSED`/`STOPPED`) with
     * API 26–28 fallback (`MOVE_TO_FOREGROUND`/`MOVE_TO_BACKGROUND`) so `lintVitalRelease` passes cleanly (B2).
     */
    fun queryExactForegroundSecondsSince(context: Context, startMs: Long, endMs: Long): Map<String, Int> {
        if (!isUserUnlocked(context) || endMs <= startMs) return emptyMap()
        return try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
                ?: return emptyMap()
            val events = usm.queryEvents(startMs, endMs) ?: return emptyMap()
            val event = UsageEvents.Event()
            val activeStarts = mutableMapOf<String, Long>()
            val totalsMs = mutableMapOf<String, Long>()

            val isApi29Plus = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val pkg = event.packageName ?: continue
                val isResumed = if (isApi29Plus) {
                    event.eventType == UsageEvents.Event.ACTIVITY_RESUMED
                } else {
                    @Suppress("DEPRECATION")
                    event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
                }
                val isPausedOrStopped = if (isApi29Plus) {
                    event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                        event.eventType == UsageEvents.Event.ACTIVITY_STOPPED
                } else {
                    @Suppress("DEPRECATION")
                    event.eventType == UsageEvents.Event.MOVE_TO_BACKGROUND
                }

                if (isResumed) {
                    if (!activeStarts.containsKey(pkg)) {
                        activeStarts[pkg] = event.timeStamp
                    }
                } else if (isPausedOrStopped) {
                    val started = activeStarts.remove(pkg)
                    if (started != null && event.timeStamp >= started) {
                        totalsMs[pkg] = (totalsMs[pkg] ?: 0L) + (event.timeStamp - started)
                    }
                }
            }

            for ((pkg, started) in activeStarts) {
                if (endMs >= started) {
                    totalsMs[pkg] = (totalsMs[pkg] ?: 0L) + (endMs - started)
                }
            }
            totalsMs.mapValues { (it.value / 1000L).toInt() }
        } catch (_: Exception) {
            emptyMap()
        }
    }

    fun resolveDailyLimitSeconds(context: Context, packageName: String): Int? {
        synchronized(lock) {
            val prefs = getPrefs(context)
            val plan = readPlanLocked(prefs) ?: return null
            return resolveDailyLimitSecondsLocked(context, plan, packageName)
        }
    }

    private fun resolveDailyLimitSecondsLocked(
        context: Context,
        plan: CommitmentPlan,
        packageName: String
    ): Int? {
        if (SocialCatalog.isEssentialPackage(packageName)) return null
        plan.rules[packageName]?.let { return it }

        val entry = SocialCatalog.entryForPackage(packageName)
        if (entry != null) {
            for (siblingPkg in entry.packages) {
                plan.rules[siblingPkg]?.let { return it }
            }
        }

        if (plan.blockAllSocial) {
            val label = try {
                val ai = context.packageManager.getApplicationInfo(packageName, 0)
                context.packageManager.getApplicationLabel(ai)?.toString()
            } catch (_: Exception) {
                null
            }
            if (SocialCatalog.matchesSocialHeuristic(packageName, label)) {
                return 0
            }
        }
        return null
    }

    fun evaluatePackageBlock(context: Context, packageName: String): BlockDecision {
        if (SocialCatalog.isEssentialPackage(packageName)) {
            return BlockDecision(false, "", "", "", 0, -1)
        }

        val (decision, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)

            val plan = readPlanLocked(prefs)
            val activeFocus = getActiveFocusSessionLocked(context, prefs)
            val usage = readUsageMapLocked(prefs)
            val groupUsedSec = groupUsedLocked(usage, packageName)
            val appLabel = friendlyAppName(context, packageName)

            val hasExplicitCustomPlan = plan != null && !plan.blockAllSocial && plan.rules.isNotEmpty()

            if (activeFocus != null) {
                val isGoverned = if (hasExplicitCustomPlan) {
                    resolveDailyLimitSecondsLocked(context, plan!!, packageName) != null
                } else {
                    (plan != null && resolveDailyLimitSecondsLocked(context, plan, packageName) != null) ||
                        SocialCatalog.matchesSocialHeuristic(packageName, appLabel)
                }
                if (isGoverned) {
                    val minsLeft = max(1, (activeFocus.remainingMs / 60_000L).toInt() + 1)
                    return@synchronized Pair(
                        BlockDecision(
                            blocked = true,
                            reason = "focus_session",
                            displayTitle = "$appLabel is paused",
                            detailMessage = "Your Focus Session is active ($minsLeft min left). Your daily allowance is paused — not used.",
                            usedSecondsToday = groupUsedSec,
                            limitSecondsToday = 0
                        ),
                        action
                    )
                }
            }

            // Bedtime Wind-Down Lock & Morning Routine Lock (trusted UTC + anchored tzOffset, deadlock-free!)
            val trustedUtcNow = getTrustedUtcMsLocked(context, prefs)
            val tzOffsetNow = plan?.anchoredTzOffsetMs ?: TimeZone.getDefault().getOffset(trustedUtcNow).toLong()
            val dayKeyNow = dayIndexToKey(prefs.getLong("logical_day_index", (trustedUtcNow + tzOffsetNow) / DAY_MS))

            val isSocialOrGoverned = if (hasExplicitCustomPlan) {
                resolveDailyLimitSecondsLocked(context, plan!!, packageName) != null
            } else {
                (plan != null && resolveDailyLimitSecondsLocked(context, plan, packageName) != null) ||
                    SocialCatalog.matchesSocialHeuristic(packageName, appLabel)
            }
            if (isSocialOrGoverned && StudentAlarmEngine.isBedtimeActiveAt(context, trustedUtcNow, tzOffsetNow)) {
                return@synchronized Pair(
                    BlockDecision(
                        blocked = true,
                        reason = "bedtime_lock",
                        displayTitle = "Bedtime wind-down active",
                        detailMessage = "Blocked apps are locked during your sleep window so you wake up rested for tomorrow.",
                        usedSecondsToday = groupUsedSec,
                        limitSecondsToday = 0
                    ),
                    action
                )
            }
            if (isSocialOrGoverned && StudentAlarmEngine.isMorningLockActiveForDay(context, dayKeyNow)) {
                return@synchronized Pair(
                    BlockDecision(
                        blocked = true,
                        reason = "morning_lock",
                        displayTitle = "Morning routine lock",
                        detailMessage = "Blocked apps stay locked until you complete your wake-up alarm mission or first focus session.",
                        usedSecondsToday = groupUsedSec,
                        limitSecondsToday = 0
                    ),
                    action
                )
            }

            if (plan == null || !isTodayInPlanScheduleLocked(prefs, plan)) {
                return@synchronized Pair(BlockDecision(false, "", "", "", groupUsedSec, -1), action)
            }

            val limitSec = resolveDailyLimitSecondsLocked(context, plan, packageName)
                ?: return@synchronized Pair(BlockDecision(false, "", "", "", groupUsedSec, -1), action)

            if (prefs.getBoolean("clock_tampered", false) && plan.isLocked) {
                return@synchronized Pair(
                    BlockDecision(
                        blocked = true,
                        reason = "clock_tamper",
                        displayTitle = "Automatic time required",
                        detailMessage = "FocusBloom noticed your phone clock or timezone changed. Restore Automatic date & time to resume allowed minutes.",
                        usedSecondsToday = groupUsedSec,
                        limitSecondsToday = limitSec
                    ),
                    action
                )
            }

            if (limitSec == 0) {
                val daysLeft = max(1, ((plan.remainingCommitmentMs + DAY_MS - 1) / DAY_MS).toInt())
                val lockNote = if (plan.isLocked) {
                    "Locked for $daysLeft more day${if (daysLeft == 1) "" else "s"}."
                } else {
                    "Blocked by your FocusBloom plan."
                }
                return@synchronized Pair(
                    BlockDecision(
                        blocked = true,
                        reason = "blocked_app",
                        displayTitle = "$appLabel is blocked",
                        detailMessage = lockNote,
                        usedSecondsToday = groupUsedSec,
                        limitSecondsToday = 0
                    ),
                    action
                )
            }

            if (groupUsedSec >= limitSec) {
                val limitMins = max(1, (limitSec + 59) / 60)
                return@synchronized Pair(
                    BlockDecision(
                        blocked = true,
                        reason = "daily_limit_reached",
                        displayTitle = "$appLabel time is up",
                        detailMessage = "You used your $limitMins min daily allowance. It resets tomorrow at midnight.",
                        usedSecondsToday = groupUsedSec,
                        limitSecondsToday = limitSec
                    ),
                    action
                )
            }

            Pair(BlockDecision(false, "", "", "", groupUsedSec, limitSec), action)
        }

        dispatchPostLockDpm(context, postAction)
        return decision
    }

    fun getActiveBlockedDomains(context: Context): Set<String> {
        val (domains, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)
            val plan = readPlanLocked(prefs)
            val activeFocus = getActiveFocusSessionLocked(context, prefs)
            val trustedUtcNow = getTrustedUtcMsLocked(context, prefs)
            val tzOffsetNow = plan?.anchoredTzOffsetMs ?: TimeZone.getDefault().getOffset(trustedUtcNow).toLong()
            val dayKeyNow = dayIndexToKey(prefs.getLong("logical_day_index", (trustedUtcNow + tzOffsetNow) / DAY_MS))
            val hasExplicitCustomPlan = plan != null && !plan.blockAllSocial && plan.rules.isNotEmpty()
            val onlineSocial = if (SocialDomainSyncManager.isEnabled(context)) {
                SocialDomainSyncManager.getCachedDomains(context)
            } else {
                emptySet()
            }

            val result = HashSet<String>(64)
            val inSessionOrRoutine = activeFocus != null ||
                StudentAlarmEngine.isBedtimeActiveAt(context, trustedUtcNow, tzOffsetNow) ||
                StudentAlarmEngine.isMorningLockActiveForDay(context, dayKeyNow)

            if (inSessionOrRoutine && !hasExplicitCustomPlan) {
                result.addAll(SocialCatalog.ALL_SOCIAL_DOMAINS)
                result.addAll(onlineSocial)
            }
            if (plan != null && isTodayInPlanScheduleLocked(prefs, plan)) {
                if (plan.blockAllSocial) {
                    result.addAll(SocialCatalog.ALL_SOCIAL_DOMAINS)
                    result.addAll(onlineSocial)
                }
                for (pkg in plan.rules.keys) {
                    result.addAll(SocialCatalog.domainsForPackage(pkg))
                }
                result.addAll(plan.customBlockedDomains)
            }
            Pair(result, action)
        }
        dispatchPostLockDpm(context, postAction)
        return domains
    }

    // ─── Self-Update Narrow Tamper Exception Token ─────────────────────

    fun grantSelfUpdateWindow(context: Context, durationMs: Long = 90_000L) {
        synchronized(lock) {
            val prefs = getPrefs(context)
            prefs.edit()
                .putLong("self_update_until_elapsed", SystemClock.elapsedRealtime() + durationMs)
                .putInt("self_update_boot_count", getBootCount(context))
                .apply()
        }
    }

    fun revokeSelfUpdateWindow(context: Context) {
        synchronized(lock) {
            getPrefs(context).edit()
                .remove("self_update_until_elapsed")
                .remove("self_update_boot_count")
                .apply()
        }
    }

    fun isSelfUpdateWindowActive(context: Context): Boolean {
        synchronized(lock) {
            val prefs = getPrefs(context)
            val boot = prefs.getInt("self_update_boot_count", -1)
            val until = prefs.getLong("self_update_until_elapsed", 0L)
            return boot == getBootCount(context) && SystemClock.elapsedRealtime() < until
        }
    }

    // ─── Theme Preference (for Native Overlay Parity) ──────────────────

    fun setThemePreference(context: Context, mode: String) {
        synchronized(lock) {
            getPrefs(context).edit().putString("theme_mode", mode).apply()
        }
    }

    fun getThemePreference(context: Context): String {
        synchronized(lock) {
            return getPrefs(context).getString("theme_mode", "system") ?: "system"
        }
    }

    // ─── Telemetry, Tamper Log & Native Anti-Cheat XP Ledger ───────────

    fun recordBlockedAttempt(context: Context, target: String) {
        synchronized(lock) {
            val prefs = getPrefs(context)
            val today = prefs.getInt("blocked_attempts_today", 0) + 1
            val total = prefs.getInt("blocked_attempts_total", 0) + 1
            prefs.edit()
                .putInt("blocked_attempts_today", today)
                .putInt("blocked_attempts_total", total)
                .putString("last_blocked_target", target)
                .apply()
        }
    }

    fun recordTamperEvent(context: Context, type: String, detail: String) {
        synchronized(lock) {
            recordTamperEventLocked(getPrefs(context), type, detail)
        }
    }

    private fun recordTamperEventLocked(prefs: SharedPreferences, type: String, detail: String) {
        val today = prefs.getInt("tamper_events_today", 0) + 1
        val total = prefs.getInt("tamper_events_total", 0) + 1
        prefs.edit()
            .putInt("tamper_events_today", today)
            .putInt("tamper_events_total", total)
            .putString("last_tamper_type", type)
            .putString("last_tamper_detail", detail)
            .apply()
    }

    private fun hasRealPlan(plan: CommitmentPlan?): Boolean {
        return plan != null && (plan.blockAllSocial || plan.rules.isNotEmpty())
    }

    private fun evaluateDailyComplianceXpLocked(prefs: SharedPreferences, dayKey: String, plan: CommitmentPlan?) {
        if (!hasRealPlan(plan)) return
        if (prefs.getBoolean("clock_tampered", false)) return
        val tamperToday = prefs.getInt("tamper_events_today", 0)
        if (tamperToday > 0) {
            prefs.edit().putInt("clean_streak_days", 0).apply()
            return
        }

        val eventKey = "daily_kept:$dayKey"
        if (isXpEventAwardedLocked(prefs, eventKey)) return

        val streak = prefs.getInt("clean_streak_days", 0) + 1
        val bestStreak = max(prefs.getInt("best_streak_days", 0), streak)
        val multiplier = (1.0 + (streak - 1) * 0.1).coerceAtMost(2.0)
        val awarded = (100.0 * multiplier).toInt()

        prefs.edit()
            .putInt("clean_streak_days", streak)
            .putInt("best_streak_days", bestStreak)
            .apply()

        appendXpEventLocked(
            prefs,
            eventKey,
            awarded,
            "Daily commitment kept (${String.format(Locale.US, "%.1fx", multiplier)} streak)",
            dayKey
        )

        if (streak > 0 && streak % 7 == 0) {
            val tokens = (prefs.getInt("streak_freeze_tokens", 0) + 1).coerceAtMost(3)
            prefs.edit().putInt("streak_freeze_tokens", tokens).apply()
            val bonus = if (streak == 7) 300 else if (streak == 14) 600 else 400
            appendXpEventLocked(prefs, "milestone:streak$streak:$dayKey", bonus, "$streak-day clean streak milestone (+1 Freeze Shield)", dayKey)
        }
    }

    private fun markPlanCompletedForXpLocked(prefs: SharedPreferences, plan: CommitmentPlan) {
        if (!hasRealPlan(plan) || plan.durationDays < 7) return
        val key = "milestone:plan:${plan.planId}"
        val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
        val bonus = if (plan.durationDays >= 30) 2000 else plan.durationDays * 50
        appendXpEventLocked(prefs, key, bonus, "${plan.durationDays}-day strict plan completed", dayKey)
    }

    private fun awardFocusSessionXpLocked(prefs: SharedPreferences, sessionId: String, minutes: Int) {
        if (prefs.getBoolean("clock_tampered", false)) return
        if (minutes < 1) return
        val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
        val capKey = "focus_xp_day_$dayKey"
        val usedToday = prefs.getInt(capKey, 0)
        val rawXp = if (minutes >= 10) 25 + minutes else 10 + minutes
        val grant = rawXp.coerceAtMost((350 - usedToday).coerceAtLeast(0))
        if (grant <= 0) return
        if (appendXpEventLocked(prefs, "focus:$sessionId", grant, "Focus session ($minutes min)", dayKey)) {
            prefs.edit().putInt(capKey, usedToday + grant).apply()
        }
    }

    fun awardHabitXp(context: Context, habitId: String, habitName: String): Int {
        val safeId = habitId.trim().take(64)
        val safeName = habitName.trim().take(80).ifEmpty { "Daily habit" }
        if (safeId.isEmpty()) return 0

        val (awarded, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)
            if (prefs.getBoolean("clock_tampered", false)) return@synchronized Pair(0, action)
            val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
            val eventKey = "habit:$dayKey:$safeId"
            if (isXpEventAwardedLocked(prefs, eventKey)) return@synchronized Pair(0, action)

            val capKey = "habit_xp_day_$dayKey"
            val usedToday = prefs.getInt(capKey, 0)
            val grant = 30.coerceAtMost((150 - usedToday).coerceAtLeast(0))
            if (grant <= 0) return@synchronized Pair(0, action)

            val ok = appendXpEventLocked(prefs, eventKey, grant, "Habit completed: $safeName", dayKey)
            if (ok) {
                prefs.edit().putInt(capKey, usedToday + grant).apply()
                Pair(grant, action)
            } else {
                Pair(0, action)
            }
        }
        dispatchPostLockDpm(context, postAction)
        return awarded
    }

    fun claimDailyQuestXp(context: Context, questId: String, label: String, amount: Int): Int {
        val safeId = questId.trim().take(48)
        val safeLabel = label.trim().take(80).ifEmpty { "Daily quest" }
        val boundedAmt = amount.coerceIn(10, 120)
        if (safeId.isEmpty()) return 0

        val (awarded, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)
            if (prefs.getBoolean("clock_tampered", false)) return@synchronized Pair(0, action)
            val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
            val eventKey = "quest:$dayKey:$safeId"
            if (isXpEventAwardedLocked(prefs, eventKey)) return@synchronized Pair(0, action)

            val capKey = "quest_xp_day_$dayKey"
            val usedToday = prefs.getInt(capKey, 0)
            val grant = boundedAmt.coerceAtMost((250 - usedToday).coerceAtLeast(0))
            if (grant <= 0) return@synchronized Pair(0, action)

            val ok = appendXpEventLocked(prefs, eventKey, grant, "Quest claimed: $safeLabel", dayKey)
            if (ok) {
                val claimedKey = "quests_claimed_$dayKey"
                val set = (prefs.getStringSet(claimedKey, emptySet()) ?: emptySet()).toMutableSet()
                set.add(safeId)
                prefs.edit()
                    .putInt(capKey, usedToday + grant)
                    .putStringSet(claimedKey, set)
                    .apply()
                Pair(grant, action)
            } else {
                Pair(0, action)
            }
        }
        dispatchPostLockDpm(context, postAction)
        return awarded
    }

    private fun isXpEventAwardedLocked(prefs: SharedPreferences, eventKey: String): Boolean {
        val awardedKeys = prefs.getStringSet("xp_awarded_keys", emptySet()) ?: emptySet()
        return awardedKeys.contains(eventKey)
    }

    private fun appendXpEventLocked(
        prefs: SharedPreferences,
        eventKey: String,
        amount: Int,
        label: String,
        dayKey: String
    ): Boolean {
        val keys = (prefs.getStringSet("xp_awarded_keys", emptySet()) ?: emptySet()).toMutableSet()
        if (keys.contains(eventKey)) return false
        keys.add(eventKey)

        val totalXp = prefs.getInt("total_xp", 0) + amount
        val historyArr = try {
            JSONArray(prefs.getString("xp_history_json", "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val entry = JSONObject().apply {
            put("id", eventKey)
            put("amount", amount)
            put("label", label)
            put("date", dayKey)
            put("timestamp", System.currentTimeMillis())
        }
        val newArr = JSONArray()
        newArr.put(entry)
        val maxKeep = 99
        for (i in 0 until minOf(historyArr.length(), maxKeep)) {
            newArr.put(historyArr.get(i))
        }

        prefs.edit()
            .putStringSet("xp_awarded_keys", keys)
            .putInt("total_xp", totalXp)
            .putString("xp_history_json", newArr.toString())
            .apply()
        return true
    }

    fun getNativeSnapshotJson(context: Context): JSONObject {
        val domainStatus = SocialDomainSyncManager.getStatus(context)
        val (snap, postAction) = synchronized(lock) {
            val prefs = getPrefs(context)
            val action = reconcileTimeAndRolloverLocked(context, prefs)
            val plan = readPlanLocked(prefs)
            val activeFocus = getActiveFocusSessionLocked(context, prefs)
            val usage = readUsageMapLocked(prefs)
            val dayKey = dayIndexToKey(prefs.getLong("logical_day_index", System.currentTimeMillis() / DAY_MS))
            val claimedQuests = prefs.getStringSet("quests_claimed_$dayKey", emptySet()) ?: emptySet()

            val obj = JSONObject()
            obj.put("logicalDayKey", dayKey)
            obj.put("clockTampered", prefs.getBoolean("clock_tampered", false))
            obj.put("totalXp", prefs.getInt("total_xp", 0))
            obj.put("cleanStreakDays", prefs.getInt("clean_streak_days", 0))
            obj.put("bestStreakDays", prefs.getInt("best_streak_days", 0))
            obj.put("streakFreezeTokens", prefs.getInt("streak_freeze_tokens", 0))
            obj.put("blockedAttemptsToday", prefs.getInt("blocked_attempts_today", 0))
            obj.put("blockedAttemptsTotal", prefs.getInt("blocked_attempts_total", 0))
            obj.put("tamperEventsToday", prefs.getInt("tamper_events_today", 0))
            obj.put("xpHistory", JSONArray(prefs.getString("xp_history_json", "[]") ?: "[]"))
            obj.put("claimedQuestIdsToday", JSONArray(claimedQuests.sorted()))
            obj.put("onlineDomainCount", domainStatus.domainCount)
            obj.put("onlineDomainLastSyncMs", domainStatus.lastSyncUtcMs)
            obj.put("onlineDomainSyncEnabled", domainStatus.enabled)
            obj.put("onlineDomainSourceName", domainStatus.sourceName)
            obj.put("installedAppsVersion", prefs.getInt("installed_apps_version", 1))
            val uninstalledSet = (prefs.getStringSet("uninstalled_guarded_packages", emptySet()) ?: emptySet()).toMutableSet()
            if (plan != null) {
                val pm = context.packageManager
                for (rulePkg in plan.rules.keys) {
                    val isInstalled = try {
                        pm.getApplicationInfo(rulePkg, 0)
                        true
                    } catch (_: Exception) {
                        false
                    }
                    if (!isInstalled) {
                        uninstalledSet.add(rulePkg)
                    } else {
                        uninstalledSet.remove(rulePkg)
                    }
                }
            }
            obj.put("uninstalledGuardedPackages", JSONArray(uninstalledSet.sorted()))

            val usageObj = JSONObject()
            usage.forEach { (k, v) -> usageObj.put(k, v) }
            obj.put("usageSecondsToday", usageObj)

            if (plan != null) {
                obj.put("plan", JSONObject(prefs.getString("plan_json", "{}") ?: "{}"))
            }
            if (activeFocus != null) {
                val remainSec = max(0L, activeFocus.remainingMs / 1000L).toInt()
                obj.put("activeFocusSession", JSONObject().apply {
                    put("sessionId", activeFocus.sessionId)
                    put("strict", activeFocus.strict)
                    put("targetDurationSeconds", activeFocus.targetDurationSeconds)
                    put("remainingSeconds", remainSec)
                })
            }
            Pair(obj, action)
        }
        dispatchPostLockDpm(context, postAction)
        return snap
    }
}
