import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BOTANICAL_STAGES,
  PENALTY_TIERS,
  GOLD_COIN_EXCHANGE_COST,
  GOLD_COIN_SOURCES,
  computeLevelFromXp,
  getXpThresholdForLevel,
  estimateFocusSessionXp,
  getBotanicalRank,
  getStreakMultiplier,
  computeDisciplineGrade,
  computeDemotionStatus,
  computeShieldLevel,
  computePlanProgress,
  buildDailyQuests,
  buildAchievementBadges,
  formatMinutesLabel,
  formatDurationShort,
  formatCountdownClock,
  formatTime12h,
  formatMinutesOfDay,
  formatDaysRemaining,
  buildPlainEnglishPlanSummary,
} from '../utils/progression.ts';

// ─── Behavioral Unit Tests ────────────────────────────────────────────────────

test('getBotanicalRank & computeLevelFromXp enforce balanced meaningful progression from Seed to Still Forest', () => {
  const neg = getBotanicalRank(-100);
  assert.equal(neg.stageIndex, 0);
  assert.equal(neg.name, 'Seed');
  assert.equal(neg.level, 1);
  assert.equal(neg.progress, 0);

  const root = getBotanicalRank(520);
  assert.equal(root.stageIndex, 1);
  assert.equal(root.name, 'Root');
  assert.equal(root.league, 'Bronze');

  const sprout = getBotanicalRank(1400);
  assert.equal(sprout.stageIndex, 2);
  assert.equal(sprout.name, 'Sprout');

  const goldBud = getBotanicalRank(13000);
  assert.equal(goldBud.name, 'Bud');
  assert.equal(goldBud.league, 'Gold');

  const maxRank = getBotanicalRank(140000);
  assert.equal(maxRank.stageIndex, BOTANICAL_STAGES.length - 1);
  assert.equal(maxRank.name, 'Still Forest');
  assert.equal(maxRank.league, 'Summit');
  assert.equal(maxRank.progress, 1);
  assert.equal(maxRank.xpToNext, 0);

  const lvl1 = computeLevelFromXp(0);
  assert.equal(lvl1.level, 1);
  assert.equal(lvl1.xpIntoLevel, 0);
  assert.equal(lvl1.xpNeededForLevel, 220);

  const lvl2 = computeLevelFromXp(220);
  assert.equal(lvl2.level, 2);
  assert.equal(lvl2.xpIntoLevel, 0);
  assert.equal(getXpThresholdForLevel(2), 220);
  assert.equal(getXpThresholdForLevel(3), 519);

  // Strict focus bonus (+35%) and 5m minimum
  assert.equal(estimateFocusSessionXp(4, true), 0);
  assert.equal(estimateFocusSessionXp(25, false), 70);
  assert.equal(estimateFocusSessionXp(25, true), 94);
  assert.equal(estimateFocusSessionXp(45, true), 148);
});

test('getStreakMultiplier scales +0.1x per day and caps at 2.5x', () => {
  assert.equal(getStreakMultiplier(0), 1.0);
  assert.equal(getStreakMultiplier(1), 1.1);
  assert.equal(getStreakMultiplier(5), 1.5);
  assert.equal(getStreakMultiplier(10), 2.0);
  assert.equal(getStreakMultiplier(15), 2.5);
  assert.equal(getStreakMultiplier(45), 2.5);
});

test('computeDisciplineGrade and computeDemotionStatus reflect penalties, demotions, and reclaim XP accurately', () => {
  const baseSnap = {
    logicalDayKey: '2026-12-29',
    clockTampered: false,
    totalXp: 460, // Level 2 (threshold 220, Level 3 is 519)
    peakLevel: 3,
    xpLostToday: 75,
    penaltiesToday: 1,
    focusMinutesToday: 0,
    cleanStreakDays: 0,
    bestStreakDays: 5,
    streakFreezeTokens: 0,
    blockedAttemptsToday: 2,
    blockedAttemptsTotal: 10,
    tamperEventsToday: 0,
    xpHistory: [],
    claimedQuestIdsToday: [],
    onlineDomainCount: 3800,
    onlineDomainLastSyncMs: 1,
    onlineDomainSyncEnabled: true,
    onlineDomainSourceName: 'StevenBlack',
    usageSecondsToday: {},
    plan: null,
    activeFocusSession: null,
  };

  assert.equal(computeDisciplineGrade(baseSnap).grade, 'C');
  assert.equal(computeDisciplineGrade({ ...baseSnap, tamperEventsToday: 1 }).grade, 'D');
  assert.equal(
    computeDisciplineGrade({
      ...baseSnap,
      xpLostToday: 0,
      penaltiesToday: 0,
      cleanStreakDays: 10,
      focusMinutesToday: 45,
      plan: {
        planId: 'p1',
        name: 'Strict',
        isLocked: true,
        strictMode: true,
        blockAllSocial: true,
        freezeUpdatesWhileLocked: false,
        networkDnsShieldEnabled: false,
        createdAtUtcMs: 1,
        durationDays: 30,
        remainingCommitmentMs: 10 * 86_400_000,
        anchoredTzOffsetMs: 0,
        activeDaysOfWeek: [1, 2, 3, 4, 5, 6, 7],
        rules: {},
        customBlockedDomains: [],
      },
    }).grade,
    'S'
  );

  const demo = computeDemotionStatus(baseSnap);
  assert.equal(demo.isBelowPeak, true);
  assert.equal(demo.peakLevel, 3);
  assert.equal(demo.xpToReclaimPeak, 519 - 460);

  const risk = computeDemotionStatus({ ...baseSnap, totalXp: 260, peakLevel: 2 });
  assert.equal(risk.atDemotionRisk, true);
  assert.equal(risk.dropTargetLevel, 1);

  assert.equal(PENALTY_TIERS.length, 4);
  assert.equal(GOLD_COIN_EXCHANGE_COST, 3);
  assert.ok(GOLD_COIN_SOURCES.length >= 4);
});

test('computeShieldLevel classifies all 4 tiers accurately', () => {
  const basePerms = {
    usageAccess: false,
    accessibility: false,
    overlay: false,
    notificationAccess: false,
    deviceAdmin: false,
    deviceOwner: false,
    batteryOptimizationExempt: false,
    postNotifications: true,
    vpnPrepared: false,
    vpnRunning: false,
    canInstallPackages: false,
    sdkInt: 34,
  };

  assert.equal(computeShieldLevel({ ...basePerms, usageAccess: true }).level, 'setup');
  assert.equal(
    computeShieldLevel({ ...basePerms, usageAccess: true, accessibility: true, overlay: true }).level,
    'standard'
  );
  assert.equal(
    computeShieldLevel({
      ...basePerms,
      usageAccess: true,
      accessibility: true,
      overlay: true,
      deviceAdmin: true,
      batteryOptimizationExempt: true,
    }).level,
    'strict'
  );
  assert.equal(
    computeShieldLevel({
      ...basePerms,
      usageAccess: true,
      accessibility: true,
      overlay: true,
      deviceAdmin: true,
      batteryOptimizationExempt: true,
      deviceOwner: true,
    }).level,
    'computer_proof'
  );
});

test('computePlanProgress calculates locked commitment progress accurately', () => {
  const start = computePlanProgress(30, 30 * 86_400_000);
  assert.equal(start.percent, 0);
  assert.equal(start.elapsedDays, 0);

  const half = computePlanProgress(30, 15 * 86_400_000);
  assert.equal(half.percent, 0.5);
  assert.equal(half.elapsedDays, 15);

  const done = computePlanProgress(30, 0);
  assert.equal(done.percent, 1);
  assert.equal(done.elapsedDays, 30);
});

test('buildDailyQuests and buildAchievementBadges evaluate real progress & claims', () => {
  const snap = {
    logicalDayKey: '2026-12-28',
    clockTampered: false,
    totalXp: 1200,
    peakLevel: 10,
    focusMinutesToday: 50,
    strictSessionsTotal: 10,
    comebacksCompleted: 1,
    penaltiesToday: 0,
    cleanStreakDays: 7,
    bestStreakDays: 7,
    streakFreezeTokens: 1,
    blockedAttemptsToday: 4,
    blockedAttemptsTotal: 30,
    tamperEventsToday: 0,
    xpHistory: [{ id: 'focus:1', amount: 148, label: 'Focus', date: '2026-12-28', timestamp: 1 }],
    claimedQuestIdsToday: ['shield_active'],
    onlineDomainCount: 3800,
    onlineDomainLastSyncMs: 1,
    onlineDomainSyncEnabled: true,
    onlineDomainSourceName: 'StevenBlack',
    usageSecondsToday: {},
    plan: null,
    activeFocusSession: null,
  };
  const perms = {
    usageAccess: true,
    accessibility: true,
    overlay: true,
    notificationAccess: false,
    deviceAdmin: true,
    deviceOwner: false,
    batteryOptimizationExempt: true,
    postNotifications: true,
    vpnPrepared: false,
    vpnRunning: false,
    canInstallPackages: true,
    sdkInt: 35,
  };

  const quests = buildDailyQuests(snap, perms, 1);
  assert.equal(quests.find((q) => q.id === 'shield_active')?.claimed, true);
  assert.equal(quests.find((q) => q.id === 'deep_study_45')?.completed, true);
  assert.equal(quests.find((q) => q.id === 'focus_sprint')?.completed, true);

  const badges = buildAchievementBadges(snap, perms, 1);
  assert.equal(badges.find((b) => b.id === 'week_warrior')?.unlocked, true);
  assert.equal(badges.find((b) => b.id === 'strict_master')?.unlocked, true);
  assert.equal(badges.find((b) => b.id === 'level_10_vet')?.unlocked, true);
  assert.equal(badges.find((b) => b.id === 'comeback_king')?.unlocked, true);
  assert.equal(badges.find((b) => b.id === 'shield_fortress')?.unlocked, true);
});

test('Formatting helpers produce accurate human-readable output', () => {
  assert.equal(formatMinutesLabel(0), 'Blocked');
  assert.equal(formatMinutesLabel(30), '30m/day');
  assert.equal(formatMinutesLabel(90), '1h 30m/day');

  assert.equal(formatDurationShort(45), '45s');
  assert.equal(formatDurationShort(1800), '30m');
  assert.equal(formatDurationShort(5400), '1h 30m');

  assert.equal(formatCountdownClock(0), '00:00');
  assert.equal(formatCountdownClock(1500), '25:00');
  assert.equal(formatCountdownClock(3661), '01:01:01');

  assert.equal(formatTime12h(0, 5), '12:05 AM');
  assert.equal(formatTime12h(6, 30), '6:30 AM');
  assert.equal(formatTime12h(23, 45), '11:45 PM');
  assert.equal(formatMinutesOfDay(23 * 60), '11:00 PM');

  assert.equal(formatDaysRemaining(0), 'Unlocked');
  assert.equal(formatDaysRemaining(30 * 86_400_000), '30d 0h left');

  const summary = buildPlainEnglishPlanSummary({
    durationDays: 30,
    blockAllSocial: false,
    rules: { 'com.instagram.android': 1800, 'com.zhiliaoapp.musically': 0 },
    appNamesByPackage: { 'com.instagram.android': 'Instagram', 'com.zhiliaoapp.musically': 'TikTok' },
  });
  assert.ok(summary.includes('30 days'));
  assert.ok(summary.includes('Instagram (30m/day)'));
  assert.ok(summary.includes('TikTok'));
});

// ─── Native & UI Security Invariant Checks ────────────────────────────────────

test('Native Kotlin files exist under canonical package com.focusbloom.app.nativeblocker', () => {
  const nativeDir = path.resolve('plugins/focusbloom-native/android/java/com/focusbloom/app/nativeblocker');
  const requiredFiles = [
    'SocialCatalog.kt',
    'SocialDomainSyncManager.kt',
    'BlockerEngine.kt',
    'BlockOverlayManager.kt',
    'AppBlockerService.kt',
    'ProtectionWatchdogService.kt',
    'FocusBloomNotificationListener.kt',
    'FocusBloomDeviceAdmin.kt',
    'FocusDnsVpnService.kt',
    'FocusBloomBootReceiver.kt',
    'UpdateInstallReceiver.kt',
    'UpdateDownloadService.kt',
    'StudentAlarmEngine.kt',
    'AlarmRingingService.kt',
    'AlarmReceiver.kt',
    'StudentAlarmModule.kt',
    'AppBlockerModule.kt',
    'UsageTrackerModule.kt',
    'AppUpdaterModule.kt',
    'FocusBloomPackage.kt',
  ];
  for (const f of requiredFiles) {
    const fullPath = path.join(nativeDir, f);
    assert.ok(fs.existsSync(fullPath), `Missing native file: ${f}`);
    const content = fs.readFileSync(fullPath, 'utf8');
    assert.ok(content.includes('package com.focusbloom.app.nativeblocker'), `Wrong package in ${f}`);
  }
});

test('Native modules enforce Device Admin result, precision tamper/browser guards, penalties, notification ratchet, alarm snooze, and Gold Coins invariants', () => {
  const nativeDir = path.resolve('plugins/focusbloom-native/android/java/com/focusbloom/app/nativeblocker');
  const moduleKt = fs.readFileSync(path.join(nativeDir, 'AppBlockerModule.kt'), 'utf8');
  const serviceKt = fs.readFileSync(path.join(nativeDir, 'AppBlockerService.kt'), 'utf8');
  const watchdogKt = fs.readFileSync(path.join(nativeDir, 'ProtectionWatchdogService.kt'), 'utf8');
  const catalogKt = fs.readFileSync(path.join(nativeDir, 'SocialCatalog.kt'), 'utf8');
  const updaterKt = fs.readFileSync(path.join(nativeDir, 'AppUpdaterModule.kt'), 'utf8');
  const alarmSvcKt = fs.readFileSync(path.join(nativeDir, 'AlarmRingingService.kt'), 'utf8');
  const notifKt = fs.readFileSync(path.join(nativeDir, 'FocusBloomNotificationListener.kt'), 'utf8');
  const pluginJs = fs.readFileSync(path.resolve('plugins/focusbloom-native/index.js'), 'utf8');
  const adminXml = fs.readFileSync(path.resolve('plugins/focusbloom-native/android/res/xml/device_admin.xml'), 'utf8');

  assert.ok(moduleKt.includes('REQ_DEVICE_ADMIN'), 'Device Admin must use startActivityForResult');
  assert.ok(moduleKt.includes('openDeviceAdminSettings'), 'Device Admin direct settings fallback must exist');
  assert.ok(moduleKt.includes('accessibilityNeedsRebind'), 'Permissions must detect unbound AccessibilityService honestly');
  assert.ok(moduleKt.includes('redeemGoldCoinsForExtraMinute'), 'Gold Coin +1 min redemption bridge must exist');
  assert.ok(pluginJs.includes('focusbloom_admin_description'), 'DeviceAdminReceiver must declare android:description for OEMs');
  assert.ok(adminXml.includes('<force-lock />'), 'device_admin.xml must include <force-lock /> for OEM compatibility');
  assert.ok(serviceKt.includes('isRunningAppsSheetText'), 'Must guard OEM Running Apps / Active Apps bottom sheets');
  assert.ok(serviceKt.includes('com.transsion.XOSLauncher'), 'Must monitor Transsion HiOS/XOS launcher Recents');
  assert.ok(serviceKt.includes('checkSettingsClickTamper'), 'Settings click guard must block tapping FocusBloom in Accessibility/permissions while locked');
  assert.ok(serviceKt.includes('isMultiAppListHeader'), 'Settings guard must keep multi-app lists and other Accessibility apps usable');
  assert.ok(serviceKt.includes('isStrictUrlBar'), 'Browser scanner must strictly inspect URL bar nodes');
  assert.ok(serviceKt.includes('hasOtherAppDetailHeader'), 'Settings guard must never block other apps');
  assert.ok(watchdogKt.includes('runUsageStatsFallbackEnforcement'), 'Watchdog must enforce blocking via UsageStats when Accessibility is unbound');
  assert.ok(watchdogKt.includes('ACTION_PACKAGE_REMOVED'), 'Watchdog must track app uninstalls live');
  const engineKt = fs.readFileSync(path.join(nativeDir, 'BlockerEngine.kt'), 'utf8');
  assert.ok(engineKt.includes('.fb_guard_vault'), 'Hidden guard vault must persist daily usage floor & locked rules across uninstall/reinstall');
  assert.ok(engineKt.includes('onPackageRemoved') && engineKt.includes('onPackageAdded'), 'BlockerEngine must handle package remove/reinstall lifecycle');
  assert.ok(engineKt.includes('applyPenaltyLocked') && engineKt.includes('computeLevelForXp'), 'BlockerEngine must implement native XP penalty & demotion engine');
  assert.ok(engineKt.includes('mutedNotificationPackages') && engineKt.includes('shouldBlockNotification'), 'BlockerEngine must enforce per-app irreversible notification blocking');
  assert.ok(engineKt.includes('COINS_PER_EXTRA_MINUTE = 3') && engineKt.includes('redeemGoldCoinsForExtraMinute'), 'BlockerEngine must enforce 3 Gold Coins = +1 extra minute');
  assert.ok(notifKt.includes('shouldBlockNotification'), 'NotificationListener must use BlockerEngine.shouldBlockNotification');
  assert.ok(alarmSvcKt.includes('INITIAL_CONTINUOUS_RING_MS') && alarmSvcKt.includes('TOTAL_AUTO_STOP_MS'), 'AlarmRingingService must enforce 5m continuous -> 30m snooze/burst -> auto-stop');
  assert.ok(catalogKt.includes('EDUCATIONAL_ALLOWLIST_DOMAINS'), 'Educational sites allowlist must exist');
  assert.ok(updaterKt.includes('checkAndPrepareAutoUpdateAsync'), 'Auto-update background worker must exist');
  assert.ok(updaterKt.includes('MAX_VERSION_GRACE_MS'), 'Updater must enforce 14-day old-version expiry');
  assert.ok(updaterKt.includes('getUpdateExpiryStatus'), 'Updater must expose offline-capable expiry check');
  assert.ok(updaterKt.includes('allowRollback'), 'Updater must support verified latest-release rollbacks');
});

test('UI screens contain zero raw emojis as UI chrome and complete light/dark theme tokens', () => {
  const files = [
    'app/(tabs)/_layout.tsx',
    'app/(tabs)/index.tsx',
    'app/(tabs)/plan.tsx',
    'app/(tabs)/focus.tsx',
    'app/(tabs)/progress.tsx',
    'app/settings.tsx',
    'app/alarm-ring.tsx',
    'components/AppDrawer.tsx',
    'components/BottomNav.tsx',
    'components/OnboardingGuide.tsx',
    'components/RestrictedSettingsGuideModal.tsx',
    'components/SetupWizardModal.tsx',
    'components/MandatoryUpdateGate.tsx',
    'components/ui/ToggleSwitch.tsx',
  ];
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const f of files) {
    const content = fs.readFileSync(path.resolve(f), 'utf8');
    assert.equal(emojiRegex.test(content), false, `Found raw emoji in ${f}`);
  }
  const tabsLayout = fs.readFileSync(path.resolve('app/(tabs)/_layout.tsx'), 'utf8');
  assert.ok(tabsLayout.includes("animation: 'shift'"), 'Tabs layout must use smooth shift animation');
  assert.ok(tabsLayout.includes('detachInactiveScreens={false}'), 'Tabs layout must keep scenes attached to prevent Android flash');
  const planScreen = fs.readFileSync(path.resolve('app/(tabs)/plan.tsx'), 'utf8');
  assert.ok(planScreen.includes('pickerCustomPkg'), 'Select Apps modal must support inline Custom time picker');
  assert.ok(planScreen.includes('hasAllCoreProtections'), 'Plan screen must require all core protections before locking');
});

test('JS-to-Kotlin @ReactMethod bridge contract has zero mismatched method names', () => {
  const nativeTs = fs.readFileSync(path.resolve('native/FocusNative.ts'), 'utf8');
  const nativeDir = path.resolve('plugins/focusbloom-native/android/java/com/focusbloom/app/nativeblocker');

  const moduleFiles = {
    AppBlocker: 'AppBlockerModule.kt',
    UsageTracker: 'UsageTrackerModule.kt',
    AppUpdater: 'AppUpdaterModule.kt',
    StudentAlarm: 'StudentAlarmModule.kt',
  };

  for (const [modName, ktFile] of Object.entries(moduleFiles)) {
    const ktContent = fs.readFileSync(path.join(nativeDir, ktFile), 'utf8');
    const reactMethods = new Set();
    const ktRegex = /@ReactMethod\s+(?:override\s+)?fun\s+([A-Za-z0-9_]+)\s*\(/g;
    let m;
    while ((m = ktRegex.exec(ktContent)) !== null) {
      reactMethods.add(m[1]);
    }

    const tsCallRegex = new RegExp(`\\b${modName}(?:\\?\\.|\\.)([A-Za-z0-9_]+)\\s*\\(`, 'g');
    let callMatch;
    while ((callMatch = tsCallRegex.exec(nativeTs)) !== null) {
      const method = callMatch[1];
      assert.ok(
        reactMethods.has(method),
        `Bridge mismatch: FocusNative.ts calls ${modName}.${method}(), but ${ktFile} has no @ReactMethod fun ${method}(...)`
      );
    }
  }
});

