import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Real executable behavioral imports from TypeScript module (Node 22 native TS type stripping)
import {
  BOTANICAL_STAGES,
  getBotanicalRank,
  getStreakMultiplier,
  computeShieldLevel,
  formatMinutesLabel,
  formatRemainingSeconds,
  formatClockTimer,
  formatAlarmTime,
  formatMinutesOfDay,
  formatDaysRemaining,
  getDaysUntilDate,
  buildPlainEnglishPlanSummary,
} from '../utils/progression.ts';

// ─── Behavioral Unit Tests ────────────────────────────────────────────────────

test('getBotanicalRank handles boundary XP values cleanly from Seed to Still Forest', () => {
  const neg = getBotanicalRank(-100);
  assert.equal(neg.stage.level, 1);
  assert.equal(neg.stage.name, 'Seed');
  assert.equal(neg.progressPercent, 0);

  const justBeforeSprout = getBotanicalRank(249);
  assert.equal(justBeforeSprout.stage.level, 1);
  assert.equal(justBeforeSprout.xpNeededForNext, 1);

  const sprout = getBotanicalRank(250);
  assert.equal(sprout.stage.level, 2);
  assert.equal(sprout.stage.name, 'Sprout');
  assert.equal(sprout.xpInLevel, 0);

  const sapling = getBotanicalRank(650);
  assert.equal(sapling.stage.level, 3);
  assert.equal(sapling.stage.name, 'Sapling');

  const justBeforeMax = getBotanicalRank(14999);
  assert.equal(justBeforeMax.stage.level, 9);
  assert.equal(justBeforeMax.stage.name, 'Ancient Oak');
  assert.equal(justBeforeMax.xpNeededForNext, 1);

  const maxRank = getBotanicalRank(15000);
  assert.equal(maxRank.stage.level, 10);
  assert.equal(maxRank.stage.name, 'Still Forest');
  assert.equal(maxRank.progressPercent, 100);
  assert.equal(maxRank.xpNeededForNext, 0);

  const overMax = getBotanicalRank(50000);
  assert.equal(overMax.stage.level, BOTANICAL_STAGES.length);
  assert.equal(overMax.progressPercent, 100);
});

test('getStreakMultiplier scales +0.1x per day and caps at 2.0x', () => {
  assert.equal(getStreakMultiplier(0), 1.0);
  assert.equal(getStreakMultiplier(1), 1.0);
  assert.equal(getStreakMultiplier(2), 1.1);
  assert.equal(getStreakMultiplier(7), 1.6);
  assert.equal(getStreakMultiplier(11), 2.0);
  assert.equal(getStreakMultiplier(45), 2.0);
});

test('computeShieldLevel classifies all 4 tiers accurately', () => {
  const incomplete = computeShieldLevel({
    usageAccess: true,
    accessibility: false,
    overlay: true,
    deviceAdmin: true,
    notificationAccess: true,
    batteryOptimizationExempt: true,
    deviceOwner: false,
  });
  assert.equal(incomplete.label, 'Setup Needed');
  assert.equal(incomplete.essentialDone, 2);

  const basic = computeShieldLevel({
    usageAccess: true,
    accessibility: true,
    overlay: true,
    deviceAdmin: false,
    notificationAccess: false,
    batteryOptimizationExempt: false,
    deviceOwner: false,
  });
  assert.equal(basic.label, 'Basic');

  const full = computeShieldLevel({
    usageAccess: true,
    accessibility: true,
    overlay: true,
    deviceAdmin: true,
    notificationAccess: true,
    batteryOptimizationExempt: false,
    deviceOwner: false,
  });
  assert.equal(full.label, 'Full');

  const pcProof = computeShieldLevel({
    usageAccess: true,
    accessibility: true,
    overlay: true,
    deviceAdmin: true,
    notificationAccess: true,
    batteryOptimizationExempt: true,
    deviceOwner: true,
  });
  assert.equal(pcProof.label, 'Computer-Proof');
});

test('Formatting and date countdown helpers produce accurate human-readable output', () => {
  assert.equal(formatMinutesLabel(0), 'Blocked');
  assert.equal(formatMinutesLabel(30), '30m/day');
  assert.equal(formatMinutesLabel(90), '1h 30m/day');

  assert.equal(formatRemainingSeconds(0), '0m');
  assert.equal(formatRemainingSeconds(45), '45s');
  assert.equal(formatRemainingSeconds(1800), '30m');
  assert.equal(formatRemainingSeconds(5400), '1h 30m');

  assert.equal(formatClockTimer(0), '00:00');
  assert.equal(formatClockTimer(1500), '25:00');
  assert.equal(formatClockTimer(3661), '01:01:01');

  assert.equal(formatAlarmTime(0, 5), '12:05 AM');
  assert.equal(formatAlarmTime(6, 30), '6:30 AM');
  assert.equal(formatAlarmTime(12, 0), '12:00 PM');
  assert.equal(formatAlarmTime(23, 45), '11:45 PM');
  assert.equal(formatMinutesOfDay(23 * 60), '11:00 PM');
  assert.equal(formatMinutesOfDay(6 * 60 + 30), '6:30 AM');

  assert.equal(formatDaysRemaining(0), 'Unlocked');
  assert.equal(formatDaysRemaining(3 * 3_600_000), '3 hours left');
  assert.equal(formatDaysRemaining(30 * 86_400_000), '30 days left');

  const base = new Date(2026, 11, 26); // Dec 26, 2026
  assert.equal(getDaysUntilDate('2026-12-26', base), 0);
  assert.equal(getDaysUntilDate('2027-01-05', base), 10);
});

test('buildPlainEnglishPlanSummary describes monthly allowance + blanket social block clearly', () => {
  const text = buildPlainEnglishPlanSummary({
    durationDays: 30,
    blockAllSocial: true,
    rules: {
      'com.instagram.android': 1800,
      'com.zhiliaoapp.musically': 0,
    },
    appNamesByPackage: {
      'com.instagram.android': 'Instagram',
      'com.zhiliaoapp.musically': 'TikTok',
    },
  });
  assert.ok(text.includes('For the next 30 days'));
  assert.ok(text.includes('Instagram (30 min/day)'));
  assert.ok(text.includes('all other social apps and web versions are completely blocked'));
  assert.ok(text.includes('cannot pause, loosen, or delete'));
});

// ─── Native & UI Security Invariant Checks ────────────────────────────────────

test('Native Kotlin files exist under canonical package com.focusbloom.app.nativeblocker', () => {
  const nativeDir = path.resolve('plugins/focusbloom-native/android/java/com/focusbloom/app/nativeblocker');
  const requiredFiles = [
    'SocialCatalog.kt',
    'BlockerEngine.kt',
    'BlockOverlayManager.kt',
    'AppBlockerService.kt',
    'ProtectionWatchdogService.kt',
    'FocusBloomNotificationListener.kt',
    'FocusBloomDeviceAdmin.kt',
    'FocusDnsVpnService.kt',
    'FocusBloomBootReceiver.kt',
    'UpdateInstallReceiver.kt',
    'StudentAlarmEngine.kt',
    'AlarmRingingService.kt',
    'AlarmReceiver.kt',
    'StudentAlarmModule.kt',
    'AppBlockerModule.kt',
    'UsageTrackerModule.kt',
    'AppUpdaterModule.kt',
    'FocusBloomPackage.kt',
  ];
  for (const file of requiredFiles) {
    const full = path.join(nativeDir, file);
    assert.ok(fs.existsSync(full), `Missing native file: ${file}`);
    const content = fs.readFileSync(full, 'utf8');
    assert.ok(content.startsWith('package com.focusbloom.app.nativeblocker'));
  }
});

test('BlockerEngine, StudentAlarmEngine, and AppUpdaterModule enforce critical security invariants', () => {
  const blocker = fs.readFileSync(
    path.resolve('plugins/focusbloom-native/android/java/com/focusbloom/app/nativeblocker/BlockerEngine.kt'),
    'utf8'
  );
  assert.ok(blocker.includes('createDeviceProtectedStorageContext()'));
  assert.ok(blocker.includes('clock_network_verified'));
  assert.ok(blocker.includes('resolveDailyLimitSecondsLocked(context, existing, pkg)'));
  assert.ok(blocker.includes('if (durationDays > 0)'));

  const alarm = fs.readFileSync(
    path.resolve('plugins/focusbloom-native/android/java/com/focusbloom/app/nativeblocker/StudentAlarmEngine.kt'),
    'utf8'
  );
  assert.ok(alarm.includes('state.missionType != "captcha"'));
  assert.ok(alarm.includes('state.missionType != "typing"'));
  assert.ok(alarm.includes('state.missionType != "qr"'));
  assert.ok(alarm.includes('mustUseHardBackup'));
  assert.ok(alarm.includes('getSanitizedRingingStateJson'));
  assert.ok(alarm.includes('activeFocus != null && activeFocus.strict && existingInterval > 0'));

  const updater = fs.readFileSync(
    path.resolve('plugins/focusbloom-native/android/java/com/focusbloom/app/nativeblocker/AppUpdaterModule.kt'),
    'utf8'
  );
  assert.ok(updater.includes('private const val REPO_OWNER = "CipherSatoru"'));
  assert.ok(updater.includes('getPackageArchiveInfo'));
  assert.ok(updater.includes('signingCertificateHistory ?: signingInfo.apkContentsSigners'));
});

test('UI screens contain zero raw emojis as UI chrome and complete WCAG AA dark/light tokens', () => {
  const uiFiles = [
    'app/index.tsx',
    'app/plan.tsx',
    'app/focus.tsx',
    'app/progress.tsx',
    'app/settings.tsx',
    'app/alarm-ring.tsx',
    'components/BottomNav.tsx',
    'components/Header.tsx',
    'components/ui/HoldToLockButton.tsx',
  ];
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;
  for (const rel of uiFiles) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!emojiRegex.test(content), `Found raw emoji in UI file ${rel}`);
  }
  const themeSrc = fs.readFileSync(path.resolve('theme/index.ts'), 'utf8');
  assert.ok(themeSrc.includes("textMuted: '#686B62'"));
  assert.ok(themeSrc.includes('tabular-nums'));
});
