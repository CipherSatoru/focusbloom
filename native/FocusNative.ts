import { NativeModules, NativeEventEmitter, Platform } from 'react-native';
import type {
  AutoUpdateStatus,
  DailyAppUsage,
  InstalledAppInfo,
  NativeSnapshot,
  PermissionStatus,
  RingingAlarmState,
  StudentRoutines,
  StudyPingConfig,
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdateExpiryStatus,
  WakeAlarm,
} from '@/types';

const { AppBlocker, UsageTracker, AppUpdater, StudentAlarm } = NativeModules;

export const isAndroidNative = Platform.OS === 'android' && Boolean(AppBlocker);

const EMPTY_PERMISSIONS: PermissionStatus = {
  usageAccess: false,
  accessibility: false,
  accessibilityNeedsRebind: false,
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

export const EMPTY_SNAPSHOT: NativeSnapshot = {
  logicalDayKey: new Date().toISOString().slice(0, 10),
  clockTampered: false,
  totalXp: 0,
  peakXp: 0,
  peakLevel: 1,
  goldCoins: 0,
  goldCoinsEarnedTotal: 0,
  goldCoinsSpentTotal: 0,
  coinHistory: [],
  bonusSecondsToday: {},
  coinRedemptionsToday: {},
  xpGainedToday: 0,
  xpLostToday: 0,
  xpLostTotal: 0,
  penaltiesToday: 0,
  penaltiesTotal: 0,
  focusMinutesToday: 0,
  strictSessionsToday: 0,
  strictSessionsTotal: 0,
  lastDemotionFromLevel: 0,
  lastDemotionToLevel: 0,
  lastDemotionAtMs: 0,
  comebacksCompleted: 0,
  cleanStreakDays: 0,
  bestStreakDays: 0,
  streakFreezeTokens: 0,
  blockedAttemptsToday: 0,
  blockedAttemptsTotal: 0,
  tamperEventsToday: 0,
  xpHistory: [],
  claimedQuestIdsToday: [],
  onlineDomainCount: 0,
  onlineDomainLastSyncMs: 0,
  onlineDomainSyncEnabled: true,
  onlineDomainSourceName: 'StevenBlack Social-Only Hosts',
  usageSecondsToday: {},
  plan: null,
  activeFocusSession: null,
};

export const EMPTY_ROUTINES: StudentRoutines = {
  bedtimeEnabled: false,
  bedtimeStartMin: 23 * 60,
  bedtimeEndMin: 6 * 60,
  morningLockEnabled: false,
  morningCompletedDayKey: '',
};

export const EMPTY_STUDY_PING: StudyPingConfig = {
  enabled: false,
  intervalMinutes: 15,
  activeChallengeCode: '',
  challengePending: false,
  challengeDeadlineMs: 0,
  missedCount: 0,
};

export async function checkPermissions(): Promise<PermissionStatus> {
  if (!isAndroidNative) return EMPTY_PERMISSIONS;
  try {
    return await AppBlocker.checkPermissions();
  } catch {
    return EMPTY_PERMISSIONS;
  }
}

export async function openUsageAccessSettings(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.openUsageAccessSettings();
}

export async function openAccessibilitySettings(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.openAccessibilitySettings();
}

export async function openOverlaySettings(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.openOverlaySettings();
}

export async function openNotificationAccessSettings(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.openNotificationAccessSettings();
}

export async function openAppInfoSettings(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.openAppInfoSettings();
}

export async function openDeviceAdminSettings(): Promise<boolean> {
  if (!isAndroidNative || !AppBlocker.openDeviceAdminSettings) return false;
  return AppBlocker.openDeviceAdminSettings();
}

export async function requestDeviceAdmin(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.requestDeviceAdmin();
}

export async function deactivateDeviceAdmin(): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative || !AppBlocker.deactivateDeviceAdmin) {
    return { success: false, message: 'Unavailable in preview.' };
  }
  return AppBlocker.deactivateDeviceAdmin();
}

export async function requestBatteryOptimizationExemption(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.requestBatteryOptimizationExemption();
}

export async function requestPostNotificationsPermission(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.requestPostNotificationsPermission();
}

export async function enableDnsVpn(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.enableDnsVpn();
}

export async function disableDnsVpn(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return AppBlocker.disableDnsVpn();
}

export async function clearDeviceOwner(): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative) return { success: false, message: 'Only available on Android.' };
  return AppBlocker.clearDeviceOwner();
}

export async function syncOnlineSocialDomains(): Promise<{
  success: boolean;
  message: string;
  domainCount: number;
  lastSyncUtcMs: number;
  sourceName: string;
  enabled: boolean;
}> {
  if (!isAndroidNative || !AppBlocker.syncOnlineSocialDomains) {
    return {
      success: false,
      message: 'Online domain sync runs on Android devices.',
      domainCount: 0,
      lastSyncUtcMs: 0,
      sourceName: 'StevenBlack Social-Only Hosts',
      enabled: true,
    };
  }
  return AppBlocker.syncOnlineSocialDomains();
}

export async function setOnlineSocialSyncEnabled(enabled: boolean): Promise<boolean> {
  if (!isAndroidNative || !AppBlocker.setOnlineSocialSyncEnabled) return false;
  return AppBlocker.setOnlineSocialSyncEnabled(enabled);
}

export async function commitNativePlan(plan: {
  planId: string;
  name: string;
  isLocked: boolean;
  strictMode: boolean;
  blockAllSocial: boolean;
  freezeUpdatesWhileLocked: boolean;
  networkDnsShieldEnabled: boolean;
  durationDays: number;
  activeDaysOfWeek: number[];
  rules: Record<string, number>;
  customBlockedDomains: string[];
  mutedNotificationPackages?: string[];
}): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative) {
    return { success: true, message: 'Preview mode: plan saved locally.' };
  }
  return AppBlocker.commitPlan(JSON.stringify(plan));
}

export async function redeemGoldCoinsForExtraMinute(
  packageName: string
): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative || !AppBlocker.redeemGoldCoinsForExtraMinute) {
    return { success: false, message: 'Gold Coin redemption requires Android native shield.' };
  }
  return AppBlocker.redeemGoldCoinsForExtraMinute(packageName);
}

export async function getNativeSnapshot(): Promise<NativeSnapshot> {
  if (!isAndroidNative) return EMPTY_SNAPSHOT;
  try {
    const raw = await AppBlocker.getNativeSnapshot();
    const parsed = JSON.parse(raw);
    return {
      ...EMPTY_SNAPSHOT,
      ...parsed,
      claimedQuestIdsToday: parsed.claimedQuestIdsToday ?? [],
      xpHistory: parsed.xpHistory ?? [],
      usageSecondsToday: parsed.usageSecondsToday ?? {},
      plan: parsed.plan ?? null,
      activeFocusSession: parsed.activeFocusSession ?? null,
    };
  } catch {
    return EMPTY_SNAPSHOT;
  }
}

export async function startFocusSession(durationMinutes: number, strict: boolean) {
  return startFocusSessionSeconds(durationMinutes * 60, strict);
}

export async function startFocusSessionSeconds(
  durationSeconds: number,
  strict: boolean
): Promise<{ sessionId: string; strict: boolean; targetDurationSeconds: number } | null> {
  if (!isAndroidNative) {
    return {
      sessionId: `preview-${Date.now()}`,
      strict,
      targetDurationSeconds: durationSeconds,
    };
  }
  if (AppBlocker.startFocusSessionSeconds) {
    return AppBlocker.startFocusSessionSeconds(durationSeconds, strict);
  }
  return AppBlocker.startFocusSession(Math.max(1, Math.round(durationSeconds / 60)), strict);
}

export async function endFocusSessionEarly(): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative) return { success: true, message: 'Session ended.' };
  return AppBlocker.endFocusSessionEarly();
}

export async function awardHabitXp(habitId: string, habitName: string): Promise<number> {
  if (!isAndroidNative) return 25;
  try {
    return await AppBlocker.awardHabitXp(habitId, habitName);
  } catch {
    return 0;
  }
}

export async function claimDailyQuestXp(
  questId: string,
  label: string,
  amount: number
): Promise<number> {
  if (!isAndroidNative || !AppBlocker.claimDailyQuest) return amount;
  try {
    return await AppBlocker.claimDailyQuest(questId, label, amount);
  } catch {
    return 0;
  }
}

export async function setNativeThemePreference(mode: 'system' | 'light' | 'dark'): Promise<void> {
  if (!isAndroidNative) return;
  try {
    await AppBlocker.setThemePreference(mode);
  } catch {
    // Ignore
  }
}

export async function startBlockingService(): Promise<void> {
  if (!isAndroidNative) return;
  try {
    await AppBlocker.startBlockingService();
  } catch {
    // Ignore
  }
}

export async function getInstalledApps(): Promise<InstalledAppInfo[]> {
  if (!isAndroidNative) return [];
  try {
    return await AppBlocker.getInstalledApps();
  } catch {
    return [];
  }
}

export async function getDailyAppUsage(): Promise<DailyAppUsage[]> {
  if (!isAndroidNative || !UsageTracker) return [];
  try {
    return await UsageTracker.getDailyUsageStats();
  } catch {
    return [];
  }
}

export async function getWeeklyUsageTotals(): Promise<Array<{ date: string; minutes: number }>> {
  if (!isAndroidNative || !UsageTracker) return [];
  try {
    return await UsageTracker.getWeeklyUsageTotals();
  } catch {
    return [];
  }
}

// ─── Student Alarms, Study Presence Check-In & Routines ─────────────

export async function getStudentAlarms(): Promise<WakeAlarm[]> {
  if (!isAndroidNative || !StudentAlarm) return [];
  try {
    const raw = await StudentAlarm.getAlarms();
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function saveStudentAlarm(alarm: WakeAlarm): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative || !StudentAlarm) {
    return { success: true, message: 'Alarm saved in preview mode.' };
  }
  const ok = await StudentAlarm.saveAlarm(JSON.stringify(alarm));
  return { success: Boolean(ok), message: ok ? 'Alarm saved.' : 'Could not save alarm.' };
}

export async function deleteStudentAlarm(alarmId: string): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative || !StudentAlarm) {
    return { success: true, message: 'Alarm deleted.' };
  }
  const ok = await StudentAlarm.deleteAlarm(alarmId);
  return { success: Boolean(ok), message: ok ? 'Alarm deleted.' : 'Cannot delete active alarm.' };
}

export async function testRingStudentAlarm(alarmId: string): Promise<boolean> {
  if (!isAndroidNative || !StudentAlarm) return false;
  return Boolean(await StudentAlarm.triggerAlarmNow(alarmId));
}

export async function getRingingAlarmState(): Promise<RingingAlarmState | null> {
  if (!isAndroidNative || !StudentAlarm) return null;
  try {
    const raw = await StudentAlarm.getRingingState();
    if (!raw || raw === 'null' || raw === '{}') return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.alarmId) return null;
    return { ...parsed, active: true };
  } catch {
    return null;
  }
}

export async function getNativeMathQuestion(forceBackupHard = false): Promise<{
  active: boolean;
  question: string;
  solved: number;
  total: number;
  isBackup: boolean;
} | null> {
  if (!isAndroidNative || !StudentAlarm) {
    return {
      active: true,
      question: '14 + 27',
      solved: 0,
      total: forceBackupHard ? 8 : 3,
      isBackup: forceBackupHard,
    };
  }
  try {
    const raw = await StudentAlarm.getCurrentMathQuestion(forceBackupHard);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function submitNativeMathAnswer(answer: number): Promise<{
  correct: boolean;
  completed: boolean;
  solved: number;
  total: number;
  question: string;
}> {
  if (!isAndroidNative || !StudentAlarm) {
    return { correct: true, completed: true, solved: 1, total: 1, question: '' };
  }
  const raw = await StudentAlarm.submitMathAnswer(answer);
  return JSON.parse(raw);
}

export async function verifyStudyCaptcha(input: string): Promise<boolean> {
  if (!isAndroidNative || !StudentAlarm) return true;
  return Boolean(await StudentAlarm.verifyStudyCaptcha(input));
}

export async function verifyTypingMission(input: string): Promise<boolean> {
  if (!isAndroidNative || !StudentAlarm) return true;
  return Boolean(await StudentAlarm.verifyTypingMission(input));
}

export async function verifyQrMission(scannedValue: string): Promise<boolean> {
  if (!isAndroidNative || !StudentAlarm) return true;
  return Boolean(await StudentAlarm.verifyQrMission(scannedValue));
}

export async function getStudyPingStatus(): Promise<StudyPingConfig> {
  if (!isAndroidNative || !StudentAlarm) return EMPTY_STUDY_PING;
  try {
    if (StudentAlarm.getStudyPingStatus) {
      const raw = await StudentAlarm.getStudyPingStatus();
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return { ...EMPTY_STUDY_PING, ...parsed };
    }
    const ringing = await getRingingAlarmState();
    const isPingRinging = Boolean(ringing && ringing.kind === 'study_ping');
    return {
      ...EMPTY_STUDY_PING,
      challengePending: isPingRinging,
      activeChallengeCode: isPingRinging ? ringing?.captchaCode || '' : '',
    };
  } catch {
    return EMPTY_STUDY_PING;
  }
}

export async function configureStudyPing(
  enabled: boolean,
  intervalMinutes: number
): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative || !StudentAlarm) {
    return { success: true, message: 'Saved in preview.' };
  }
  const ok = await StudentAlarm.configureStudyPing(enabled ? intervalMinutes : 0);
  return {
    success: Boolean(ok),
    message: ok
      ? 'Study check-in updated.'
      : 'Cannot disable or loosen Study Check-In while a strict focus session is active.',
  };
}

export async function respondToStudyPing(code: string): Promise<{ success: boolean; message: string }> {
  const ok = await verifyStudyCaptcha(code);
  return { success: ok, message: ok ? 'Checked in!' : 'Code did not match. Try again.' };
}

export async function getStudentRoutines(): Promise<StudentRoutines> {
  if (!isAndroidNative || !StudentAlarm) return EMPTY_ROUTINES;
  try {
    const raw = await StudentAlarm.getRoutines();
    if (typeof raw === 'string') return { ...EMPTY_ROUTINES, ...JSON.parse(raw) };
    return { ...EMPTY_ROUTINES, ...raw };
  } catch {
    return EMPTY_ROUTINES;
  }
}

export async function saveStudentRoutines(
  bedtimeEnabled: boolean,
  bedtimeStartMin: number,
  bedtimeEndMin: number,
  morningLockEnabled: boolean
): Promise<{ success: boolean; message: string }> {
  if (!isAndroidNative || !StudentAlarm) {
    return { success: true, message: 'Routines saved.' };
  }
  return StudentAlarm.saveRoutines(bedtimeEnabled, bedtimeStartMin, bedtimeEndMin, morningLockEnabled);
}

export async function checkCanScheduleExactAlarms(): Promise<boolean> {
  return true;
}

export async function openExactAlarmSettings(): Promise<boolean> {
  if (!isAndroidNative) return false;
  return openAppInfoSettings();
}

// ─── Self-Updater & Auto-Update ─────────────────────────────────────

export async function getCurrentAppVersion(): Promise<{ versionName: string; versionCode: number }> {
  if (!isAndroidNative || !AppUpdater) {
    return { versionName: '2.4.0', versionCode: 9 };
  }
  return AppUpdater.getCurrentVersion();
}

export async function getUpdateExpiryStatus(): Promise<UpdateExpiryStatus> {
  if (!isAndroidNative || !AppUpdater?.getUpdateExpiryStatus) {
    return {
      hasPendingUpdate: false,
      expired: false,
      isRollback: false,
      targetVersion: '',
      targetVersionCode: -1,
      daysRemaining: 14,
      msRemaining: 14 * 86_400_000,
      currentVersion: '2.4.0',
      currentVersionCode: 9,
      canInstallNow: true,
    };
  }
  return AppUpdater.getUpdateExpiryStatus();
}

export async function checkForAppUpdates(): Promise<UpdateCheckResult> {
  if (!isAndroidNative || !AppUpdater) {
    return {
      checked: true,
      updateAvailable: false,
      isRollback: false,
      mandatoryExpired: false,
      daysUntilMandatory: 14,
      requiresManualDowngrade: false,
      currentVersion: '2.4.0',
      latestVersion: '2.4.0',
      apkSizeBytes: 0,
      releaseNotes: '',
      hasChecksum: true,
      frozenByPlan: false,
      canInstallNow: false,
      statusMessage: 'You are on the latest version.',
    };
  }
  return AppUpdater.checkForUpdates();
}

export async function getActiveDownloadStatus(): Promise<UpdateDownloadProgress | null> {
  if (!isAndroidNative || !AppUpdater?.getActiveDownloadStatus) return null;
  try {
    return await AppUpdater.getActiveDownloadStatus();
  } catch {
    return null;
  }
}

export async function downloadAndInstallUpdate(): Promise<{
  success: boolean;
  startedInBackground?: boolean;
  needsInstallPermission: boolean;
  requiresManualRollback?: boolean;
  message: string;
}> {
  if (!isAndroidNative || !AppUpdater) {
    return {
      success: false,
      startedInBackground: false,
      needsInstallPermission: false,
      requiresManualRollback: false,
      message: 'Only available on Android.',
    };
  }
  return AppUpdater.downloadAndInstallUpdate();
}

export async function openInstallUnknownAppsSettings(): Promise<boolean> {
  if (!isAndroidNative || !AppUpdater) return false;
  return AppUpdater.openInstallUnknownAppsSettings();
}

export async function setAutoUpdateEnabled(enabled: boolean): Promise<boolean> {
  if (!isAndroidNative || !AppUpdater?.setAutoUpdateEnabled) return false;
  return AppUpdater.setAutoUpdateEnabled(enabled);
}

export async function checkAutoUpdateBackground(): Promise<boolean> {
  if (!isAndroidNative || !AppUpdater?.checkAutoUpdateBackground) return false;
  return AppUpdater.checkAutoUpdateBackground();
}

export async function getAutoUpdateStatus(): Promise<AutoUpdateStatus> {
  if (!isAndroidNative || !AppUpdater?.getAutoUpdateStatus) {
    return {
      autoUpdateEnabled: true,
      hasReadyApk: false,
      readyVersionName: '',
      readyVersionCode: 0,
    };
  }
  return AppUpdater.getAutoUpdateStatus();
}

export async function triggerAutoUpdateCheckAndInstall(): Promise<{
  prompted: boolean;
  needsInstallPermission: boolean;
  readyVersionName: string;
}> {
  if (!isAndroidNative || !AppUpdater?.triggerAutoUpdateCheckAndInstall) {
    return { prompted: false, needsInstallPermission: false, readyVersionName: '' };
  }
  return AppUpdater.triggerAutoUpdateCheckAndInstall();
}

export function subscribeUpdateDownloadProgress(
  callback: (progress: UpdateDownloadProgress) => void
): () => void {
  if (!isAndroidNative || !AppUpdater) return () => {};
  const emitter = new NativeEventEmitter(AppUpdater);
  const sub = emitter.addListener('UpdateDownloadProgress', callback);
  return () => sub.remove();
}
