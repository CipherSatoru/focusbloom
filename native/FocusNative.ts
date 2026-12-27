import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import {
  AppUsageRow,
  CommitmentPlan,
  InstalledApp,
  NativeMathQuestion,
  NativeMathResult,
  NativeSnapshot,
  PermissionStatus,
  RingingAlarmState,
  StudentAlarm,
  StudentRoutines,
  UpdateCheckResult,
  UpdateDownloadProgress,
  WeeklySocialDay,
} from '@/types';

const isAndroid = Platform.OS === 'android';
const AppBlocker = isAndroid ? NativeModules.AppBlocker : null;
const UsageTracker = isAndroid ? NativeModules.UsageTracker : null;
const AppUpdater = isAndroid ? NativeModules.AppUpdater : null;
const StudentAlarmNative = isAndroid ? NativeModules.StudentAlarm : null;

export const isNativeAndroidAvailable = Boolean(isAndroid && AppBlocker);

const DEFAULT_PERMISSIONS: PermissionStatus = {
  usageAccess: false,
  accessibility: false,
  overlay: false,
  notificationAccess: false,
  deviceAdmin: false,
  deviceOwner: false,
  batteryOptimizationExempt: false,
  postNotifications: false,
  vpnPrepared: false,
  vpnRunning: false,
  canInstallPackages: false,
  sdkInt: 35,
};

export async function checkPermissions(): Promise<PermissionStatus> {
  if (!AppBlocker) return DEFAULT_PERMISSIONS;
  return await AppBlocker.checkPermissions();
}

export async function openUsageAccessSettings(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.openUsageAccessSettings();
}

export async function openAccessibilitySettings(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.openAccessibilitySettings();
}

export async function openOverlaySettings(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.openOverlaySettings();
}

export async function openNotificationAccessSettings(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.openNotificationAccessSettings();
}

export async function openAppInfoSettings(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.openAppInfoSettings();
}

export async function requestDeviceAdmin(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.requestDeviceAdmin();
}

export async function requestBatteryOptimizationExemption(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.requestBatteryOptimizationExemption();
}

export async function requestPostNotificationsPermission(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.requestPostNotificationsPermission();
}

export async function enableDnsVpn(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.enableDnsVpn();
}

export async function disableDnsVpn(): Promise<boolean> {
  if (!AppBlocker) return false;
  return await AppBlocker.disableDnsVpn();
}

export async function clearDeviceOwner(): Promise<{ success: boolean; message: string }> {
  if (!AppBlocker) return { success: false, message: 'Available on Android devices.' };
  return await AppBlocker.clearDeviceOwner();
}

export async function commitNativePlan(
  plan: Partial<CommitmentPlan> & {
    isLocked: boolean;
    durationDays: number;
    rules: Record<string, number>;
  }
): Promise<{ success: boolean; message: string }> {
  if (!AppBlocker) {
    return { success: true, message: plan.isLocked ? 'Plan locked (preview mode).' : 'Plan saved.' };
  }
  return await AppBlocker.commitPlan(JSON.stringify(plan));
}

export async function getNativeSnapshot(): Promise<NativeSnapshot | null> {
  if (!AppBlocker) return null;
  try {
    const raw = await AppBlocker.getNativeSnapshot();
    const parsed = JSON.parse(raw);
    return {
      logicalDayKey: parsed.logicalDayKey || '',
      clockTampered: Boolean(parsed.clockTampered),
      totalXp: Number(parsed.totalXp || 0),
      cleanStreakDays: Number(parsed.cleanStreakDays || 0),
      bestStreakDays: Number(parsed.bestStreakDays || 0),
      blockedAttemptsToday: Number(parsed.blockedAttemptsToday || 0),
      blockedAttemptsTotal: Number(parsed.blockedAttemptsTotal || 0),
      tamperEventsToday: Number(parsed.tamperEventsToday || 0),
      xpHistory: Array.isArray(parsed.xpHistory) ? parsed.xpHistory : [],
      usageSecondsToday: parsed.usageSecondsToday || {},
      plan: parsed.plan && parsed.plan.planId ? parsed.plan : null,
      activeFocusSession: parsed.activeFocusSession || null,
    };
  } catch {
    return null;
  }
}

export async function startNativeFocusSession(
  durationMinutes: number,
  strict: boolean
): Promise<{ sessionId: string; strict: boolean; targetDurationSeconds: number } | null> {
  if (!AppBlocker) return null;
  return await AppBlocker.startFocusSession(durationMinutes, strict);
}

export async function endNativeFocusSessionEarly(): Promise<{ success: boolean; message: string }> {
  if (!AppBlocker) return { success: true, message: 'Session ended.' };
  return await AppBlocker.endFocusSessionEarly();
}

export async function awardNativeHabitXp(habitId: string, habitName: string): Promise<number> {
  if (!AppBlocker) return 30;
  return await AppBlocker.awardHabitXp(habitId, habitName);
}

export async function setNativeThemePreference(mode: 'system' | 'light' | 'dark'): Promise<void> {
  if (!AppBlocker) return;
  await AppBlocker.setThemePreference(mode);
}

export async function startNativeBlockingService(): Promise<void> {
  if (!AppBlocker) return;
  await AppBlocker.startBlockingService();
}

export async function getInstalledApps(): Promise<InstalledApp[]> {
  if (!AppBlocker) return [];
  try {
    return await AppBlocker.getInstalledApps();
  } catch {
    return [];
  }
}

// ─── Usage Tracker ─────────────────────────────────────────────────────

export async function getTodayUsage(): Promise<AppUsageRow[]> {
  if (!UsageTracker) return [];
  try {
    return await UsageTracker.getTodayUsage();
  } catch {
    return [];
  }
}

export async function getWeeklySocialUsage(): Promise<WeeklySocialDay[]> {
  if (!UsageTracker) return [];
  try {
    return await UsageTracker.getWeeklySocialUsage();
  } catch {
    return [];
  }
}

// ─── In-App Self-Updater ───────────────────────────────────────────────

export async function getCurrentAppVersion(): Promise<{ versionName: string; versionCode: number }> {
  if (!AppUpdater) return { versionName: '2.0.0', versionCode: 2 };
  try {
    return await AppUpdater.getCurrentVersion();
  } catch {
    return { versionName: '2.0.0', versionCode: 2 };
  }
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (!AppUpdater) {
    return {
      checked: false,
      updateAvailable: false,
      currentVersion: '2.0.0',
      statusMessage: 'In-app updates are available on Android devices.',
    };
  }
  return await AppUpdater.checkForUpdates();
}

export async function openInstallUnknownAppsSettings(): Promise<boolean> {
  if (!AppUpdater) return false;
  return await AppUpdater.openInstallUnknownAppsSettings();
}

export async function downloadAndInstallUpdate(): Promise<{
  success: boolean;
  needsInstallPermission: boolean;
  message: string;
}> {
  if (!AppUpdater) {
    return {
      success: false,
      needsInstallPermission: false,
      message: 'In-app updates are available on Android devices.',
    };
  }
  return await AppUpdater.downloadAndInstallUpdate();
}

export function subscribeUpdateProgress(
  listener: (progress: UpdateDownloadProgress) => void
): () => void {
  if (!AppUpdater) return () => {};
  const emitter = new NativeEventEmitter(AppUpdater);
  const sub = emitter.addListener('UpdateDownloadProgress', listener);
  return () => sub.remove();
}

// ─── Student Alarms, Study Presence Check-In & Routines ────────────────

export async function getStudentAlarms(): Promise<StudentAlarm[]> {
  if (!StudentAlarmNative) return [];
  try {
    const raw = await StudentAlarmNative.getAlarms();
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function saveStudentAlarm(alarm: StudentAlarm): Promise<boolean> {
  if (!StudentAlarmNative) return true;
  return await StudentAlarmNative.saveAlarm(JSON.stringify(alarm));
}

export async function deleteStudentAlarm(alarmId: string): Promise<boolean> {
  if (!StudentAlarmNative) return true;
  return await StudentAlarmNative.deleteAlarm(alarmId);
}

export async function triggerTestAlarmNow(alarmId: string): Promise<boolean> {
  if (!StudentAlarmNative) return false;
  return await StudentAlarmNative.triggerAlarmNow(alarmId);
}

export async function getRingingAlarmState(): Promise<RingingAlarmState | null> {
  if (!StudentAlarmNative) return null;
  try {
    const raw = await StudentAlarmNative.getRingingState();
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function verifyStudyCaptcha(input: string): Promise<boolean> {
  if (!StudentAlarmNative) return true;
  return await StudentAlarmNative.verifyStudyCaptcha(input);
}

export async function verifyTypingMission(input: string): Promise<boolean> {
  if (!StudentAlarmNative) return true;
  return await StudentAlarmNative.verifyTypingMission(input);
}

export async function verifyQrMission(scannedValue: string): Promise<boolean> {
  if (!StudentAlarmNative) return true;
  return await StudentAlarmNative.verifyQrMission(scannedValue);
}

export async function getNativeMathQuestion(forceBackupHard: boolean = false): Promise<NativeMathQuestion> {
  if (!StudentAlarmNative) {
    return { active: false, solved: 0, total: 3, question: '', isBackup: forceBackupHard };
  }
  const raw = await StudentAlarmNative.getCurrentMathQuestion(forceBackupHard);
  return JSON.parse(raw);
}

export async function submitNativeMathAnswer(answer: number): Promise<NativeMathResult> {
  if (!StudentAlarmNative) return { correct: true, completed: true };
  const raw = await StudentAlarmNative.submitMathAnswer(answer);
  return JSON.parse(raw);
}

export async function configureStudyPing(intervalMinutes: number): Promise<boolean> {
  if (!StudentAlarmNative) return true;
  return await StudentAlarmNative.configureStudyPing(intervalMinutes);
}

export async function triggerTestStudyPing(): Promise<string> {
  if (!StudentAlarmNative) return '';
  return await StudentAlarmNative.triggerTestStudyPing();
}

export async function getStudentRoutines(): Promise<StudentRoutines> {
  if (!StudentAlarmNative) {
    return {
      bedtimeEnabled: false,
      bedtimeStartMin: 23 * 60,
      bedtimeEndMin: 6 * 60 + 30,
      morningLockEnabled: false,
      bedtimeActiveNow: false,
      morningLockActiveNow: false,
    };
  }
  return await StudentAlarmNative.getRoutines();
}

export async function saveStudentRoutines(
  bedtimeEnabled: boolean,
  bedtimeStartMin: number,
  bedtimeEndMin: number,
  morningLockEnabled: boolean
): Promise<{ success: boolean; message: string }> {
  if (!StudentAlarmNative) return { success: true, message: 'Routines saved.' };
  return await StudentAlarmNative.saveRoutines(
    bedtimeEnabled,
    bedtimeStartMin,
    bedtimeEndMin,
    morningLockEnabled
  );
}
