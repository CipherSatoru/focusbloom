package com.focusbloom.app.nativeblocker

import android.app.AppOpsManager
import android.content.Context
import android.os.Build
import android.os.Process
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.Executors

/**
 * UsageTrackerModule — Local-midnight accurate usage statistics powered by
 * `UsageStatsManager.queryEvents` (zero rolling-bucket bleed from yesterday!).
 */
class UsageTrackerModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val bgExecutor = Executors.newSingleThreadExecutor()

    override fun getName(): String = "UsageTracker"

    @ReactMethod
    fun hasUsageAccess(promise: Promise) {
        val granted = try {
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
        promise.resolve(granted)
    }

    @ReactMethod
    fun getTodayUsage(promise: Promise) {
        bgExecutor.execute {
            try {
                val cal = Calendar.getInstance().apply {
                    set(Calendar.HOUR_OF_DAY, 0)
                    set(Calendar.MINUTE, 0)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }
                val startMs = cal.timeInMillis
                val nowMs = System.currentTimeMillis()
                val secondsMap = BlockerEngine.queryExactForegroundSecondsSince(reactContext, startMs, nowMs)
                val pm = reactContext.packageManager
                val arr = Arguments.createArray()

                val sorted = secondsMap.entries
                    .filter { it.value >= 30 && it.key != reactContext.packageName }
                    .sortedByDescending { it.value }
                    .take(20)

                val todayStr = String.format(
                    Locale.US,
                    "%04d-%02d-%02d",
                    cal.get(Calendar.YEAR),
                    cal.get(Calendar.MONTH) + 1,
                    cal.get(Calendar.DAY_OF_MONTH)
                )

                for ((pkg, sec) in sorted) {
                    val label = try {
                        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
                    } catch (_: Exception) {
                        pkg
                    }
                    val isSocial = SocialCatalog.matchesSocialHeuristic(pkg, label)
                    val entry = Arguments.createMap().apply {
                        putString("packageName", pkg)
                        putString("appName", label)
                        putString("category", if (isSocial) "social" else "other")
                        putDouble("timeSpentMinutes", sec / 60.0)
                        putInt("timeSpentSeconds", sec)
                        putString("date", todayStr)
                    }
                    arr.pushMap(entry)
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("USAGE_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun getWeeklySocialUsage(promise: Promise) {
        bgExecutor.execute {
            try {
                val arr = Arguments.createArray()
                val pm = reactContext.packageManager

                for (daysAgo in 6 downTo 0) {
                    val dayStart = Calendar.getInstance().apply {
                        add(Calendar.DAY_OF_YEAR, -daysAgo)
                        set(Calendar.HOUR_OF_DAY, 0)
                        set(Calendar.MINUTE, 0)
                        set(Calendar.SECOND, 0)
                        set(Calendar.MILLISECOND, 0)
                    }
                    val startMs = dayStart.timeInMillis
                    val endMs = if (daysAgo == 0) System.currentTimeMillis() else startMs + 86_400_000L

                    val secondsMap = BlockerEngine.queryExactForegroundSecondsSince(reactContext, startMs, endMs)
                    var socialSec = 0
                    var totalSec = 0
                    for ((pkg, sec) in secondsMap) {
                        if (pkg == reactContext.packageName) continue
                        totalSec += sec
                        val label = try {
                            pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
                        } catch (_: Exception) {
                            null
                        }
                        if (SocialCatalog.matchesSocialHeuristic(pkg, label)) {
                            socialSec += sec
                        }
                    }

                    val dateStr = String.format(
                        Locale.US,
                        "%04d-%02d-%02d",
                        dayStart.get(Calendar.YEAR),
                        dayStart.get(Calendar.MONTH) + 1,
                        dayStart.get(Calendar.DAY_OF_MONTH)
                    )
                    val item = Arguments.createMap().apply {
                        putString("date", dateStr)
                        putInt("socialMinutes", socialSec / 60)
                        putInt("totalMinutes", totalSec / 60)
                    }
                    arr.pushMap(item)
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("WEEKLY_USAGE_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun getDailyUsageStats(promise: Promise) {
        bgExecutor.execute {
            try {
                val cal = Calendar.getInstance().apply {
                    set(Calendar.HOUR_OF_DAY, 0)
                    set(Calendar.MINUTE, 0)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }
                val secondsMap = BlockerEngine.queryExactForegroundSecondsSince(
                    reactContext,
                    cal.timeInMillis,
                    System.currentTimeMillis()
                )
                val pm = reactContext.packageManager
                val arr = Arguments.createArray()
                val sorted = secondsMap.entries
                    .filter { it.value >= 15 && it.key != reactContext.packageName }
                    .sortedByDescending { it.value }
                    .take(20)

                for ((pkg, sec) in sorted) {
                    val label = try {
                        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
                    } catch (_: Exception) {
                        pkg
                    }
                    val entry = Arguments.createMap().apply {
                        putString("packageName", pkg)
                        putString("name", label)
                        putNull("icon")
                        putInt("seconds", sec)
                        putInt("minutes", sec / 60)
                    }
                    arr.pushMap(entry)
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("DAILY_USAGE_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun getWeeklyUsageTotals(promise: Promise) {
        bgExecutor.execute {
            try {
                val arr = Arguments.createArray()
                for (daysAgo in 6 downTo 0) {
                    val dayStart = Calendar.getInstance().apply {
                        add(Calendar.DAY_OF_YEAR, -daysAgo)
                        set(Calendar.HOUR_OF_DAY, 0)
                        set(Calendar.MINUTE, 0)
                        set(Calendar.SECOND, 0)
                        set(Calendar.MILLISECOND, 0)
                    }
                    val startMs = dayStart.timeInMillis
                    val endMs = if (daysAgo == 0) System.currentTimeMillis() else startMs + 86_400_000L
                    val secondsMap = BlockerEngine.queryExactForegroundSecondsSince(reactContext, startMs, endMs)
                    var totalSec = 0
                    for ((pkg, sec) in secondsMap) {
                        if (pkg != reactContext.packageName) totalSec += sec
                    }
                    val dateStr = String.format(
                        Locale.US,
                        "%04d-%02d-%02d",
                        dayStart.get(Calendar.YEAR),
                        dayStart.get(Calendar.MONTH) + 1,
                        dayStart.get(Calendar.DAY_OF_MONTH)
                    )
                    val item = Arguments.createMap().apply {
                        putString("date", dateStr)
                        putInt("minutes", totalSec / 60)
                    }
                    arr.pushMap(item)
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("WEEKLY_TOTALS_ERR", e.message, e)
            }
        }
    }

    override fun invalidate() {
        bgExecutor.shutdownNow()
        super.invalidate()
    }
}
