package com.focusbloom.app.nativeblocker

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.util.Locale

/**
 * AppBlockerService — Hardened AccessibilityService for zero-loophole enforcement.
 *
 * Defenses implemented:
 * 1. Multi-window / Split-screen / PiP scanning via `windows` (`flagRetrieveInteractiveWindows`)
 *    for BOTH package blocking AND browser/WebView domain inspection (unfocused split panes included!).
 * 2. Real-time 1-second quota ticking across ALL visible governed packages, gated by
 *    `PowerManager.isInteractive && !keyguardManager.isKeyguardLocked`.
 * 3. Dynamic browser discovery (`queryIntentActivities(ACTION_VIEW, https://example.com)`),
 *    Chrome Custom Tabs, in-app WebViews across any visible app, and WebAPKs (`org.chromium.webapk.*`).
 * 4. Hardened Settings / SubSettings / PermissionController / PackageInstaller / SystemUI FGS Manager
 *    tamper guard:
 *    - Handles Android 10–15 `com.android.settings.SubSettings` fragment headers/viewIds.
 *    - Sticky 15s FocusBloom App Info tracker (scrolling down never drops protection).
 *    - Never false-triggers on the normal Notification Shade (`com.android.systemui`).
 *    - Narrow 90-second self-update exemption strictly for verified FocusBloom updates.
 */
class AppBlockerService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: AppBlockerService? = null
            private set

        private const val CONTENT_THROTTLE_MS = 200L
        private const val BROWSER_CACHE_TTL_MS = 60_000L
        private const val STICKY_SETTINGS_WINDOW_MS = 15_000L

        private val TAMPER_MONITORED_PACKAGES = setOf(
            "com.android.settings",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.vending",
            "com.android.systemui",
            "com.android.vpndialogs",
            "com.samsung.android.lool",
            "com.samsung.android.sm",
            "com.miui.securitycenter",
            "com.coloros.safecenter",
            "com.oplus.safecenter",
            "com.huawei.systemmanager",
            "com.oneplus.security",
            "com.iqoo.secure",
            "com.vivo.permissionmanager",
            "com.transsion.phonemaster",
            "com.transsion.powercenter",
            "com.transsion.smartpanel",
            "com.transsion.XOSLauncher",
            "com.transsion.hilauncher",
            "com.transsion.launcher",
            "com.transsion.launcher3"
        )

        private val KNOWN_LAUNCHER_PACKAGES = setOf(
            "com.transsion.XOSLauncher",
            "com.transsion.hilauncher",
            "com.transsion.launcher",
            "com.transsion.launcher3",
            "com.android.launcher3",
            "com.google.android.apps.nexuslauncher",
            "com.sec.android.app.launcher",
            "com.miui.home",
            "com.oppo.launcher",
            "com.oplus.launcher",
            "com.huawei.android.launcher",
            "com.oneplus.launcher",
            "com.bbk.launcher2"
        )

        private val FOCUS_APP_TOKENS = listOf(
            "com.focusbloom.app",
            "focus blossom",
            "focusbloom"
        )

        private val DANGEROUS_UNINSTALL_KEYWORDS = listOf(
            "uninstall",
            "force stop",
            "clear storage",
            "clear data",
            "deactivate",
            "remove active admin",
            "disable"
        )

        private val KNOWN_URL_BAR_IDS = setOf(
            "url_bar",
            "location_bar_edit_text",
            "mozac_browser_toolbar_url_view",
            "url_field",
            "search_box_text",
            "omnibox_text_field",
            "addressbarEdit",
            "url_edit_text",
            "custom_tab_url",
            "toolbar_subtitle"
        )
    }

    private val handler = Handler(Looper.getMainLooper())
    private var lastContentScanElapsedMs: Long = 0L
    private var cachedBrowserPackages: Set<String> = emptySet()
    private var cachedLauncherPackages: Set<String> = KNOWN_LAUNCHER_PACKAGES
    private var browserCacheUpdatedElapsedMs: Long = 0L
    private var lastSettingsFocusAppElapsedMs: Long = 0L

    private val quotaTickRunnable = object : Runnable {
        override fun run() {
            try {
                if (BlockerEngine.isPlanActivelyLocked(this@AppBlockerService)) {
                    if (!ProtectionWatchdogService.isRunning) {
                        ProtectionWatchdogService.ensureRunning(this@AppBlockerService)
                    }
                    // Also check for lingering Running Apps / Active Apps sheets on tick
                    checkAllWindowsForRunningAppsTamper()
                }
                tickVisibleWindowsIfInteractive()
            } catch (_: Exception) {
            }
            handler.postDelayed(this, 1000L)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        BlockerEngine.init(this)
        ProtectionWatchdogService.ensureRunning(this)
        refreshBrowserCache()
        refreshLauncherCache()
        handler.removeCallbacks(quotaTickRunnable)
        handler.postDelayed(quotaTickRunnable, 1000L)
    }

    override fun onDestroy() {
        handler.removeCallbacks(quotaTickRunnable)
        if (instance === this) instance = null
        super.onDestroy()
    }

    override fun onInterrupt() {
        // Keep running
    }

    private fun refreshLauncherCache() {
        try {
            val pkgs = KNOWN_LAUNCHER_PACKAGES.toMutableSet()
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PackageManager.MATCH_ALL else 0
            packageManager.queryIntentActivities(homeIntent, flags)
                .mapNotNull { it.activityInfo?.packageName }
                .forEach { pkgs.add(it) }
            cachedLauncherPackages = pkgs
        } catch (_: Exception) {
        }
    }

    private fun isLauncherOrRecentsPackage(pkg: String): Boolean {
        val lower = pkg.lowercase(Locale.ROOT)
        return cachedLauncherPackages.contains(pkg) ||
            lower.contains("launcher") ||
            lower.contains("recents")
    }

    private fun isTamperMonitoredPackage(pkg: String): Boolean {
        return TAMPER_MONITORED_PACKAGES.contains(pkg) || isLauncherOrRecentsPackage(pkg)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        event ?: return
        val pkg = event.packageName?.toString() ?: return
        val className = event.className?.toString() ?: ""
        val type = event.eventType

        if (type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            pkg != "com.android.settings" &&
            pkg != "com.android.systemui" &&
            pkg != "android"
        ) {
            lastSettingsFocusAppElapsedMs = 0L
        }

        val isTamperPkg = isTamperMonitoredPackage(pkg)
        // NEVER throttle tamper-monitored packages (Settings, SystemUI, Launcher Running Apps sheet)
        // so fast taps on "Stop" or "Uninstall" are caught with 0ms latency!
        if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED && !isTamperPkg) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastContentScanElapsedMs < CONTENT_THROTTLE_MS) return

            val isBrowserOrWebHost = isBrowserPackage(pkg) || isKnownWebHost(pkg)
            if (!isBrowserOrWebHost) return
            lastContentScanElapsedMs = now
        }

        // 0. Unstoppable Alarm & Study Check-In Guard:
        //    Block Power Menu ("Power off" / "Restart") and keep alarm mission pinned to screen!
        if (StudentAlarmEngine.isAnyAlarmRinging(this)) {
            if (handleRingingAlarmGuard(pkg, className)) {
                return
            }
        }

        // 1. Check tamper guard first with 0ms latency when a strict commitment is locked
        if (isTamperPkg && BlockerEngine.isPlanActivelyLocked(this)) {
            if (checkTamperScreen(pkg, className)) {
                return
            }
        }

        // 2. Scan ALL visible windows for blocked apps (split-screen, PiP, pop-up windows!)
        if (scanAllVisibleWindowsForBlocks()) {
            return
        }

        // 3. Direct event package check fallback
        if (pkg != this.packageName) {
            val decision = BlockerEngine.evaluatePackageBlock(this, pkg)
            if (decision.blocked) {
                enforceAppBlock(pkg, decision)
                return
            }
        }

        // 4. Scan ALL visible windows for blocked web domains (B4: closes unfocused split-screen browser bypass!)
        scanAllVisibleWindowsForBlockedDomains()
    }

    fun getVisibleApplicationWindows(): List<Pair<String, AccessibilityNodeInfo>> {
        val result = mutableListOf<Pair<String, AccessibilityNodeInfo>>()
        try {
            val winList = windows ?: emptyList()
            for (win in winList) {
                if (win.type != AccessibilityWindowInfo.TYPE_APPLICATION) continue
                val root = win.root ?: continue
                val pkg = root.packageName?.toString()
                if (!pkg.isNullOrEmpty() && pkg != this.packageName) {
                    result.add(Pair(pkg, root))
                }
            }
            if (result.isEmpty()) {
                val activeRoot = rootInActiveWindow
                val activePkg = activeRoot?.packageName?.toString()
                if (activeRoot != null && !activePkg.isNullOrEmpty() && activePkg != this.packageName) {
                    result.add(Pair(activePkg, activeRoot))
                }
            }
        } catch (_: Exception) {
        }
        return result
    }

    private fun scanAllVisibleWindowsForBlocks(): Boolean {
        val visible = getVisibleApplicationWindows()
        for ((pkg, _) in visible) {
            val decision = BlockerEngine.evaluatePackageBlock(this, pkg)
            if (decision.blocked) {
                enforceAppBlock(pkg, decision)
                return true
            }
        }
        return false
    }

    private fun scanAllVisibleWindowsForBlockedDomains(): Boolean {
        val blockedDomains = BlockerEngine.getActiveBlockedDomains(this)
        if (blockedDomains.isEmpty()) return false

        val visible = getVisibleApplicationWindows()
        for ((pkg, root) in visible) {
            val scanWeb = isBrowserPackage(pkg) || isKnownWebHost(pkg) || containsWebViewQuick(root)
            if (!scanWeb) continue
            val matchedDomain = inspectNodeForBlockedDomain(root, blockedDomains)
            if (matchedDomain != null) {
                BlockerEngine.recordBlockedAttempt(this, matchedDomain)
                ejectAndShowOverlay(
                    title = "$matchedDomain is blocked",
                    message = "Social websites are blocked by your FocusBloom plan so your daily limits stay accurate.",
                    badge = "Web Shield",
                    isTamper = false
                )
                return true
            }
        }
        return false
    }

    private fun tickVisibleWindowsIfInteractive() {
        val pm = getSystemService(POWER_SERVICE) as? PowerManager
        val km = getSystemService(KEYGUARD_SERVICE) as? KeyguardManager
        val isInteractive = pm?.isInteractive ?: true
        val isLocked = km?.isKeyguardLocked ?: false
        if (!isInteractive || isLocked) return

        val visibleWindows = getVisibleApplicationWindows()
        if (visibleWindows.isEmpty()) return

        val visiblePackages = visibleWindows.map { it.first }.toSet()
        BlockerEngine.tickVisiblePackages(this, visiblePackages, 1)

        // Immediately enforce if any visible app just crossed its daily limit on this tick
        for (pkg in visiblePackages) {
            val decision = BlockerEngine.evaluatePackageBlock(this, pkg)
            if (decision.blocked) {
                enforceAppBlock(pkg, decision)
                return
            }
        }

        // Also periodically check ALL visible split-screen browsers/WebViews on tick!
        scanAllVisibleWindowsForBlockedDomains()
    }

    private fun enforceAppBlock(pkg: String, decision: BlockerEngine.BlockDecision) {
        BlockerEngine.recordBlockedAttempt(this, pkg)
        FocusBloomNotificationListener.sweepBlockedNow(this)
        ejectAndShowOverlay(
            title = decision.displayTitle,
            message = decision.detailMessage,
            badge = if (decision.reason == "focus_session") "Focus Session" else "FocusBloom Shield",
            isTamper = decision.reason == "clock_tamper"
        )
    }

    private fun ejectAndShowOverlay(title: String, message: String, badge: String, isTamper: Boolean) {
        performGlobalAction(GLOBAL_ACTION_HOME)
        BlockOverlayManager.show(
            context = this,
            title = title,
            message = message,
            subtitleBadge = badge,
            isTamperAlert = isTamper,
            onReturnHome = { performGlobalAction(GLOBAL_ACTION_HOME) }
        )
    }

    private var lastAlarmRelaunchElapsedMs: Long = 0L

    private fun handleRingingAlarmGuard(pkg: String, className: String): Boolean {
        // M2: Never hijack incoming phone calls or emergency dialer!
        if (SocialCatalog.isEssentialPackage(pkg) && pkg != "com.android.systemui") {
            return false
        }

        val lowerClass = className.lowercase(Locale.ROOT)
        val root = rootInActiveWindow
        val text = collectWindowTextAndIds(root, maxNodes = 120).lowercase(Locale.ROOT)

        // Block Android Power Menu / Global Actions ("Power off", "Restart", global_actions viewId) while alarm is ringing!
        val isPowerMenu = lowerClass.contains("globalactions") ||
            lowerClass.contains("powermenu") ||
            text.contains("global_actions") ||
            ((pkg == "com.android.systemui" || pkg == "android") &&
                (text.contains("power off") || text.contains("restart") || text.contains("shut down")))

        if (isPowerMenu) {
            performGlobalAction(GLOBAL_ACTION_BACK)
            relaunchAlarmMissionScreen()
            return true
        }

        // M1: Block SystemUI FGS Manager / Active Apps "Stop" dialog while alarm is ringing!
        if (pkg == "com.android.systemui") {
            val isFgsDialog = lowerClass.contains("fgsmanager") ||
                text.contains("fgs_manager") ||
                text.contains("fgs_dialog") ||
                ((text.contains("focus blossom") || text.contains("focusbloom")) &&
                    (text.contains("active apps") || (text.contains("running") && text.contains("stop"))))
            if (isFgsDialog) {
                performGlobalAction(GLOBAL_ACTION_BACK)
                relaunchAlarmMissionScreen()
                return true
            }
            return false
        }

        // Block Force Stop / Settings tampering while alarm is ringing
        if (TAMPER_MONITORED_PACKAGES.contains(pkg) && !pkg.contains("permissioncontroller")) {
            performGlobalAction(GLOBAL_ACTION_BACK)
            relaunchAlarmMissionScreen()
            return true
        }

        // If user escaped to Home or another app while alarm is ringing (allow FocusBloom & camera permission dialog)
        if (pkg != this.packageName && !pkg.contains("permissioncontroller")) {
            relaunchAlarmMissionScreen()
            return true
        }

        return false
    }

    private fun relaunchAlarmMissionScreen() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastAlarmRelaunchElapsedMs < 1200L) return
        lastAlarmRelaunchElapsedMs = now
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("focusbloom://alarm-ring")).apply {
                setPackage(packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            startActivity(intent)
        } catch (_: Exception) {
        }
    }

    // ─── Surgical Tamper Guard (FocusBloom-ONLY + Active Toggle Screens) ─

    private fun isFocusBloomDetailHeader(root: AccessibilityNodeInfo?): Boolean {
        root ?: return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 100) {
            val node = queue.removeFirst()
            visited++
            val vid = node.viewIdResourceName?.lowercase(Locale.ROOT) ?: ""
            val txt = node.text?.toString()?.trim()?.lowercase(Locale.ROOT) ?: ""
            if ((vid.contains("entity_header_title") ||
                    vid.contains("action_bar_title") ||
                    vid.contains("collapsing_toolbar") ||
                    vid.contains("app_name")) && txt.isNotEmpty()
            ) {
                if (FOCUS_APP_TOKENS.any { txt.contains(it) }) {
                    return true
                }
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return false
    }

    private fun hasOtherAppDetailHeader(root: AccessibilityNodeInfo?): Boolean {
        root ?: return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        var sawOtherApp = false
        while (queue.isNotEmpty() && visited < 100) {
            val node = queue.removeFirst()
            visited++
            val vid = node.viewIdResourceName?.lowercase(Locale.ROOT) ?: ""
            val txt = node.text?.toString()?.trim()?.lowercase(Locale.ROOT) ?: ""
            if ((vid.contains("entity_header_title") || vid.contains("app_name")) && txt.isNotEmpty()) {
                if (FOCUS_APP_TOKENS.any { txt.contains(it) }) {
                    return false
                }
                sawOtherApp = true
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return sawOtherApp
    }

    private fun isOemSecurityOrPowerPackage(pkg: String): Boolean {
        return pkg.contains("permissioncontroller") ||
            pkg.contains("securitycenter") ||
            pkg.contains("safecenter") ||
            pkg.contains("systemmanager") ||
            pkg == "com.samsung.android.lool" ||
            pkg == "com.samsung.android.sm" ||
            pkg == "com.oneplus.security" ||
            pkg == "com.iqoo.secure" ||
            pkg == "com.vivo.permissionmanager" ||
            pkg == "com.transsion.phonemaster" ||
            pkg == "com.transsion.powercenter" ||
            pkg == "com.transsion.smartpanel"
    }

    private fun isNormalNotificationShade(lowerText: String, lowerClass: String): Boolean {
        val isExplicitFgs = lowerClass.contains("fgsmanager") ||
            lowerText.contains("fgs_manager") ||
            lowerText.contains("fgs_dialog")
        if (isExplicitFgs) return false
        return lowerText.contains("notification_stack_scroller") ||
            lowerText.contains("qs_panel") ||
            lowerText.contains("quick_settings_panel") ||
            lowerText.contains("status_bar_container")
    }

    private fun isRunningAppsSheetText(lowerText: String, lowerClass: String, windowPkg: String): Boolean {
        if (windowPkg == this.packageName) return false
        if (windowPkg == "com.android.systemui" && isNormalNotificationShade(lowerText, lowerClass)) {
            return false
        }
        val mentionsFocusApp = FOCUS_APP_TOKENS.any { lowerText.contains(it) }
        if (!mentionsFocusApp) return false

        val isExplicitFgs = lowerClass.contains("fgsmanager") ||
            lowerText.contains("fgs_manager") ||
            lowerText.contains("fgs_dialog")
        if (isExplicitFgs) return true

        // Require an explicit "stop" action together with running/active/battery sheet copy
        // so normal Recents overview swiping or Home screens never false-trigger!
        return lowerText.contains("stop") && (
            lowerText.contains("running apps") ||
                lowerText.contains("active apps") ||
                lowerText.contains("still running") ||
                lowerText.contains("running services") ||
                lowerText.contains("running") ||
                lowerText.contains("active") ||
                lowerText.contains("background") ||
                lowerText.contains("battery") ||
                lowerText.contains("performance")
            )
    }

    private fun findWindowRootForPackage(pkg: String): AccessibilityNodeInfo? {
        try {
            val active = rootInActiveWindow
            if (active != null && active.packageName?.toString() == pkg) {
                return active
            }
            windows?.forEach { win ->
                val r = win.root ?: return@forEach
                if (r.packageName?.toString() == pkg) {
                    return r
                }
            }
        } catch (_: Exception) {
        }
        return null
    }

    private fun checkAllWindowsForRunningAppsTamper(
        eventPkg: String = "",
        eventClass: String = ""
    ): Boolean {
        if (!BlockerEngine.isPlanActivelyLocked(this)) return false
        try {
            val candidateRoots = mutableListOf<Pair<String, AccessibilityNodeInfo>>()
            val seenRoots = mutableSetOf<AccessibilityNodeInfo>()

            fun addIfEligible(r: AccessibilityNodeInfo?) {
                if (r == null) return
                val wPkg = r.packageName?.toString() ?: return
                if (wPkg == this.packageName) return
                val eligible = wPkg == "com.android.systemui" ||
                    isLauncherOrRecentsPackage(wPkg) ||
                    isOemSecurityOrPowerPackage(wPkg)
                if (eligible && seenRoots.add(r)) {
                    candidateRoots.add(Pair(wPkg, r))
                }
            }

            addIfEligible(rootInActiveWindow)
            windows?.forEach { win -> addIfEligible(win.root) }

            for ((srcPkg, r) in candidateRoots) {
                val txt = collectWindowTextAndIds(r, maxNodes = 260).lowercase(Locale.ROOT)
                val clsForWindow = if (srcPkg == eventPkg) eventClass else ""
                if (isRunningAppsSheetText(txt, clsForWindow, srcPkg)) {
                    lastSettingsFocusAppElapsedMs = 0L
                    BlockerEngine.recordTamperEvent(this, "running_apps_tamper", srcPkg)
                    performGlobalAction(GLOBAL_ACTION_BACK)
                    performGlobalAction(GLOBAL_ACTION_HOME)
                    ejectAndShowOverlay(
                        title = "Protection is locked",
                        message = "Stopping FocusBloom from Running Apps is blocked until your locked plan finishes.",
                        badge = "Tamper Guard",
                        isTamper = true
                    )
                    return true
                }
            }
        } catch (_: Exception) {
        }
        return false
    }

    private fun checkTamperScreen(pkg: String, className: String): Boolean {
        val plan = BlockerEngine.getPlan(this) ?: return false
        if (!plan.isLocked || plan.remainingCommitmentMs <= 0L) {
            lastSettingsFocusAppElapsedMs = 0L
            return false
        }

        // Self-heal watchdog immediately if stopped from Active/Running Apps while locked
        if (!ProtectionWatchdogService.isRunning) {
            ProtectionWatchdogService.ensureRunning(this)
        }

        val lowerClass = className.lowercase(Locale.ROOT)

        // 1. SystemUI & OEM Launcher / Recents (HiOS/XOS "Running Apps", AOSP "Active Apps", One UI, MIUI):
        //    Delegate directly to per-window checkAllWindowsForRunningAppsTamper BEFORE touching rootInActiveWindow,
        //    so background SystemUI status-bar ticks while inside FocusBloom or Chrome NEVER scrape the active app!
        if (pkg == "com.android.systemui" || isLauncherOrRecentsPackage(pkg)) {
            return checkAllWindowsForRunningAppsTamper(eventPkg = pkg, eventClass = lowerClass)
        }

        // Resolve the exact window belonging to `pkg` (handles split-screen & floating OEM panels too!)
        val root = findWindowRootForPackage(pkg) ?: return false
        val snapshotText = collectWindowTextAndIds(root, maxNodes = 260)
        val lowerText = snapshotText.lowercase(Locale.ROOT)
        val mentionsFocusApp = FOCUS_APP_TOKENS.any { lowerText.contains(it) }
        val nowElapsed = SystemClock.elapsedRealtime()
        val isSettingsApp = pkg == "com.android.settings"

        val isFocusHeader = isFocusBloomDetailHeader(root)
        val isOtherHeader = !isFocusHeader && hasOtherAppDetailHeader(root)

        // Clear scrolled FocusBloom App Info context immediately when leaving Settings
        // or when opening ANY other app's App Info!
        if (!isSettingsApp || isOtherHeader) {
            lastSettingsFocusAppElapsedMs = 0L
        } else if (isFocusHeader ||
            (mentionsFocusApp && (lowerText.contains("force stop") ||
                lowerText.contains("uninstall") ||
                lowerText.contains("use focusbloom shield") ||
                lowerText.contains("use focus blossom shield") ||
                lowerText.contains("use service") ||
                lowerText.contains("deactivate this device admin") ||
                lowerText.contains("display over other apps") ||
                lowerText.contains("usage access") ||
                lowerText.contains("notification access")))
        ) {
            lastSettingsFocusAppElapsedMs = nowElapsed
        }
        // Only valid inside com.android.settings while scrolling FocusBloom's own detail screen
        val stickyOwnSettingsPage = isSettingsApp &&
            !isOtherHeader &&
            (nowElapsed - lastSettingsFocusAppElapsedMs) < STICKY_SETTINGS_WINDOW_MS

        // Allow narrow 90-second self-update window strictly for verified FocusBloom update / unknown-apps toggle
        if (BlockerEngine.isSelfUpdateWindowActive(this)) {
            val hasDangerousAction = DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) }
            val isUnknownSources = (lowerClass.contains("manageunknown") ||
                lowerClass.contains("unknownapp") ||
                lowerClass.contains("external_sources") ||
                lowerText.contains("install unknown") ||
                lowerText.contains("allow from this source")) && !lowerClass.contains("appdrawoverlay")
            val isPackageInstallerUpgrade = (pkg == "com.android.packageinstaller" || pkg == "com.google.android.packageinstaller") &&
                mentionsFocusApp && !hasDangerousAction

            if ((isUnknownSources && (mentionsFocusApp || stickyOwnSettingsPage) && !hasDangerousAction) || isPackageInstallerUpgrade) {
                return false
            }
        }

        // 1b. Android VPN dialogs (disconnect / override FocusBloom DNS shield)
        if (pkg == "com.android.vpndialogs") {
            if (plan.networkDnsShieldEnabled &&
                (mentionsFocusApp || lowerText.contains("disconnect") || lowerText.contains("vpn"))
            ) {
                lastSettingsFocusAppElapsedMs = 0L
                BlockerEngine.recordTamperEvent(this, "vpn_dialog_tamper", "$pkg/$className")
                performGlobalAction(GLOBAL_ACTION_BACK)
                ejectAndShowOverlay(
                    title = "Domain Shield is locked",
                    message = "Disconnecting FocusBloom Network Shield is blocked until your plan ends.",
                    badge = "Tamper Guard",
                    isTamper = true
                )
                return true
            }
            return false
        }

        // 2. PackageInstaller / Play Store: ONLY block if uninstalling FocusBloom itself!
        //    Uninstalling ANY OTHER app is 100% allowed!
        if (pkg.contains("packageinstaller") || pkg == "com.android.vending") {
            if (mentionsFocusApp && (lowerClass.contains("uninstall") || DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) })) {
                lastSettingsFocusAppElapsedMs = 0L
                BlockerEngine.recordTamperEvent(this, "uninstall_tamper", "$pkg/$className")
                performGlobalAction(GLOBAL_ACTION_BACK)
                ejectAndShowOverlay(
                    title = "Uninstall is locked",
                    message = "FocusBloom cannot be uninstalled until your locked commitment ends.",
                    badge = "Uninstall Guard",
                    isTamper = true
                )
                return true
            }
            return false
        }

        // 3. PermissionController / OEM Security & Power Managers (incl. Transsion Phone Master & Power Center):
        //    ONLY block when directly targeting FocusBloom!
        if (isOemSecurityOrPowerPackage(pkg)) {
            val dangerousOemAction = isRunningAppsSheetText(lowerText, lowerClass, pkg) ||
                (mentionsFocusApp && (DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) } ||
                    lowerText.contains("freeze") ||
                    lowerText.contains("accessibility") ||
                    lowerText.contains("device admin")))
            if (dangerousOemAction) {
                lastSettingsFocusAppElapsedMs = 0L
                BlockerEngine.recordTamperEvent(this, "oem_security_tamper", "$pkg/$className")
                performGlobalAction(GLOBAL_ACTION_BACK)
                ejectAndShowOverlay(
                    title = "Protection is locked",
                    message = "FocusBloom permissions and background protection cannot be changed while your plan is locked.",
                    badge = "Tamper Guard",
                    isTamper = true
                )
                return true
            }
            return false
        }

        // 4. Android Settings: Precision guard ONLY for:
        //    (a) Exact Date & Time toggle screen (not the top-level System menu)
        //    (b) Exact USB Debugging screen (not the top-level System menu)
        //    (c) FocusBloom's own App Info / Accessibility / Device Admin / Special App Access / VPN pages
        var tamperReason: String? = null
        if (isSettingsApp) {
            val isAllAppsList = lowerText.contains("search apps") ||
                lowerText.contains("recently opened apps") ||
                (lowerText.contains("see all") && lowerText.contains("apps"))

            val isAccessibilityStopDialog = (lowerText.contains("stop focusbloom") ||
                lowerText.contains("stop focus blossom") ||
                (mentionsFocusApp && ((lowerText.contains("stop") && lowerText.contains("service")) ||
                    lowerText.contains("turn off") ||
                    lowerText.contains("use focusbloom shield") ||
                    lowerText.contains("use focus blossom shield"))))

            val isSpecialAccessRevoke = !isAllAppsList && !isOtherHeader &&
                (isFocusHeader || mentionsFocusApp || stickyOwnSettingsPage) &&
                (lowerClass.contains("appdrawoverlay") ||
                    lowerClass.contains("usagestats") ||
                    lowerClass.contains("notificationaccess") ||
                    lowerText.contains("allow display over other apps") ||
                    lowerText.contains("display over other apps") ||
                    lowerText.contains("permit usage access") ||
                    lowerText.contains("allow notification access"))

            when {
                lowerClass.contains("datetimesettings") || lowerClass.contains("zonepicker") ||
                    lowerText.contains("set time automatically") ||
                    lowerText.contains("set time zone automatically") ||
                    lowerText.contains("use network-provided time") ->
                    tamperReason = "Date & Time toggles are locked during your commitment."

                lowerClass.contains("developmentsettings") || lowerClass.contains("usbdebugging") ||
                    lowerText.contains("usb debugging") ||
                    lowerText.contains("wireless debugging") ||
                    lowerText.contains("enable_adb") ->
                    tamperReason = "USB Debugging is locked during your commitment."

                plan.networkDnsShieldEnabled && (lowerClass.contains("vpnsettings") ||
                    (lowerText.contains("vpn") && mentionsFocusApp) ||
                    lowerText.contains("private dns provider hostname")) ->
                    tamperReason = "VPN & Private DNS toggles are locked while Domain Shield is active."

                isAccessibilityStopDialog ->
                    tamperReason = "FocusBloom Protection cannot be turned off until your plan finishes."

                isSpecialAccessRevoke ->
                    tamperReason = "FocusBloom special permissions cannot be revoked while your plan is locked."

                // FocusBloom's own App Info / Device Admin / Accessibility detail page (NEVER the All Apps list!)
                !isAllAppsList && !isOtherHeader && (isFocusHeader || stickyOwnSettingsPage ||
                    (mentionsFocusApp && (lowerClass.contains("deviceadmin") ||
                        lowerClass.contains("accessibility") ||
                        lowerClass.contains("installedappdetails") ||
                        lowerText.contains("deactivate this device admin")))) &&
                    (DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) } ||
                        lowerText.contains("use service") ||
                        lowerText.contains("accessibility") ||
                        lowerText.contains("shortcut") ||
                        lowerText.contains("device admin") ||
                        lowerClass.contains("deviceadmin") ||
                        lowerClass.contains("accessibility")) ->
                    tamperReason = "FocusBloom settings and uninstall controls are locked until your plan finishes."
            }
        }

        if (tamperReason != null) {
            lastSettingsFocusAppElapsedMs = 0L
            BlockerEngine.recordTamperEvent(this, "settings_tamper", "$pkg/$className")
            performGlobalAction(GLOBAL_ACTION_BACK)
            ejectAndShowOverlay(
                title = "Protection is locked",
                message = tamperReason,
                badge = "Tamper Guard",
                isTamper = true
            )
            return true
        }
        return false
    }

    private fun collectWindowTextAndIds(root: AccessibilityNodeInfo?, maxNodes: Int): String {
        root ?: return ""
        val sb = StringBuilder(1024)
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < maxNodes) {
            val node = queue.removeFirst()
            visited++
            node.text?.let { sb.append(it).append(' ') }
            node.contentDescription?.let { sb.append(it).append(' ') }
            node.viewIdResourceName?.let { sb.append(it).append(' ') }
            val count = node.childCount
            for (i in 0 until count) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return sb.toString()
    }

    // ─── Dynamic Browser, Custom Tab & WebView Domain Guard ────────────

    private fun refreshBrowserCache() {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PackageManager.MATCH_ALL
            } else {
                0
            }
            val resolved = packageManager.queryIntentActivities(intent, flags)
            val pkgs = resolved.mapNotNull { it.activityInfo?.packageName }.toMutableSet()
            pkgs.addAll(
                listOf(
                    "com.android.chrome",
                    "com.chrome.beta",
                    "com.chrome.dev",
                    "com.chrome.canary",
                    "org.mozilla.firefox",
                    "org.mozilla.firefox_beta",
                    "org.mozilla.focus",
                    "com.brave.browser",
                    "com.microsoft.emmx",
                    "com.sec.android.app.sbrowser",
                    "com.opera.browser",
                    "com.opera.mini.native",
                    "com.duckduckgo.mobile.android",
                    "com.vivaldi.browser",
                    "com.kiwibrowser.browser",
                    "mark.via.gp",
                    "org.torproject.torbrowser"
                )
            )
            cachedBrowserPackages = pkgs
            browserCacheUpdatedElapsedMs = SystemClock.elapsedRealtime()
        } catch (_: Exception) {
        }
    }

    private fun isBrowserPackage(pkg: String): Boolean {
        val now = SystemClock.elapsedRealtime()
        if (cachedBrowserPackages.isEmpty() || now - browserCacheUpdatedElapsedMs > BROWSER_CACHE_TTL_MS) {
            refreshBrowserCache()
        }
        return cachedBrowserPackages.contains(pkg)
    }

    private fun isKnownWebHost(pkg: String): Boolean {
        return pkg == "com.google.android.googlequicksearchbox" ||
            pkg == "com.whatsapp" ||
            pkg == "org.telegram.messenger" ||
            pkg == "com.discord" ||
            pkg == "com.google.android.gm" ||
            pkg.startsWith("org.chromium.webapk")
    }

    private fun containsWebViewQuick(root: AccessibilityNodeInfo): Boolean {
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 40) {
            val node = queue.removeFirst()
            visited++
            val cls = node.className?.toString() ?: ""
            if (cls.contains("WebView")) return true
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return false
    }

    /**
     * Strictly inspect ONLY browser URL/address bars and Custom Tab URL headers.
     * NEVER scans arbitrary TextViews on the New Tab Page, bookmarks, or Google Search results
     * so studying in Chrome/Brave/Firefox works seamlessly while blocked social domains are caught.
     */
    private fun inspectNodeForBlockedDomain(
        root: AccessibilityNodeInfo?,
        blockedDomains: Set<String>
    ): String? {
        root ?: return null
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        val maxNodes = 90

        while (queue.isNotEmpty() && visited < maxNodes) {
            val node = queue.removeFirst()
            visited++

            val viewId = node.viewIdResourceName?.substringAfterLast('/') ?: ""
            val lowerId = viewId.lowercase(Locale.ROOT)
            val cls = node.className?.toString() ?: ""
            val text = node.text?.toString()?.trim()

            val isStrictUrlBar = KNOWN_URL_BAR_IDS.contains(viewId) ||
                lowerId == "url" ||
                lowerId.contains("url_bar") ||
                lowerId.contains("location_bar") ||
                lowerId.contains("addressbar") ||
                lowerId.contains("address_bar") ||
                lowerId.contains("omnibox") ||
                lowerId.contains("url_field") ||
                lowerId.contains("custom_tab_url") ||
                lowerId == "toolbar_subtitle"

            if (isStrictUrlBar && !text.isNullOrBlank()) {
                // Skip empty / chrome internal pages / search hints
                if (!text.startsWith("Search", ignoreCase = true) &&
                    !text.startsWith("chrome://", ignoreCase = true) &&
                    !text.startsWith("about:", ignoreCase = true)
                ) {
                    val extractedHost = SocialCatalog.extractHostFromUrlBarText(text)
                    if (extractedHost != null && !SocialCatalog.isEducationalAllowedHost(extractedHost)) {
                        val matched = SocialCatalog.matchesBlockedDomain(extractedHost, blockedDomains)
                        if (matched != null) return matched
                    }
                }
            }

            // For in-app WebViews / Custom Tabs outside main browsers, check WebView URL metadata
            // without descending into webpage DOM children (which would waste the 90-node budget)
            if (cls.contains("WebView")) {
                val desc = node.contentDescription?.toString()?.trim()
                if (!desc.isNullOrBlank() && (desc.startsWith("http://") || desc.startsWith("https://"))) {
                    val host = SocialCatalog.extractHostFromUrlBarText(desc)
                    if (host != null && !SocialCatalog.isEducationalAllowedHost(host)) {
                        val matched = SocialCatalog.matchesBlockedDomain(host, blockedDomains)
                        if (matched != null) return matched
                    }
                }
                continue
            }

            val count = node.childCount
            for (i in 0 until count) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return null
    }
}
