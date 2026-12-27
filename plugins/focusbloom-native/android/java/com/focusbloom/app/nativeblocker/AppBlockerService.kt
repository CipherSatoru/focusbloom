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
            "com.samsung.android.lool",
            "com.samsung.android.sm",
            "com.miui.securitycenter",
            "com.coloros.safecenter",
            "com.oplus.safecenter",
            "com.huawei.systemmanager",
            "com.oneplus.security",
            "com.iqoo.secure",
            "com.vivo.permissionmanager"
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
    private var browserCacheUpdatedElapsedMs: Long = 0L
    private var lastSettingsFocusAppElapsedMs: Long = 0L

    private val quotaTickRunnable = object : Runnable {
        override fun run() {
            try {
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

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        event ?: return
        val pkg = event.packageName?.toString() ?: return
        val className = event.className?.toString() ?: ""
        val type = event.eventType

        if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastContentScanElapsedMs < CONTENT_THROTTLE_MS) return

            val isTamperPkg = TAMPER_MONITORED_PACKAGES.contains(pkg)
            val isBrowserOrWebHost = isBrowserPackage(pkg) || isKnownWebHost(pkg)
            if (!isTamperPkg && !isBrowserOrWebHost) return
            lastContentScanElapsedMs = now
        }

        // 0. Unstoppable Alarm & Study Check-In Guard:
        //    Block Power Menu ("Power off" / "Restart") and keep alarm mission pinned to screen!
        if (StudentAlarmEngine.isAnyAlarmRinging(this)) {
            if (handleRingingAlarmGuard(pkg, className)) {
                return
            }
        }

        // 1. Check tamper guard first when a strict commitment is locked
        if (TAMPER_MONITORED_PACKAGES.contains(pkg) && BlockerEngine.isPlanActivelyLocked(this)) {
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

    // ─── Hardened Tamper Guard (SubSettings + Scrolled App Info + FGS Manager) ─

    private fun checkTamperScreen(pkg: String, className: String): Boolean {
        val plan = BlockerEngine.getPlan(this) ?: return false
        if (!plan.isLocked || plan.remainingCommitmentMs <= 0L) return false

        val root = rootInActiveWindow
        val snapshotText = collectWindowTextAndIds(root, maxNodes = 250)
        val lowerText = snapshotText.lowercase(Locale.ROOT)
        val lowerClass = className.lowercase(Locale.ROOT)
        val mentionsFocusApp = FOCUS_APP_TOKENS.any { lowerText.contains(it) }
        val nowElapsed = SystemClock.elapsedRealtime()

        // Track sticky FocusBloom presence inside Settings/AppInfo so scrolling down stays guarded!
        if ((pkg == "com.android.settings" || pkg.contains("securitycenter") || pkg.contains("safecenter")) && mentionsFocusApp) {
            lastSettingsFocusAppElapsedMs = nowElapsed
        }
        val stickyFocusContext = (nowElapsed - lastSettingsFocusAppElapsedMs) < STICKY_SETTINGS_WINDOW_MS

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

            if ((isUnknownSources && (mentionsFocusApp || stickyFocusContext) && !hasDangerousAction) || isPackageInstallerUpgrade) {
                return false
            }
        }

        // CRITICAL (B1 / B3): For com.android.systemui, NEVER trigger on normal Notification Shade!
        // Only trigger on Android 13+ FGS Manager / Active Apps stop dialog targeting FocusBloom.
        if (pkg == "com.android.systemui") {
            val isFgsDialog = lowerClass.contains("fgsmanager") ||
                lowerText.contains("fgs_manager") ||
                lowerText.contains("fgs_dialog") ||
                (mentionsFocusApp && (lowerText.contains("active apps") ||
                    (lowerText.contains("running") && lowerText.contains("stop"))))
            if (isFgsDialog) {
                BlockerEngine.recordTamperEvent(this, "systemui_fgs_tamper", "$pkg/$className")
                performGlobalAction(GLOBAL_ACTION_BACK)
                ejectAndShowOverlay(
                    title = "Protection is locked",
                    message = "Stopping FocusBloom from Active Apps is blocked during a locked plan.",
                    badge = "Tamper Guard",
                    isTamper = true
                )
                return true
            }
            return false
        }

        var tamperReason: String? = null
        val isSettingsApp = pkg == "com.android.settings"

        // 1. Class name + Android 10–15 SubSettings fragment header/viewId detection
        when {
            lowerClass.contains("datetimesettings") || lowerClass.contains("zonepicker") ||
                (isSettingsApp && (lowerText.contains("set time automatically") ||
                    lowerText.contains("set time zone automatically") ||
                    lowerText.contains("automatic date & time") ||
                    lowerText.contains("date_time_settings") ||
                    lowerText.contains("date & time"))) ->
                tamperReason = "Date & Time settings are locked during your commitment."

            lowerClass.contains("developmentsettings") || lowerClass.contains("usbdebugging") ||
                (isSettingsApp && (lowerText.contains("usb debugging") ||
                    lowerText.contains("wireless debugging") ||
                    lowerText.contains("developer options") ||
                    lowerText.contains("enable_adb"))) ->
                tamperReason = "Developer Options are locked during your commitment."

            lowerClass.contains("localelisteditor") || lowerClass.contains("localesettings") ||
                (isSettingsApp && (lowerText.contains("add a language") ||
                    lowerText.contains("system languages") ||
                    lowerText.contains("app languages"))) ->
                tamperReason = "System language settings are locked during your strict commitment."

            plan.networkDnsShieldEnabled && (lowerClass.contains("vpnsettings") ||
                (isSettingsApp && (lowerText.contains("private dns") ||
                    lowerText.contains("vpn_settings") ||
                    (lowerText.contains("vpn") && (lowerText.contains("focusbloom") || lowerText.contains("focus blossom")))))) ->
                tamperReason = "VPN and Private DNS settings are locked while Network Domain Shield is active."

            (lowerClass.contains("deviceadmin") || lowerClass.contains("accessibility") ||
                lowerClass.contains("usageaccess") || lowerClass.contains("overlay") ||
                lowerClass.contains("notificationaccess") || lowerClass.contains("installedappdetails") ||
                lowerClass.contains("appinfo") || lowerClass.contains("uninstaller") ||
                lowerClass.contains("applicationdetails")) && (mentionsFocusApp || stickyFocusContext) ->
                tamperReason = "FocusBloom settings and uninstall controls are locked until your plan ends."

            pkg == "com.android.vending" && mentionsFocusApp && DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) } ->
                tamperReason = "Uninstalling FocusBloom is locked until your commitment finishes."

            (pkg.contains("packageinstaller") || pkg.contains("securitycenter") || pkg.contains("safecenter") ||
                pkg.contains("systemmanager") || pkg.contains("permissioncontroller")) &&
                (mentionsFocusApp || stickyFocusContext) ->
                tamperReason = "FocusBloom protection settings are locked until your plan finishes."

            // Scrolled App Info screen inside com.android.settings (stickyFocusContext stays true for 15s!)
            isSettingsApp && (mentionsFocusApp || stickyFocusContext) &&
                (DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) } ||
                    lowerText.contains("entity_header") ||
                    (lowerText.contains("use focusbloom shield") || lowerText.contains("use focus blossom shield"))) ->
                tamperReason = "FocusBloom settings are locked until your strict commitment finishes."
        }

        if (tamperReason != null) {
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

    private fun inspectNodeForBlockedDomain(
        root: AccessibilityNodeInfo?,
        blockedDomains: Set<String>
    ): String? {
        root ?: return null
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        val maxNodes = 120

        while (queue.isNotEmpty() && visited < maxNodes) {
            val node = queue.removeFirst()
            visited++

            val viewId = node.viewIdResourceName?.substringAfterLast('/') ?: ""
            val cls = node.className?.toString() ?: ""
            val text = node.text?.toString()

            val isUrlCandidate = KNOWN_URL_BAR_IDS.contains(viewId) ||
                viewId.contains("url", ignoreCase = true) ||
                viewId.contains("address", ignoreCase = true) ||
                cls.endsWith("EditText") ||
                (cls.endsWith("TextView") && !text.isNullOrBlank() && text.contains('.') && !text.contains(' '))

            if (isUrlCandidate && !text.isNullOrBlank()) {
                val extractedHost = SocialCatalog.extractHostFromUrlBarText(text)
                if (extractedHost != null) {
                    val matched = SocialCatalog.matchesBlockedDomain(extractedHost, blockedDomains)
                    if (matched != null) return matched
                }
            }

            if (cls.contains("WebView")) {
                val desc = node.contentDescription?.toString()
                if (!desc.isNullOrBlank()) {
                    val host = SocialCatalog.extractHostFromUrlBarText(desc)
                    if (host != null) {
                        val matched = SocialCatalog.matchesBlockedDomain(host, blockedDomains)
                        if (matched != null) return matched
                    }
                }
            }

            val count = node.childCount
            for (i in 0 until count) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return null
    }
}
