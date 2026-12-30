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
import android.provider.Browser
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
 *    - Never false-triggers while the user is actively typing in a focused address bar or viewing suggestions.
 *    - Closes/replaces blocked browser tabs with a clean tab instead of locking the user out of their browser.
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
        private const val WEB_REDIRECT_DEBOUNCE_MS = 950L
        private const val FOCUSED_TYPING_GRACE_MS = 3_000L
        private const val RECENT_REDIRECT_NO_GRACE_MS = 2_500L
        private const val CLEAN_BROWSER_TAB_URL = "https://www.google.com"

        private val TAMPER_MONITORED_PACKAGES = setOf(
            "com.android.settings",
            "android",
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
            "focusbloom",
            "focus bloom"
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
            "mozac_browser_toolbar_edit_url_view",
            "display_url",
            "url_field",
            "url_input",
            "url_text",
            "et_url",
            "tv_url",
            "search_bar_url",
            "googleapp_browser_url",
            "omnibox_text_field",
            "omniboxTextInput",
            "bro_omnibar_address_title_text",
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
    private var lastWebRedirectPkg: String = ""
    private var lastWebRedirectDomain: String = ""
    private var lastWebRedirectElapsedMs: Long = 0L
    private var lastFocusedUrlText: String = ""
    private var lastFocusedUrlChangedElapsedMs: Long = 0L

    private val quotaTickRunnable = object : Runnable {
        override fun run() {
            try {
                if (BlockerEngine.isStrictProtectionActive(this@AppBlockerService)) {
                    if (!ProtectionWatchdogService.isRunning) {
                        ProtectionWatchdogService.ensureRunning(this@AppBlockerService)
                    }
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
        val plan = BlockerEngine.getPlan(this)
        val hasActiveGuard = BlockerEngine.isStrictProtectionActive(this) ||
            (plan != null && (plan.blockAllSocial || plan.rules.isNotEmpty() || plan.customBlockedDomains.isNotEmpty()))
        if (hasActiveGuard) {
            ProtectionWatchdogService.ensureRunning(this)
        }
        refreshBrowserCache()
        refreshLauncherCache()
        handler.removeCallbacks(quotaTickRunnable)
        handler.postDelayed(quotaTickRunnable, 1000L)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        BlockOverlayManager.dismiss(this)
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
        val strictProtected = BlockerEngine.isStrictProtectionActive(this)

        // Pre-entry click guard: block tapping FocusBloom inside Settings/Accessibility/Device Admin/Usage/Overlay lists
        // while keeping general Accessibility settings and ALL other apps 100% usable!
        if (type == AccessibilityEvent.TYPE_VIEW_CLICKED) {
            if (isTamperPkg && strictProtected && checkSettingsClickTamper(event, pkg, className)) {
                return
            }
            return
        }

        // NEVER throttle tamper-monitored packages (Settings, SystemUI, Launcher Running Apps sheet)
        // so fast taps on "Stop", "Accessibility", or "Uninstall" are caught with 0ms latency!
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

        // 1. Check tamper guard first with 0ms latency when a strict commitment or focus session is active
        if (isTamperPkg && strictProtected) {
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
            val isRealBrowser = isBrowserPackage(pkg)
            val scanWeb = isRealBrowser || isKnownWebHost(pkg) || containsWebViewQuick(root)
            if (!scanWeb) continue
            val matchedDomain = inspectNodeForBlockedDomain(
                root = root,
                blockedDomains = blockedDomains,
                isRealBrowser = isRealBrowser,
                pkg = pkg,
                allowFocusedBareDomainGrace = true
            )
            if (matchedDomain != null) {
                val samePkgWindowCount = visible.count { it.first == pkg }
                handleBlockedBrowserDomain(pkg, matchedDomain, isRealBrowser, samePkgWindowCount)
                return true
            }
        }
        return false
    }

    /**
     * Closes / replaces ONLY the blocked tab inside the browser and switches to a clean new tab,
     * instead of ejecting the user to Home and trapping the browser in a reload loop.
     * Shows a calm, non-blocking top banner so the user can keep studying in their browser immediately.
     *
     * Red-team anti-bypass guarantees:
     * - Multi-instance split-screen of the same browser (`samePkgWindowCount > 1`): immediately ejects
     *   so Back / ACTION_VIEW can never hit a decoy clean window while the second pane stays on YouTube.
     * - Verification steps scan ALL visible windows of `pkg` with `allowFocusedBareDomainGrace = false`,
     *   so tapping `url_bar` right after a block cannot cancel the 180ms/800ms fallbacks.
     */
    private fun handleBlockedBrowserDomain(
        pkg: String,
        matchedDomain: String,
        isRealBrowser: Boolean,
        samePkgWindowCount: Int
    ) {
        val now = SystemClock.elapsedRealtime()
        if (pkg == lastWebRedirectPkg &&
            matchedDomain == lastWebRedirectDomain &&
            now - lastWebRedirectElapsedMs < WEB_REDIRECT_DEBOUNCE_MS
        ) {
            return
        }
        lastWebRedirectPkg = pkg
        lastWebRedirectDomain = matchedDomain
        lastWebRedirectElapsedMs = now

        BlockerEngine.recordBlockedAttempt(this, matchedDomain)

        // Dual-window same-browser split-screen (e.g. 2 Chrome windows): Back/Intent could hit the wrong pane.
        if (samePkgWindowCount > 1) {
            ejectAndShowOverlay(
                title = "$matchedDomain is blocked",
                message = "Social websites are blocked by your FocusBloom plan across all split-screen windows.",
                badge = "Web Shield",
                isTamper = false
            )
            return
        }

        if (isRealBrowser) {
            BlockOverlayManager.showBriefBanner(
                context = this,
                title = "$matchedDomain blocked",
                subtitle = "Blocked page closed · Keeping browser open"
            )
            // Step 1: Back out of the blocked page in the current tab (returns to previous study page or closes tab)
            performGlobalAction(GLOBAL_ACTION_BACK)

            // Step 2 (180ms): Check ALL visible windows of `pkg` (without focused-typing grace!).
            // If Back left ANY window of `pkg` on a blocked page OR exited to the launcher,
            // switch that browser to a clean tab so reopening the browser NEVER reloads the blocked site!
            handler.postDelayed({
                try {
                    val activeDomains = BlockerEngine.getActiveBlockedDomains(this@AppBlockerService)
                    if (activeDomains.isEmpty()) return@postDelayed
                    val visibleNow = getVisibleApplicationWindows()
                    val pkgWindows = visibleNow.filter { it.first == pkg }
                    val stillMatched = pkgWindows.firstNotNullOfOrNull { (_, winRoot) ->
                        inspectNodeForBlockedDomain(
                            root = winRoot,
                            blockedDomains = activeDomains,
                            isRealBrowser = true,
                            pkg = pkg,
                            allowFocusedBareDomainGrace = false
                        )
                    }
                    if (pkgWindows.size > 1 && stillMatched != null) {
                        ejectAndShowOverlay(
                            title = "$stillMatched is blocked",
                            message = "Social websites are blocked by your FocusBloom plan across all split-screen windows.",
                            badge = "Web Shield",
                            isTamper = false
                        )
                        return@postDelayed
                    }
                    val activePkg = rootInActiveWindow?.packageName?.toString() ?: ""
                    val exitedToLauncher = pkgWindows.isEmpty() &&
                        (activePkg.isEmpty() || isLauncherOrRecentsPackage(activePkg))

                    if (stillMatched != null || exitedToLauncher) {
                        openCleanTabInBrowser(pkg)
                    }
                } catch (_: Exception) {
                }
            }, 180L)

            // Step 3 (800ms loophole safety net): Scan ALL visible windows of `pkg` with focused grace disabled.
            // If an unusual browser ignored BOTH Back and clean-tab intent, enforce full-screen overlay.
            handler.postDelayed({
                try {
                    val activeDomains = BlockerEngine.getActiveBlockedDomains(this@AppBlockerService)
                    if (activeDomains.isEmpty()) return@postDelayed
                    val pkgWindows = getVisibleApplicationWindows().filter { it.first == pkg }
                    val stillMatched = pkgWindows.firstNotNullOfOrNull { (_, winRoot) ->
                        inspectNodeForBlockedDomain(
                            root = winRoot,
                            blockedDomains = activeDomains,
                            isRealBrowser = true,
                            pkg = pkg,
                            allowFocusedBareDomainGrace = false
                        )
                    }
                    if (stillMatched != null) {
                        ejectAndShowOverlay(
                            title = "$stillMatched is blocked",
                            message = "FocusBloom could not replace this browser tab automatically. Return to Home and open a clean tab.",
                            badge = "Web Shield",
                            isTamper = false
                        )
                    }
                } catch (_: Exception) {
                }
            }, 800L)
        } else {
            // In-app WebView / Custom Tab (e.g. WhatsApp, Telegram, Gmail, Google App): close via Back cleanly
            BlockOverlayManager.showBriefBanner(
                context = this,
                title = "$matchedDomain blocked",
                subtitle = "Returned cleanly to your app"
            )
            performGlobalAction(GLOBAL_ACTION_BACK)
            handler.postDelayed({
                try {
                    val activeDomains = BlockerEngine.getActiveBlockedDomains(this@AppBlockerService)
                    if (activeDomains.isEmpty()) return@postDelayed
                    val hostWindows = getVisibleApplicationWindows().filter { it.first == pkg }
                    val stillMatched = hostWindows.firstNotNullOfOrNull { (_, winRoot) ->
                        inspectNodeForBlockedDomain(
                            root = winRoot,
                            blockedDomains = activeDomains,
                            isRealBrowser = false,
                            pkg = pkg,
                            allowFocusedBareDomainGrace = false
                        )
                    }
                    if (stillMatched != null) {
                        ejectAndShowOverlay(
                            title = "$stillMatched is blocked",
                            message = "Social websites are blocked by your FocusBloom plan.",
                            badge = "Web Shield",
                            isTamper = false
                        )
                    }
                } catch (_: Exception) {
                }
            }, 450L)
        }
    }

    private fun openCleanTabInBrowser(browserPkg: String) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(CLEAN_BROWSER_TAB_URL)).apply {
                setPackage(browserPkg)
                putExtra(Browser.EXTRA_APPLICATION_ID, "$packageName.clean_tab")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(intent)
        } catch (_: Exception) {
            try {
                val fallback = packageManager.getLaunchIntentForPackage(browserPkg)?.apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (fallback != null) startActivity(fallback)
            } catch (_: Exception) {
            }
        }
    }

    private fun tickVisibleWindowsIfInteractive() {
        val pm = getSystemService(POWER_SERVICE) as? PowerManager
        val km = getSystemService(KEYGUARD_SERVICE) as? KeyguardManager
        val isInteractive = pm?.isInteractive ?: true
        val isLocked = km?.isKeyguardLocked ?: false
        if (!isInteractive || isLocked) return

        if (BlockerEngine.isStrictProtectionActive(this)) {
            if (checkAllWindowsForRunningAppsTamper()) return
        }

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
        var coinLabel: String? = null
        var coinHint: String? = null
        var onCoinRedeem: (() -> Unit)? = null

        if (decision.reason == "daily_limit_reached") {
            val elig = BlockerEngine.canRedeemExtraMinute(this, pkg)
            if (elig.eligible) {
                coinLabel = "Use 3 Gold Coins for +1 min (Balance: ${elig.goldCoins})"
                onCoinRedeem = {
                    val (ok, msg) = BlockerEngine.redeemGoldCoinsForExtraMinute(this, pkg)
                    android.widget.Toast.makeText(applicationContext, msg, android.widget.Toast.LENGTH_SHORT).show()
                    if (ok) {
                        try {
                            packageManager.getLaunchIntentForPackage(pkg)?.apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                startActivity(this)
                            }
                        } catch (_: Exception) {
                        }
                    } else {
                        performGlobalAction(GLOBAL_ACTION_HOME)
                    }
                }
            } else if (elig.remainingRedemptionsToday > 0) {
                coinHint = "Earn 3 Gold Coins to unlock +1 extra minute (Balance: ${elig.goldCoins})"
            }
        }

        ejectAndShowOverlay(
            title = decision.displayTitle,
            message = decision.detailMessage,
            badge = if (decision.reason == "focus_session") "Focus Session" else "FocusBloom Shield",
            isTamper = decision.reason == "clock_tamper",
            coinActionLabel = coinLabel,
            coinHintText = coinHint,
            onCoinRedeem = onCoinRedeem
        )
    }

    private fun ejectAndShowOverlay(
        title: String,
        message: String,
        badge: String,
        isTamper: Boolean,
        coinActionLabel: String? = null,
        coinHintText: String? = null,
        onCoinRedeem: (() -> Unit)? = null
    ) {
        performGlobalAction(GLOBAL_ACTION_HOME)
        BlockOverlayManager.show(
            context = this,
            title = title,
            message = message,
            subtitleBadge = badge,
            isTamperAlert = isTamper,
            coinActionLabel = coinActionLabel,
            coinHintText = coinHintText,
            onCoinRedeem = onCoinRedeem,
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
                ((text.contains("focus blossom") || text.contains("focus bloom") || text.contains("focusbloom")) &&
                    (text.contains("active apps") || (text.contains("running") && text.contains("stop"))))
            if (isFgsDialog) {
                performGlobalAction(GLOBAL_ACTION_BACK)
                relaunchAlarmMissionScreen()
                return true
            }
            return false
        }

        // Block Force Stop / Settings tampering while alarm is ringing (power menus for "android" already blocked above)
        if (pkg != "android" && TAMPER_MONITORED_PACKAGES.contains(pkg) && !pkg.contains("permissioncontroller")) {
            performGlobalAction(GLOBAL_ACTION_BACK)
            relaunchAlarmMissionScreen()
            return true
        }

        // If user escaped to Home or another app while alarm is ringing (allow FocusBloom & camera permission dialog)
        if (pkg != this.packageName && pkg != "android" && !pkg.contains("permissioncontroller")) {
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
        while (queue.isNotEmpty() && visited < 140) {
            val node = queue.removeFirst()
            visited++
            val vid = node.viewIdResourceName?.lowercase(Locale.ROOT) ?: ""
            val cls = node.className?.toString()?.lowercase(Locale.ROOT) ?: ""
            val txt = node.text?.toString()?.trim()?.lowercase(Locale.ROOT) ?: ""
            val desc = node.contentDescription?.toString()?.trim()?.lowercase(Locale.ROOT) ?: ""

            // 1. Named Settings header / entity title / DeviceAdminAdd admin_name views
            if ((vid.contains("entity_header_title") ||
                    vid.contains("admin_name") ||
                    vid.contains("action_bar_title") ||
                    vid.contains("collapsing_toolbar") ||
                    vid.contains("toolbar_title") ||
                    vid.contains("header_title") ||
                    vid.contains("app_name")) && (txt.isNotEmpty() || desc.isNotEmpty())
            ) {
                if (FOCUS_APP_TOKENS.any { txt.contains(it) || desc.contains(it) }) {
                    return true
                }
            }

            // 2. Standard Android / HiOS / XOS Toolbar title TextViews (scan nested descendants, not just depth 1!)
            if (cls.contains("toolbar") || cls.contains("actionbar") || vid.contains("action_bar") || vid.contains("toolbar")) {
                val tbText = collectWindowTextAndIds(node, maxNodes = 24).lowercase(Locale.ROOT)
                if (FOCUS_APP_TOKENS.any { tbText.contains(it) }) {
                    return true
                }
            }

            // 3. Explicit accessibility heading near the top of the screen
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && node.isHeading && txt.isNotEmpty()) {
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
            if ((vid.contains("entity_header_title") || vid.contains("admin_name") || vid.contains("app_name")) && txt.isNotEmpty()) {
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

    private fun isGeneralAccessibilityList(lowerText: String): Boolean {
        var categorySignals = 0
        if (lowerText.contains("talkback")) categorySignals++
        if (lowerText.contains("select to speak")) categorySignals++
        if (lowerText.contains("switch access")) categorySignals++
        if (lowerText.contains("color and motion") || lowerText.contains("display size")) categorySignals++
        if (lowerText.contains("interaction controls") || lowerText.contains("timing controls")) categorySignals++
        if (lowerText.contains("captions") || lowerText.contains("audio adjustment") || lowerText.contains("hearing")) categorySignals++
        if (lowerText.contains("downloaded apps") || lowerText.contains("installed services") || lowerText.contains("downloaded services")) categorySignals++
        return categorySignals >= 2
    }

    private fun hasSingleAppDetailMarkers(lowerText: String): Boolean {
        return lowerText.contains("entity_header_title") ||
            lowerText.contains("admin_name") ||
            lowerText.contains("deactivate this device admin") ||
            lowerText.contains("remove active admin") ||
            lowerText.contains("permit usage access") ||
            lowerText.contains("allow usage tracking") ||
            lowerText.contains("allow display over other apps") ||
            lowerText.contains("allow notification access") ||
            lowerText.contains("use focusbloom") ||
            lowerText.contains("use focus blossom") ||
            lowerText.contains("use focus bloom") ||
            lowerText.contains("use service") ||
            lowerText.contains("force stop")
    }

    private fun isMultiAppListHeader(root: AccessibilityNodeInfo?, lowerText: String, lowerClass: String): Boolean {
        // NEVER classify single-app detail / deactivation screens (e.g., DeviceAdminAdd) as multi-app lists!
        if (lowerClass.contains("deviceadminadd") || hasSingleAppDetailMarkers(lowerText)) {
            return false
        }
        if (isGeneralAccessibilityList(lowerText)) return true
        val listTitles = listOf(
            "downloaded apps",
            "downloaded services",
            "installed apps",
            "installed services",
            "all apps",
            "manage apps",
            "special app access",
            "device admin apps",
            "device administrators",
            "usage access",
            "display over other apps",
            "appear on top",
            "notification access",
            "device & app notifications",
            "battery usage"
        )
        root ?: return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 60) {
            val node = queue.removeFirst()
            visited++
            val vid = node.viewIdResourceName?.lowercase(Locale.ROOT) ?: ""
            val cls = node.className?.toString()?.lowercase(Locale.ROOT) ?: ""
            val txt = node.text?.toString()?.trim()?.lowercase(Locale.ROOT) ?: ""
            val isToolbarOrTitle = cls.contains("toolbar") ||
                cls.contains("actionbar") ||
                vid.contains("action_bar") ||
                vid.contains("toolbar") ||
                vid.contains("collapsing_toolbar") ||
                vid.contains("header_title")
            if (isToolbarOrTitle) {
                if (txt.isNotEmpty() && listTitles.any { txt == it || txt.contains(it) }) return true
                val tbText = collectWindowTextAndIds(node, maxNodes = 16).lowercase(Locale.ROOT)
                if (tbText.isNotEmpty() && listTitles.any { tbText.contains(it) }) return true
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return false
    }

    private fun containsToggleWidget(root: AccessibilityNodeInfo?): Boolean {
        root ?: return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 120) {
            val node = queue.removeFirst()
            visited++
            val cls = node.className?.toString()?.lowercase(Locale.ROOT) ?: ""
            if (node.isCheckable ||
                cls.contains("switch") ||
                cls.contains("checkbox") ||
                cls.contains("togglebutton")
            ) {
                return true
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }
        return false
    }

    /**
     * Pre-entry click guard: intercepts tapping FocusBloom's row OR an inline Switch/CheckBox
     * on FocusBloom's row inside Settings lists (Accessibility, Usage Access, Display Over Other Apps,
     * Device Admin, Notification Access, App Info) while a locked plan or strict focus session is active,
     * without ever blocking general Settings or other apps!
     */
    private fun checkSettingsClickTamper(event: AccessibilityEvent, pkg: String, className: String): Boolean {
        if (pkg != "com.android.settings" && pkg != "android" && !isOemSecurityOrPowerPackage(pkg)) {
            return false
        }
        val clickedText = buildString {
            event.text?.forEach { append(it).append(' ') }
            event.contentDescription?.let { append(it).append(' ') }
            event.source?.let { src ->
                append(collectWindowTextAndIds(src, maxNodes = 16))
            }
        }.lowercase(Locale.ROOT)

        var targetsFocusApp = FOCUS_APP_TOKENS.any { clickedText.contains(it) }

        // If user tapped an inline Switch/CheckBox or inner widget on FocusBloom's row,
        // walk up 1–2 parent row containers (never walking up into a RecyclerView/ListView!)
        if (!targetsFocusApp) {
            var ancestor = event.source?.parent
            var depth = 0
            while (ancestor != null && depth < 2) {
                val aCls = ancestor.className?.toString()?.lowercase(Locale.ROOT) ?: ""
                if (aCls.contains("recyclerview") || aCls.contains("listview") || aCls.contains("scrollview")) {
                    break
                }
                // Only inspect compact row containers (<= 10 direct children) so we never match a whole list
                if (ancestor.childCount <= 10) {
                    val rowTxt = collectWindowTextAndIds(ancestor, maxNodes = 18).lowercase(Locale.ROOT)
                    if (FOCUS_APP_TOKENS.any { rowTxt.contains(it) }) {
                        targetsFocusApp = true
                        break
                    }
                }
                ancestor = ancestor.parent
                depth++
            }
        }

        if (!targetsFocusApp) return false

        // Allow narrow 90-second self-update window strictly for Install Unknown Apps
        if (BlockerEngine.isSelfUpdateWindowActive(this)) {
            val root = findWindowRootForPackage(pkg)
            val winTxt = collectWindowTextAndIds(root, maxNodes = 80).lowercase(Locale.ROOT)
            if (winTxt.contains("install unknown") || winTxt.contains("allow from this source")) {
                return false
            }
        }

        // Allow granting Notification Access while locked ONLY when FocusBloom is not yet enabled
        if (pkg == "com.android.settings" && !isNotificationListenerEnabled()) {
            val root = findWindowRootForPackage(pkg)
            val winTxt = collectWindowTextAndIds(root, maxNodes = 80).lowercase(Locale.ROOT)
            if (isSafeNotificationAccessGrantScreen(className.lowercase(Locale.ROOT), winTxt)) {
                return false
            }
        }

        lastSettingsFocusAppElapsedMs = 0L
        BlockerEngine.recordTamperEvent(this, "settings_click_tamper", "$pkg/$className")
        performGlobalAction(GLOBAL_ACTION_BACK)
        ejectAndShowOverlay(
            title = "FocusBloom permissions locked",
            message = "FocusBloom permissions and Accessibility cannot be changed until your locked plan finishes.",
            badge = "Tamper Guard",
            isTamper = true
        )
        return true
    }

    private fun isNotificationListenerEnabled(): Boolean {
        return try {
            val enabledListeners = android.provider.Settings.Secure.getString(
                contentResolver,
                "enabled_notification_listeners"
            ) ?: ""
            enabledListeners.contains(packageName)
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Narrowly matches Android's Notification Access list, detail, or confirmation dialog
     * while explicitly excluding uninstall, Accessibility, Device Admin, Usage Access, Overlay,
     * Developer Options, and Date & Time screens.
     */
    private fun isSafeNotificationAccessGrantScreen(lowerClass: String, lowerText: String): Boolean {
        val matchesNotifAccess = lowerClass.contains("notificationaccess") ||
            lowerClass.contains("notificationlistener") ||
            lowerText.contains("allow notification access") ||
            lowerText.contains("notification access") ||
            lowerText.contains("device & app notifications") ||
            lowerText.contains("device and app notifications") ||
            lowerText.contains("access notifications") ||
            lowerText.contains("read all notifications")
        if (!matchesNotifAccess) return false
        val hasDangerousContext = DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) } ||
            lowerClass.contains("accessibility") ||
            lowerClass.contains("deviceadmin") ||
            lowerClass.contains("installedappdetails") ||
            lowerClass.contains("usagestats") ||
            lowerClass.contains("appdrawoverlay") ||
            lowerClass.contains("datetimesettings") ||
            lowerClass.contains("developmentsettings") ||
            lowerText.contains("accessibility") ||
            lowerText.contains("use service") ||
            lowerText.contains("use focusbloom") ||
            lowerText.contains("use focus blossom") ||
            lowerText.contains("use focus bloom") ||
            lowerText.contains("device admin") ||
            lowerText.contains("usage access") ||
            lowerText.contains("display over other apps") ||
            lowerText.contains("appear on top") ||
            lowerText.contains("background restriction") ||
            lowerText.contains("pause app activity") ||
            lowerText.contains("usb debugging") ||
            lowerText.contains("wireless debugging") ||
            lowerText.contains("private dns") ||
            lowerText.contains("set time automatically")
        return !hasDangerousContext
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
        if (!BlockerEngine.isStrictProtectionActive(this)) return false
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
        val strictProtected = BlockerEngine.isStrictProtectionActive(this)
        if (!strictProtected) {
            lastSettingsFocusAppElapsedMs = 0L
            return false
        }
        val plan = BlockerEngine.getPlan(this)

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

        // 1a. Android framework dialogs (e.g. "Stop FocusBloom Shield?" confirmation dialogs under pkg == "android")
        if (pkg == "android") {
            if (mentionsFocusApp && (lowerText.contains("stop") ||
                    lowerText.contains("turn off") ||
                    lowerText.contains("disable") ||
                    lowerText.contains("deactivate") ||
                    lowerText.contains("uninstall") ||
                    lowerText.contains("accessibility"))
            ) {
                lastSettingsFocusAppElapsedMs = 0L
                BlockerEngine.recordTamperEvent(this, "system_dialog_tamper", "$pkg/$className")
                performGlobalAction(GLOBAL_ACTION_BACK)
                ejectAndShowOverlay(
                    title = "Protection is locked",
                    message = "FocusBloom Accessibility and permissions cannot be turned off until your locked plan finishes.",
                    badge = "Tamper Guard",
                    isTamper = true
                )
                return true
            }
            return false
        }

        val isFocusHeader = isFocusBloomDetailHeader(root)
        val isOtherHeader = !isFocusHeader && hasOtherAppDetailHeader(root)
        val isExplicitDeviceAdminDeactivate = mentionsFocusApp && (
            lowerClass.contains("deviceadminadd") ||
                lowerText.contains("deactivate this device admin") ||
                lowerText.contains("remove active admin")
            )
        val isGeneralAccList = isSettingsApp && !isFocusHeader && !isExplicitDeviceAdminDeactivate &&
            isMultiAppListHeader(root, lowerText, lowerClass)

        // Allow granting Notification Access while locked ONLY while FocusBloom is NOT yet enabled
        // as a notification listener. Once turned ON, isNotificationListenerEnabled() immediately
        // flips to true and revocation is strictly blocked across all tamper branches.
        val notifListenerAlreadyEnabled = isNotificationListenerEnabled()
        if (isSettingsApp && !notifListenerAlreadyEnabled &&
            isSafeNotificationAccessGrantScreen(lowerClass, lowerText)
        ) {
            lastSettingsFocusAppElapsedMs = 0L
            return false
        }

        // Clear scrolled FocusBloom App Info context immediately when leaving Settings,
        // opening ANY other app's App Info, or returning to a multi-app list!
        if (!isSettingsApp || isOtherHeader || isGeneralAccList) {
            lastSettingsFocusAppElapsedMs = 0L
        } else if (isFocusHeader ||
            isExplicitDeviceAdminDeactivate ||
            (mentionsFocusApp && (lowerText.contains("force stop") ||
                lowerText.contains("uninstall") ||
                lowerText.contains("use focusbloom shield") ||
                lowerText.contains("use focus blossom shield") ||
                lowerText.contains("use focus bloom") ||
                lowerText.contains("use service") ||
                lowerText.contains("allow display over other apps") ||
                lowerText.contains("permit usage access") ||
                lowerText.contains("allow usage tracking") ||
                (notifListenerAlreadyEnabled && lowerText.contains("allow notification access"))))
        ) {
            lastSettingsFocusAppElapsedMs = nowElapsed
        }
        // Only valid inside com.android.settings while scrolling FocusBloom's own detail screen
        val stickyOwnSettingsPage = isSettingsApp &&
            !isOtherHeader &&
            !isGeneralAccList &&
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
            if (plan != null && plan.networkDnsShieldEnabled &&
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
                    lowerText.contains("device admin") ||
                    lowerText.contains("permission") ||
                    lowerText.contains("revoke") ||
                    lowerText.contains("deny") ||
                    lowerText.contains("don't allow")))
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
        //    (c) FocusBloom's own App Info / Accessibility / Device Admin / Special App Access / Battery / VPN pages
        //    General Accessibility settings & ALL multi-app lists for other apps remain 100% accessible!
        var tamperReason: String? = null
        if (isSettingsApp) {
            val isAllAppsList = lowerText.contains("search apps") ||
                lowerText.contains("recently opened apps") ||
                (lowerText.contains("see all") && lowerText.contains("apps"))

            val isAccessibilityStopDialog = (lowerText.contains("stop focusbloom") ||
                lowerText.contains("stop focus blossom") ||
                lowerText.contains("stop focus bloom") ||
                (mentionsFocusApp && !isGeneralAccList && !isOtherHeader && ((lowerText.contains("stop") && (lowerText.contains("service") || lowerText.contains("shield") || lowerText.contains("accessibility"))) ||
                    lowerText.contains("turn off") ||
                    lowerText.contains("use focusbloom shield") ||
                    lowerText.contains("use focus blossom shield") ||
                    lowerText.contains("use focus bloom"))))

            // FocusBloom's OWN Accessibility detail screen (requires FocusBloom header OR service-specific detail copy,
            // NEVER triggering on unrelated toggles in the scrolled general Accessibility list!)
            val isFocusAccessibilityDetail = !isAllAppsList && !isGeneralAccList && !isOtherHeader && (
                (isFocusHeader && (containsToggleWidget(root) ||
                    lowerClass.contains("accessibility") ||
                    lowerText.contains("accessibility") ||
                    lowerText.contains("shortcut") ||
                    lowerText.contains("use service"))) ||
                    (mentionsFocusApp && (lowerText.contains("use service") ||
                        lowerText.contains("use focusbloom") ||
                        lowerText.contains("use focus blossom") ||
                        lowerText.contains("use focus bloom") ||
                        lowerText.contains("accessibility shortcut") ||
                        lowerText.contains("full control") ||
                        lowerText.contains("observe your actions") ||
                        lowerText.contains("retrieve window")))
                )

            // FocusBloom's OWN Special Access / Battery detail page (NEVER multi-app lists!)
            // Allow turning Notification Access ON while locked if it is currently disabled; block turning it OFF once enabled.
            val isSpecialAccessRevoke = !isAllAppsList && !isGeneralAccList && !isOtherHeader && (
                ((isFocusHeader || stickyOwnSettingsPage) && (lowerClass.contains("appdrawoverlay") ||
                    lowerClass.contains("usagestats") ||
                    (notifListenerAlreadyEnabled && lowerClass.contains("notificationaccess")) ||
                    lowerClass.contains("battery") ||
                    lowerText.contains("display over other apps") ||
                    lowerText.contains("appear on top") ||
                    lowerText.contains("usage access") ||
                    (notifListenerAlreadyEnabled && lowerText.contains("notification access")) ||
                    lowerText.contains("background restriction") ||
                    lowerText.contains("pause app activity"))) ||
                    (mentionsFocusApp && (lowerText.contains("allow display over other apps") ||
                        lowerText.contains("permit usage access") ||
                        lowerText.contains("allow usage tracking") ||
                        (notifListenerAlreadyEnabled && lowerText.contains("allow notification access")) ||
                        lowerText.contains("background restriction") ||
                        lowerText.contains("pause app activity")))
                )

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

                plan != null && plan.networkDnsShieldEnabled && (lowerClass.contains("vpnsettings") ||
                    (lowerText.contains("vpn") && mentionsFocusApp) ||
                    lowerText.contains("private dns provider hostname")) ->
                    tamperReason = "VPN & Private DNS toggles are locked while Domain Shield is active."

                isExplicitDeviceAdminDeactivate ->
                    tamperReason = "Uninstall Guard (Device Admin) cannot be deactivated until your locked plan finishes."

                isAccessibilityStopDialog || isFocusAccessibilityDetail ->
                    tamperReason = "FocusBloom Shield cannot be turned off until your locked plan finishes."

                isSpecialAccessRevoke ->
                    tamperReason = "FocusBloom permissions cannot be changed while your plan is locked."

                // FocusBloom's own App Info / Device Admin detail page (NEVER the All Apps list or other apps!)
                !isAllAppsList && !isGeneralAccList && !isOtherHeader && (isFocusHeader || stickyOwnSettingsPage ||
                    (mentionsFocusApp && (lowerClass.contains("deviceadmin") ||
                        lowerClass.contains("installedappdetails")))) &&
                    (DANGEROUS_UNINSTALL_KEYWORDS.any { lowerText.contains(it) } ||
                        lowerText.contains("device admin") ||
                        lowerClass.contains("deviceadmin") ||
                        isFocusHeader) ->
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
        while (queue.isNotEmpty() && visited < 100) {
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
     * Inspects browser URL bars (Chrome, Brave, Edge, Firefox, Firefox Focus, DuckDuckGo, Samsung,
     * Opera, Vivaldi, Via, Yandex, Phoenix, UC, etc.) and in-app WebView / Custom Tab URL headers.
     *
     * UX + Zero-Loophole Balance:
     * 1. Typing "y" -> "youtube.com" inline autocomplete in a focused bare address bar is given a
     *    bounded 3s active-typing grace (reset as the user types) so suggestions NEVER false-trigger.
     * 2. Loaded URLs with scheme (`http://`/`https://`) or path/query (`/watch?...`), stale focused
     *    bars unchanged >3s, or post-redirect verification checks NEVER get typing grace — closing
     *    the focused-omnibox bypass completely.
     * 3. Suggestion/dropdown/autocomplete/RecyclerView/ListView subtrees are skipped so autocomplete
     *    suggestions, chat messages, bookmarks, and search results NEVER false-trigger.
     * 4. For unlisted/obfuscated browsers (Via, Phoenix, UC) and in-app WebView hosts (Telegram,
     *    Google App, Discord), falls back to inspecting unfocused EditText / header TextView nodes
     *    outside list/WebView subtrees via strict `SocialCatalog.extractHostFromUrlBarText`.
     */
    private fun inspectNodeForBlockedDomain(
        root: AccessibilityNodeInfo?,
        blockedDomains: Set<String>,
        isRealBrowser: Boolean,
        pkg: String,
        allowFocusedBareDomainGrace: Boolean = true
    ): String? {
        root ?: return null
        val now = SystemClock.elapsedRealtime()
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        val maxNodes = 160
        var strictUrlBarFound = false
        var strictMatchedDomain: String? = null
        var fallbackHeaderMatchedDomain: String? = null

        while (queue.isNotEmpty() && visited < maxNodes) {
            val node = queue.removeFirst()
            visited++

            val viewId = node.viewIdResourceName?.substringAfterLast('/') ?: ""
            val lowerId = viewId.lowercase(Locale.ROOT)
            val cls = node.className?.toString() ?: ""
            val text = node.text?.toString()?.trim()

            // Skip entire subtrees of autocomplete dropdowns, suggestions, history lists, and chat/feed lists
            val isSuggestionOrListContainer = lowerId.contains("suggest") ||
                lowerId.contains("dropdown") ||
                lowerId.contains("result") ||
                lowerId.contains("popup") ||
                lowerId.contains("history") ||
                lowerId.contains("autocomplete") ||
                lowerId.contains("search_box") ||
                lowerId.contains("tile") ||
                cls.contains("RecyclerView") ||
                cls.contains("ListView")
            if (isSuggestionOrListContainer) {
                continue
            }

            val isStrictUrlBar = KNOWN_URL_BAR_IDS.contains(viewId) ||
                lowerId == "url" ||
                lowerId.contains("url_bar") ||
                lowerId.contains("location_bar") ||
                lowerId.contains("addressbar") ||
                lowerId.contains("address_bar") ||
                lowerId.contains("omnibox") ||
                lowerId.contains("bro_omnibar") ||
                lowerId.contains("display_url") ||
                lowerId.contains("url_field") ||
                lowerId.contains("url_input") ||
                lowerId.contains("url_text") ||
                lowerId == "et_url" ||
                lowerId == "tv_url" ||
                lowerId.contains("custom_tab_url") ||
                lowerId == "toolbar_subtitle"

            if (isStrictUrlBar) {
                strictUrlBarFound = true
            }

            val isCandidateText = !text.isNullOrBlank() &&
                !text.startsWith("Search", ignoreCase = true) &&
                !text.startsWith("chrome://", ignoreCase = true) &&
                !text.startsWith("about:", ignoreCase = true)

            if (isStrictUrlBar && node.isFocused) {
                if (isCandidateText) {
                    val lowerVal = text!!.lowercase(Locale.ROOT)
                    val hasSchemeOrPath = lowerVal.startsWith("http://") ||
                        lowerVal.startsWith("https://") ||
                        lowerVal.contains("?") ||
                        lowerVal.contains("#") ||
                        (lowerVal.contains("/") && lowerVal.substringAfter("/").trim('/').isNotEmpty())
                    val host = SocialCatalog.extractHostFromUrlBarText(text)
                    val matched = if (host != null && !SocialCatalog.isEducationalAllowedHost(host)) {
                        SocialCatalog.matchesBlockedDomain(host, blockedDomains)
                    } else {
                        null
                    }
                    val recentlyRedirectedSame = pkg == lastWebRedirectPkg &&
                        matched != null &&
                        matched == lastWebRedirectDomain &&
                        (now - lastWebRedirectElapsedMs < RECENT_REDIRECT_NO_GRACE_MS)

                    if (matched != null && (!allowFocusedBareDomainGrace || hasSchemeOrPath || recentlyRedirectedSame)) {
                        // Already-loaded URL tapped into focus, or post-redirect focus attempt: block immediately!
                        strictMatchedDomain = matched
                    } else {
                        // Bare focused typing (e.g. typing "y" -> "youtube.com" inline autocomplete):
                        // allow bounded 3s grace while text is actively changing so typing never false-triggers.
                        if (text != lastFocusedUrlText) {
                            lastFocusedUrlText = text
                            lastFocusedUrlChangedElapsedMs = now
                        }
                        if (matched == null || (allowFocusedBareDomainGrace && now - lastFocusedUrlChangedElapsedMs <= FOCUSED_TYPING_GRACE_MS)) {
                            return null
                        }
                        strictMatchedDomain = matched
                    }
                } else {
                    // Empty focused address bar (user just tapped to type): never block
                    return null
                }
            } else if (isStrictUrlBar && strictMatchedDomain == null && isCandidateText) {
                val extractedHost = SocialCatalog.extractHostFromUrlBarText(text!!)
                if (extractedHost != null && !SocialCatalog.isEducationalAllowedHost(extractedHost)) {
                    val matched = SocialCatalog.matchesBlockedDomain(extractedHost, blockedDomains)
                    if (matched != null) strictMatchedDomain = matched
                }
            } else if (!isStrictUrlBar &&
                fallbackHeaderMatchedDomain == null &&
                isCandidateText &&
                !node.isFocused &&
                (cls.contains("EditText") || cls.contains("TextView"))
            ) {
                // Fallback for unlisted/obfuscated browsers (Via, Phoenix, UC) and in-app WebView headers
                // (Telegram, Google App, Discord) whose URL header uses custom or null viewId.
                // `extractHostFromUrlBarText` rejects spaces/sentences and educational sites, so only
                // genuine domain/URL header text matches.
                val extractedHost = SocialCatalog.extractHostFromUrlBarText(text!!)
                if (extractedHost != null && !SocialCatalog.isEducationalAllowedHost(extractedHost)) {
                    val matched = SocialCatalog.matchesBlockedDomain(extractedHost, blockedDomains)
                    if (matched != null) fallbackHeaderMatchedDomain = matched
                }
            }

            // Do not descend into webpage DOM children (prevents false-triggers on links/search results & saves BFS budget)
            if (cls.contains("WebView")) {
                if (strictMatchedDomain == null && fallbackHeaderMatchedDomain == null) {
                    val desc = node.contentDescription?.toString()?.trim()
                    if (!desc.isNullOrBlank() && (desc.startsWith("http://") || desc.startsWith("https://"))) {
                        val host = SocialCatalog.extractHostFromUrlBarText(desc)
                        if (host != null && !SocialCatalog.isEducationalAllowedHost(host)) {
                            val matched = SocialCatalog.matchesBlockedDomain(host, blockedDomains)
                            if (matched != null) fallbackHeaderMatchedDomain = matched
                        }
                    }
                }
                continue
            }

            val count = node.childCount
            for (i in 0 until count) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }

        if (strictMatchedDomain != null) return strictMatchedDomain
        // Only use fallback header match when no known browser URL bar was present (unlisted browsers / in-app WebViews)
        if (!strictUrlBarFound || !isRealBrowser) {
            return fallbackHeaderMatchedDomain
        }
        return null
    }
}
