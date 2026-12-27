# Focus Blossom V2 — Architecture, Zero-Loophole Security, UX, XP & In-App Updater Specification

> **Canonical Android Application ID:** `com.focusbloom.app`
> **Canonical Native Kotlin Package:** `com.focusbloom.app.nativeblocker`
> **App Display Name:** `Focus Blossom` (tamper matching recognizes `com.focusbloom.app`, `"focus blossom"`, and `"focusbloom"`)
> **Android Target Matrix:** `minSdkVersion = 26` (Android 8.0), `compileSdkVersion = 35`, `targetSdkVersion = 35` (Android 15)

---

## 1. Product Goal
Focus Blossom is a strict, loophole-resistant Android focus and social media limiter built for both:
- **Highly technical users** who know how to defeat ordinary blockers (via Settings tampering, language changes, timezone/clock manipulation, repeated reboot jumps, browser web versions, PWAs/WebAPKs, Custom Tabs/WebViews, split-screen/PiP, cloned/third-party apps, `SystemUI` Active Apps Stop, force-stopping, or a computer with ADB).
- **Non-technical users** who need a calm, plain-English, staged setup and effortless daily/monthly planning with zero scary jargon and zero AI slop.

---

## 2. Core User Flows & Non-Technical UX

### 2.1 Staged Guided Shield Setup (First Launch & Shield Screen)
To avoid an overwhelming 7-screen permission wall, setup is clearly split into **two stages** with live Shield Strength (`Incomplete` → `Basic` → `Full` → `Computer-Proof`):

- **Stage 1 — Essential Shield (3 steps to start blocking):**
  1. **App Time Tracking** (*Usage Access* — "See how many minutes you spend in each app today")
     - 1-line next-screen hint: *"Find Focus Blossom in the list and turn Allow on."*
  2. **Focus Shield** (*Accessibility Service* — "Step in the second a blocked app or website opens")
     - 1-line next-screen hint: *"Tap Installed apps → Focus Blossom → Turn on."*
     - **Android 13–15 Sideloaded "Restricted Settings" Helper (inline callout + 1-tap `Open App Info` button):**
       *"If Android says 'Restricted setting': tap Open App Info below → tap the ⋮ menu at top right (or scroll down on Android 15) → Allow restricted settings, then come back and turn Focus Shield on."*
  3. **Lock Screen Overlay** (*Display over other apps* — "Show the calm Focus Blossom lock screen over blocked apps")
     - 1-line next-screen hint: *"Find Focus Blossom and turn Allow display over other apps on."*

- **Stage 2 — Extra Protection (Recommended, 3 optional hardening steps):**
  4. **Uninstall Guard** (*Device Admin* — "Stop impulsive uninstalls while a plan is locked")
     - Uses minimal empty `<uses-policies />` in `device_admin.xml` so Android never scares the user with wipe-data warnings.
  5. **Notification Silence** (*Notification Access* — "Hide tempting notifications from blocked social apps")
     - Includes the same inline **Android 13–15 Restricted Settings** helper + `Open App Info` button if blocked by Android.
  6. **Stay Active in Background** (*Battery Optimization Exemption* + Android 13+ *Notifications Permission* — "Keep your daily timers accurate and show your live shield status")

- **Transparent Non-Device-Owner Disclosure:** A calm note in Shield Setup explains that standard permissions protect against in-phone bypasses, while ADB/computer removal, Safe Mode, and Work Profiles / Private Space require **Computer-Proof Mode** below.

### 2.2 Optional Advanced Shield — Computer-Proof Mode (Device Owner)
- Collapsed by default under an expandable **"Computer-Proof Mode (Advanced)"** section so non-technical users are never intimidated.
- Live status detected via `DevicePolicyManager.isDeviceOwnerApp("com.focusbloom.app")`.
- **Upfront Plain-English Warning before setup:** Explains that setting Device Owner via USB computer requires temporarily removing Google/work accounts during the one-time setup command, and Android will display a small *"This device is managed by Focus Blossom"* notice.
- **Exact Copyable One-Time Command:**
  ```bash
  adb shell dpm set-device-owner com.focusbloom.app/com.focusbloom.app.nativeblocker.FocusBloomDeviceAdmin
  ```
- **OS-Level Restrictions Enforced Automatically While a Strict Plan Is Locked:**
  - `dpm.setUninstallBlocked(admin, "com.focusbloom.app", true)` (scoped strictly to Focus Blossom — NOT `DISALLOW_UNINSTALL_APPS`, so other apps stay manageable).
  - `dpm.setUserControlDisabledPackages(admin, listOf("com.focusbloom.app"))` on API 30+ (blocks Force Stop & Clear Data strictly on Focus Blossom; falls back to `DISALLOW_APPS_CONTROL` on API 26–29 with explicit disclosure).
  - `dpm.setPackagesSuspended(admin, zeroMinuteBlockedPackages, true)` — OS-level suspension of 0-minute blocked social apps so they cannot even launch in background/PiP!
  - `dpm.setAutoTimeEnabled(admin, true)` and `dpm.setAutoTimeZoneEnabled(admin, true)` (API 30+).
  - `DISALLOW_DEBUGGING_FEATURES` (blocks ADB / computer tampering while locked).
  - `DISALLOW_CONFIG_DATE_TIME` (blocks clock/timezone changes).
  - `DISALLOW_SAFE_BOOT` (blocks Safe Mode bypass).
  - `DISALLOW_ADD_USER`, `DISALLOW_ADD_MANAGED_PROFILE`, `DISALLOW_ADD_CLONE_PROFILE` (API 34+), `DISALLOW_ADD_PRIVATE_PROFILE` (API 35+) (blocks secondary user / Work Profile / Clone / Private Space bypasses).
- **Deterministic Release & Exit Path:**
  - Restrictions and suspended packages are automatically released the moment the locked commitment naturally expires via `ProtectionWatchdogService` + `FocusBloomBootReceiver` + an exact `AlarmManager` expiry fallback (plus on app open).
  - An in-app **"Remove Computer-Proof Mode"** button (`dpm.clearDeviceOwnerApp("com.focusbloom.app")`) is enabled **only when no strict plan is currently locked**, giving users a clean exit path to uninstall normally once their commitment finishes.

### 2.3 Strict Daily / Monthly Commitment Planner (`Plan` Tab)
- Designed so planning *"Instagram 30 min/day for 30 days, block all other social media"* takes **< 30 seconds**:
  1. **One-Tap "Block All Social Media" Toggle:** Sets the entire built-in social catalog (Instagram, TikTok, Facebook, X/Twitter, Snapchat, Reddit, YouTube, Threads, Pinterest, Twitch, Tumblr, Bluesky, plus Lite, third-party clients like Instander/AeroInsta/NewPipe/LibreTube/Infinity/RedReader, WebAPKs, and app cloners like Parallel Space/Dual Space/Hermit) to **`0m (Blocked)`** by default — AND automatically blocks newly installed social apps matching the catalog/heuristics.
  2. **Per-App Allowance Pills (Exceptions):** Every social row (and any added app) shows clean horizontal quick-select pills: `Blocked` | `15m` | `30m` | `45m` | `60m` (plus custom minute stepper). Tapping `30m` on Instagram sets an explicit `30 min/day` exception **without disabling** the blanket "Block All Social Media" shield for everything else!
  3. **Add Any Installed App (with Essential App Safeguard):** Lists user-installed apps with real Android app icons (neutral letter-monogram fallback). Explicitly excludes critical system packages (Phone/Dialer, Emergency, SystemUI, Default Launcher, Clock, Settings, Focus Blossom itself) so users can never accidentally brick calling or core phone operation.
  4. **Commitment Duration & Schedule:** Quick presets (`Today`, `7 Days`, `14 Days`, `30 Days · Full Month`, or Custom `1–90 days`) + schedule days (`Every day` default, or specific weekdays).
  5. **Automatic Web Domain Shield:** Web domains (`instagram.com`, `instagr.am`, `tiktok.com`, `vm.tiktok.com`, `facebook.com`, `fb.com`, `fb.watch`, `twitter.com`, `x.com`, `xcancel.com`, `reddit.com`, `redd.it`, `old.reddit.com`, `youtube.com`, `youtu.be`, `m.youtube.com`, `piped.video`, `yewtu.be`, `snapchat.com`, `threads.net`, `pinterest.com`, `twitch.tv`, `tumblr.com`, `bsky.app`, plus user custom domains) are **ALWAYS blocked for ANY app governed by an active plan rule (both `0m` blocked AND `>0m` quota-limited apps)** so daily minutes can ONLY be consumed inside the tracked native app!
  6. **Deliberate Confirmation Before Irreversible Lock:** Displays a clear plain-English summary card:
     *"For the next 30 days (until Jan 25), Instagram is limited to 30 min/day and all other social media apps and web versions are completely blocked. You can tighten rules anytime, but you cannot pause, loosen, or delete this plan until Jan 25."*
     Followed by a **press-and-hold (1.5s) "Hold to Lock for 30 Days"** confirmation control so an accidental tap never traps a user.
  7. **Locked-State Plan UI:** Shows a calm terracotta-accented locked banner with days/hours remaining; controls that would loosen rules show a crisp lock icon and inline helper (*"Locked until Jan 25 — you can still reduce limits, add apps, or extend your plan"*), while tightening actions remain smoothly interactive.

### 2.4 Focus Sessions & Daily Habits (`Focus` Tab)
- **Deep Focus Session:** Clean Pomodoro / custom timer (15m, 25m, 45m, 60m) tracked natively via `SystemClock.elapsedRealtime()` in `BlockerEngine.kt`.
  - Inline reassurance note: *"Your remaining daily app minutes (e.g., Instagram's 30m) are paused — not used — during a Focus Session."*
  - Optional **"Strict Focus Lock"** toggle (default ON): when ON, active Focus Sessions cannot be cancelled early in `BlockerEngine.kt`; when OFF, an *"End early (forfeits session XP)"* button is shown.
- **Daily Habits:** Simple, tactile off-screen habit list (with add/edit/delete). Completing habits earns daily XP (anti-cheat locked per `logicalDateKey:habitId`).

### 2.5 XP & Botanical Progression (`Progress` Tab + `Today` Card)
- Calm, human-crafted **10-Stage Botanical Progression** with custom minimal `react-native-svg` botanical illustrations (ZERO raw plant emojis):
  1. `Seed` (0 XP) · 2. `Sprout` (250 XP) · 3. `Sapling` (650 XP) · 4. `Budding` (1,200 XP) · 5. `Rooted` (2,000 XP) · 6. `Blooming` (3,200 XP) · 7. `Evergreen` (4,800 XP) · 8. `Canopy` (7,000 XP) · 9. `Ancient Oak` (10,000 XP) · 10. `Still Forest` (15,000 XP).
- **Native-Anchored Anti-Cheat XP Rules:**
  - All `logicalDateKey` values, Focus Session durations, and compliance flags come from `BlockerEngine.kt` (never JS `Date.now()`).
  - XP awarding freezes whenever `clockTampered == true`.
  - **Daily Commitment Kept (`+100 XP × multiplier`):** Awarded automatically on logical day rollover (or daily check-in verification) when an active plan with **at least 1 blocked/limited app (or `blockAllSocial == true`)** was kept with zero tamper events. Streak multiplier starts at `1.0x` on Day 1 and grows `+0.1x` per consecutive clean day up to `2.0x` on Day 11+.
  - **Focus Session Completed (`+25 XP + 1 XP/min`):** Requires `>= 10` real monotonic minutes verified by `BlockerEngine.kt`, daily cap `300 XP`.
  - **Daily Habit Completed (`+30 XP`):** Idempotent key `habit:<logicalDateKey>:<habitId>` so unchecking/rechecking NEVER awards XP twice; daily cap `150 XP`.
  - **Plan Milestones:** 7-Day Streak (`+300 XP`), 14-Day Streak (`+600 XP`), 30-Day Monthly Plan Completed (`+2,000 XP`) — each requires a real plan (`>= 1` app or `blockAllSocial`) and is awarded once per milestone/plan ID.
  - **Zero XP for spamming blocked app opens.**

### 2.6 Hardened In-App Self-Updater (`Settings` + Subtle `Today` Banner)
- **Non-Technical UX:** Shows friendly version number (`v2.1.0`), download size (`28.4 MB`), plain-English "What's new" notes, live download progress bar, a quiet green *"Verified update"* check (never exposing raw GitHub API URLs, SHA hex strings, or HTTP error codes to users), and graceful offline/retry copy.
- **Zero-Loophole Security (enforced natively in `AppUpdaterModule.kt`):**
  - Hardcoded trusted repo `CipherSatoru/focusbloom` natively in Kotlin — **download URLs are NEVER accepted from JS**.
  - Fetches `https://api.github.com/repos/CipherSatoru/focusbloom/releases/latest` natively, selects the `.apk` asset whose URL strictly begins with `https://github.com/CipherSatoru/focusbloom/releases/download/`, and permits HTTP redirects strictly to `github.com`, `objects.githubusercontent.com`, and `release-assets.githubusercontent.com` over HTTPS.
  - Parses expected `sha256` from a `manifest.json` release asset or release body (`sha256: <64-hex>`). During an active locked strict plan, **SHA-256 verification is mandatory (fail closed if missing or mismatched)**.
  - **Pre-Install Native APK Integrity Verification (`PackageManager.getPackageArchiveInfo`):** Before opening ANY installer UI or activating any tamper-guard window, natively verifies:
    1. `archiveInfo.packageName == context.packageName` (`com.focusbloom.app`)
    2. `archiveInfo.longVersionCode > currentLongVersionCode` (downgrades strictly blocked!)
    3. APK signing certificate SHA-256 matches the currently installed app's signing certificate!
    4. Downloaded file SHA-256 matches expected checksum (when provided / always when locked).
  - **Freeze Updates During Strict Lock Toggle:** Optional toggle (locks ON while a plan is active if enabled) for maximum-security users who want even repo-owner updates deferred until after their 30-day plan finishes.
  - **Narrow Tamper-Safe Self-Update Window:**
    - Only after ALL pre-install verifications pass, `BlockerEngine` sets a 90-second `selfUpdateAllowUntilElapsedMs` token strictly permitting:
      - `Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES` specifically for `com.focusbloom.app` (`RequestInstallPackages` screen), AND
      - `PackageInstaller` update/install confirmation dialogs explicitly referencing `"Focus Blossom"` with NO uninstall/delete/force-stop/clear-data actions.
    - Token is immediately revoked when Focus Blossom resumes or upon `MY_PACKAGE_REPLACED`.
  - **Install Invocation:**
    - Non-Device-Owner: `Intent(Intent.ACTION_VIEW)` with `FileProvider` content URI (`${applicationId}.fileprovider`), MIME `application/vnd.android.package-archive`, `FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK`.
    - Device Owner: silent/managed `PackageInstaller.Session.commit()` using an **explicit** `PendingIntent` targeting `UpdateInstallReceiver` (API 34+ compliant!).

---

## 3. Native Android Architecture & Manifest Contract (`plugins/focusbloom-native/`)

### 3.1 Expo Config Plugin Architecture (`plugins/focusbloom-native/index.js`)
Invoked via `app.json` `"plugins"` so `npx expo prebuild --platform android --clean` automatically produces a complete, compiling native Android project:
- `withDangerousMod` (`android`): Copies all Kotlin sources into `android/app/src/main/java/com/focusbloom/app/nativeblocker/` and XML/drawable/layout/string resources into `android/app/src/main/res/`.
- `withAndroidManifest`: Injects all required permissions, `<queries>`, `FileProvider`, `AppBlockerService`, `ProtectionWatchdogService` (with `foregroundServiceType="specialUse"` and `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" .../>`), `FocusBloomNotificationListener`, `FocusBloomDeviceAdmin`, `FocusBloomBootReceiver`, and `UpdateInstallReceiver` — all with explicit `android:exported` and `android:directBootAware="true"` where required.
- `withMainApplication`: Registers `add(FocusBloomPackage())` inside `MainApplication.kt`'s `getPackages()`.
- `withAppBuildGradle`: Wires clean release signing from environment / Gradle properties (`FOCUSBLOOM_KEYSTORE_PATH`, `FOCUSBLOOM_KEYSTORE_PASSWORD`, `FOCUSBLOOM_KEY_ALIAS`, `FOCUSBLOOM_KEY_PASSWORD`) without fragile `sed` injection, falling back cleanly to debug signing for local/PR builds.

### 3.2 Mandatory Manifest Permissions & Declarations
- `<uses-permission android:name="android.permission.PACKAGE_USAGE_STATS" tools:ignore="ProtectedPermissions" />`
- `<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />`
- `<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />`
- `<uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />`
- `<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />`
- `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />`
- `<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />`
- `<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />`
- `<uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" tools:ignore="QueryAllPackagesPermission" />`
- `<uses-permission android:name="android.permission.INTERNET" />`
- `<uses-permission android:name="android.permission.VIBRATE" />`
- `<queries>` matching `ACTION_MAIN`/`CATEGORY_LAUNCHER` AND `ACTION_VIEW` with `https` scheme (dynamic browser enumeration).
- Note: `BIND_ACCESSIBILITY_SERVICE`, `BIND_NOTIFICATION_LISTENER_SERVICE`, and `BIND_DEVICE_ADMIN` are declared strictly as `android:permission="..."` attributes on their respective `<service>`/`<receiver>` tags, NEVER as `<uses-permission>`.
- `FileProvider`: `androidx.core.content.FileProvider`, `android:authorities="${applicationId}.fileprovider"`, `android:exported="false"`, `android:grantUriPermissions="true"`, `res/xml/file_paths.xml` exposing `<cache-path name="updates" path="updates/" />`.
- `FocusBloomBootReceiver` (`android:directBootAware="true"`): handles `BOOT_COMPLETED`, `LOCKED_BOOT_COMPLETED`, `USER_UNLOCKED`, `MY_PACKAGE_REPLACED`, `android.intent.action.TIME_SET`, `android.intent.action.TIMEZONE_CHANGED`, `ACTION_PACKAGE_ADDED`, and OEM `QUICKBOOT_POWERON`.

### 3.3 Core Native Components (`com.focusbloom.app.nativeblocker`)
1. **`BlockerEngine.kt`** (Thread-safe synchronized singleton backed by **Device-Protected Storage** `context.createDeviceProtectedStorageContext().getSharedPreferences(...)` so Direct Boot never crashes):
   - **Authoritative State:** JS ALWAYS hydrates active commitment/usage/XP-ledger status FROM `BlockerEngine.kt` on startup — stale JS storage can never overwrite or weaken native locks.
   - **Full Monotonic Immutability While Locked:**
     - `strictMode`: `false -> true` only.
     - `blockAllSocial`: `false -> true` only.
     - `freezeUpdatesWhileLocked`: `false -> true` only.
     - `rules`: superset of locked packages, `newLimitSeconds <= oldLimitSeconds`.
     - `blockedDomains`: superset only.
     - `activeDaysOfWeek`: superset only.
     - `remainingCommitmentMs`: `newRemaining >= currentRemaining` (never shortened).
   - **Tamper-Proof Time, Timezone & Cross-Reboot Ledger:**
     - Anchors `anchoredTzOffsetMs` when the plan is locked: `logicalDayIndex = floor((trustedUtcMs + anchoredTzOffsetMs) / 86_400_000L)`.
     - Logical day index is strictly non-decreasing AND only advances after `>= 24h` of trusted time since previous logical day start.
     - Checks `Settings.Global.AUTO_TIME` and `Settings.Global.AUTO_TIME_ZONE`.
     - Same-boot elapsed time uses `SystemClock.elapsedRealtime() - anchorElapsedMs`. Any wall-clock deviation `> 3 minutes` flags `clockTampered = true`.
     - **Across reboots (`bootCount != anchorBootCount`):** NEVER trusts unverified wall-clock forward jumps! Queries `SystemClock.currentNetworkTimeClock()` (API 33+) or native lightweight HTTPS `HEAD` `Date` header check against `https://cloudflare.com` / `https://www.google.com` on background executor to verify network UTC time. While offline across a reboot without verified network time, `remainingCommitmentMs` decrements strictly by live `SystemClock.elapsedRealtime()` (fail closed!).
   - **Exact Daily Quota Accounting:**
     - Live 1-second foreground + multi-window (`PiP` / split-screen) ticker in `BlockerEngine` gated by `PowerManager.isInteractive && !keyguardManager.isKeyguardLocked` (reacting to `ACTION_SCREEN_OFF` / `ACTION_USER_PRESENT`).
     - Cross-checked with `UsageStatsManager.queryEvents(logicalDayStartUtcMs, nowUtcMs)` pairing `ACTIVITY_RESUMED` -> `ACTIVITY_PAUSED`/`ACTIVITY_STOPPED` (guarded by `UserManager.isUserUnlocked`), taking `max(liveTrackedSeconds, eventQuerySeconds)`.
   - **Social Catalog, Third-Party Clients, Cloners & Domain Matcher (`SocialCatalog.kt`):**
     - Comprehensive exact packages (Instagram/Lite/Threads/Instander/AeroInsta/Honista/MyInsta, TikTok/Trill/Lite, Facebook/Lite/Messenger, X/Twitter, Snapchat, Reddit/Infinity/Relay/RedReader/Sync, YouTube/ReVanced/NewPipe/LibreTube/Grayjay, Pinterest, Twitch, Tumblr, Bluesky, Hermit, Parallel Space, Dual Space, 2Accounts, App Cloner).
     - Strict hostname parser (strips scheme/path/query/fragment & `www.`/`m.`/`mobile.`, exact or `.subdomain` match only so Google searches like `"how to quit instagram"` NEVER false-trigger).
     - WebAPK (`org.chromium.webapk.*`) app-label & window-title social matching.
2. **`AppBlockerService.kt`** (`AccessibilityService`):
   - `accessibility_service_config.xml` includes `flagRetrieveInteractiveWindows|flagReportViewIds|flagIncludeNotImportantViews|flagDefault`.
   - Throttles `TYPE_WINDOW_CONTENT_CHANGED` (200ms) and fast-paths it strictly to dynamic browsers, Settings/SystemUI/PermissionController/PackageInstaller, and WebView hosts so battery stays minimal and scrolling stays smooth.
   - **Multi-window / Split-Screen / PiP Scanning:** Iterates ALL visible `AccessibilityWindowInfo` entries (`windows`) both for immediate ejection AND for ticking active daily quota on every visible limited app!
   - **Dynamic Browser, Custom Tab & WebView Guard:** Discovers all installed browsers dynamically via `PackageManager.queryIntentActivities(ACTION_VIEW, "https://example.com")` plus inspects Custom Tabs (`TextView` toolbar/URL nodes) and WebView containers inside search/messaging apps.
   - **Locale-Independent Settings & SystemUI Tamper Guard:** Monitors `com.android.settings`, `com.android.permissioncontroller`, `com.google.android.permissioncontroller`, `com.android.packageinstaller`, `com.google.android.packageinstaller`, `com.android.vending`, `com.android.systemui`, and OEM security centers (`miui`, `samsung`, `coloros`, `oplus`, `huawei`, `oneplus`, `iqoo`). Matches **locale-independent Activity class names** (`InstalledAppDetails`, `DeviceAdminAdd`, `AccessibilitySettings`, `DateTimeSettings`, `DevelopmentSettings`, `ManageOverlayPermission`, `UsageAccessSettings`, `UninstallerActivity`, `FgsManager`, `LocaleListEditor`) and view resource IDs alongside `"focus blossom"` / `"focusbloom"` / `"com.focusbloom.app"`.
3. **`BlockOverlayManager.kt`**:
   - Renders full-screen `TYPE_APPLICATION_OVERLAY` programmatically/via XML matching Focus Blossom's exact warm paper (`#F8F4E9`) or dark charcoal (`#181917`) theme (respecting user theme preference), serif heading, custom Android `VectorDrawable` botanical shield icon (zero emojis), clear reason + remaining time, and a single forest-green **"Return to Focus"** button (`GLOBAL_ACTION_HOME`). Zero Ignore buttons.
4. **`ProtectionWatchdogService.kt`** (`ForegroundService`, `directBootAware="true"`, `foregroundServiceType="specialUse"`):
   - `START_STICKY` + periodic `AlarmManager` resurrection heartbeat.
   - Runs 1-second quota ticker, polls `UsageStatsManager.queryEvents` (when `isUserUnlocked`), checks Accessibility health, enforces/releases Device Owner restrictions on expiry, and listens for screen on/off/unlock broadcasts.
5. **`FocusBloomNotificationListener.kt`** (`NotificationListenerService`):
   - Cancels incoming notifications (`onNotificationPosted`) AND sweeps existing `activeNotifications` on connect and whenever a app hits its limit or a Focus Session starts.
6. **`FocusDnsVpnService.kt`** (`VpnService`, optional lockable **Network Domain Shield**):
   - Local, zero-cloud DNS-only VPN (`10.111.222.1/32`, DNS route `10.111.222.2/32`) that inspects only UDP port 53 DNS queries, returns `NXDOMAIN` for blocked social domains (closing scroll-hidden URL bars, PWAs/WebAPKs, Custom Tabs, and obscure WebViews), and forwards all other DNS queries over `protect(DatagramSocket)` to upstream resolver (`1.1.1.1` / `8.8.8.8`).
   - When Device Owner is active and Network Domain Shield is enabled, `dpm.setAlwaysOnVpnPackage(admin, packageName, true)` locks it against VPN deletion while a strict commitment is active!
   - Settings Tamper Guard also blocks `VpnSettings` while a strict plan with Network Domain Shield is locked.
7. **`FocusBloomDeviceAdmin.kt`**, **`FocusBloomBootReceiver.kt`**, **`UpdateInstallReceiver.kt`**, **`AppBlockerModule.kt`**, **`UsageTrackerModule.kt`**, **`AppUpdaterModule.kt`**, **`FocusBloomPackage.kt`**.

---

## 4. Visual & Design System (Zero AI Slop, WCAG AA Verified)

### 4.1 Accessible Light & Dark Token Parity (`theme/index.ts`)
| Token | Light Mode | Dark Mode | Purpose & Contrast |
|---|---|---|---|
| `background` | `#F8F4E9` | `#181917` | Warm linen paper / deep forest slate |
| `surface` | `#FFFFFF` | `#222420` | Primary cards |
| `surfaceAlt` | `#EFE9DA` | `#2B2E29` | Recessed wells, segmented pills |
| `border` | `#DCD2BF` | `#373B34` | Hairline card borders |
| `borderStrong` | `#A99E8A` | `#555B51` | Active borders, outline buttons |
| `textPrimary` | `#1E211E` | `#EDEAE2` | Main readable ink (>13:1) |
| `textSecondary` | `#555952` | `#B5B3AA` | Supporting descriptions (>6.5:1) |
| `textMuted` | `#74776E` | `#8F8E86` | Captions, metadata (>=4.5:1) |
| `primary` | `#244B36` | `#2E6346` | Filled primary button bg (with `#F8F4E9` text: >6.0:1 in dark, >9.5:1 in light) |
| `primaryText` | `#244B36` | `#74BA91` | Primary accent text/icons on surface (>6.8:1 in dark) |
| `primarySoft` | `#E6EFE9` | `#1F3327` | Soft primary badges/banners |
| `ochre` | `#B8844E` | `#D19F66` | Borders, chart bars, botanical artwork |
| `ochreText` | `#845828` | `#E0B47E` | Accessible ochre text (>5.6:1 both modes) |
| `ochreSoft` | `#F4EBD9` | `#332A1E` | Soft ochre badges |
| `danger` | `#A64234` | `#B84B3C` | Destructive/strict-lock button bg (with `#FFF` text) |
| `dangerText` | `#A64234` | `#E58879` | Accessible strict-lock / alert text (>5.2:1) |
| `dangerSoft` | `#F8E8E5` | `#38211E` | Soft alert/lock callout bg |
| `success` | `#2D6A45` | `#6EB88D` | Active shield / completion check |
| `successSoft` | `#E6F2EA` | `#1F3327` | Active shield pill bg |

- User-selectable **Theme: System / Light / Dark** persisted in settings AND synced to `BlockerEngine` so the native Android block overlay matches! `app.json` uses `"userInterfaceStyle": "automatic"`.

### 4.2 Typography, Iconography & Layout Craft
- **Display/Headings:** `Platform.select({ android: 'serif', ios: 'Georgia', default: 'Georgia' })`, using only `400`/`700` weights for crisp Android `NotoSerif` rendering.
- **Body:** Platform sans-serif.
- **Timers/Quotas/XP:** `Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' })` with `fontVariant: ['tabular-nums']` to eliminate digit jitter.
- **Icons:** 100% custom minimal stroke SVGs via `react-native-svg` (`ShieldIcon`, `LockIcon`, `CalendarIcon`, `ClockIcon`, `SproutStageSvg` [10 botanical stages], `CheckIcon`, `SettingsIcon`, `DownloadIcon`, `AlertIcon`, `FlameIcon`, `HomeIcon`). Zero raw emojis as UI chrome!
- **Navigation:** 4 bottom tabs (`Today`, `Plan`, `Focus`, `Progress`) + unmistakably clear header `Shield` pill AND `SettingsIcon` button leading to Shield, Theme, and App Updates.

---

## 5. Build, Test & CI Contract
- **Pinned Expo SDK 53** (`expo@~53.0.0`, `react@19.0.0`, `react-native@0.79.x`, `expo-router@~5.0.x`, `expo-build-properties`, `react-native-svg`, `zustand`, `@react-native-async-storage/async-storage`, `expo-haptics`, `expo-clipboard`, `react-native-safe-area-context`, `react-native-screens`), removing unused heavy packages (`expo-sqlite`, `expo-background-fetch`, `expo-task-manager`, `react-native-reanimated`, `react-native-worklets`).
- `package.json`: `"main": "expo-router/entry"`, `"typecheck": "tsc --noEmit"`, `"test": "node --test tests/*.test.mjs"` (or Jest/Vitest pure TS unit tests).
- `app.json`: `"name": "Focus Blossom"`, `"scheme": "focusbloom"`, `"userInterfaceStyle": "automatic"`, `"android": { "package": "com.focusbloom.app", "versionCode": 2 }`, `"plugins": ["expo-router", ["expo-build-properties", ...], "./plugins/focusbloom-native"]`.
- `.github/workflows/build-apk.yml`: Runs `npm run typecheck`, `npm test`, `set -o pipefail` on `npx expo prebuild --platform android --clean`, post-prebuild integrity assertions (verifying all Kotlin files, XMLs, `FileProvider`, `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`, `FocusBloomPackage()` in `MainApplication.kt`), persistent release signing from secrets (`KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`) with debug fallback, `./gradlew assembleRelease`, SHA-256 checksum generation (`focusbloom-release.apk.sha256` + `manifest.json`), and artifact upload!
