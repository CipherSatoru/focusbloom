export type ThemeMode = 'system' | 'light' | 'dark';

export interface PermissionStatus {
  usageAccess: boolean;
  accessibility: boolean;
  overlay: boolean;
  notificationAccess: boolean;
  deviceAdmin: boolean;
  deviceOwner: boolean;
  batteryOptimizationExempt: boolean;
  postNotifications: boolean;
  vpnPrepared: boolean;
  vpnRunning: boolean;
  canInstallPackages: boolean;
  sdkInt: number;
}

export interface InstalledApp {
  packageName: string;
  name: string;
  icon: string | null;
  isSocial: boolean;
  groupId: string;
}

export interface CommitmentPlan {
  planId: string;
  name: string;
  isLocked: boolean;
  strictMode: boolean;
  blockAllSocial: boolean;
  freezeUpdatesWhileLocked: boolean;
  networkDnsShieldEnabled: boolean;
  createdAtUtcMs: number;
  durationDays: number;
  remainingCommitmentMs: number;
  anchoredTzOffsetMs: number;
  activeDaysOfWeek: number[]; // 1=Sun..7=Sat
  rules: Record<string, number>; // packageName -> dailyLimitSeconds (0 = blocked)
  customBlockedDomains: string[];
}

export interface ActiveFocusSession {
  sessionId: string;
  strict: boolean;
  targetDurationSeconds: number;
  remainingSeconds: number;
}

export interface XpHistoryItem {
  id: string;
  amount: number;
  label: string;
  date: string;
  timestamp: number;
}

export interface NativeSnapshot {
  logicalDayKey: string;
  clockTampered: boolean;
  totalXp: number;
  cleanStreakDays: number;
  bestStreakDays: number;
  blockedAttemptsToday: number;
  blockedAttemptsTotal: number;
  tamperEventsToday: number;
  xpHistory: XpHistoryItem[];
  usageSecondsToday: Record<string, number>;
  plan: CommitmentPlan | null;
  activeFocusSession: ActiveFocusSession | null;
}

export interface AppUsageRow {
  packageName: string;
  appName: string;
  category: 'social' | 'other';
  timeSpentMinutes: number;
  timeSpentSeconds: number;
  date: string;
}

export interface WeeklySocialDay {
  date: string;
  socialMinutes: number;
  totalMinutes: number;
}

export type AlarmMissionType = 'math' | 'typing' | 'qr';
export type MathDifficulty = 'easy' | 'medium' | 'hard';

export interface StudentAlarm {
  id: string;
  hour: number;
  minute: number;
  daysOfWeek: number[]; // 1=Sun..7=Sat; empty = one-time
  label: string;
  enabled: boolean;
  missionType: AlarmMissionType;
  mathDifficulty: MathDifficulty;
  mathCount: number;
  typingPhrase: string;
  qrTargetValue: string;
  qrTargetLabel: string;
  escalatingVolume: boolean;
  startVolumePercent: number;
}

export interface RingingAlarmState {
  alarmId: string;
  kind: 'wake_alarm' | 'study_ping';
  label: string;
  missionType: 'math' | 'typing' | 'qr' | 'captcha';
  mathDifficulty: MathDifficulty;
  mathCount: number;
  typingPhrase: string;
  qrTargetLabel: string;
  hasQrTarget: boolean;
  captchaCode: string;
  escalatingVolume: boolean;
  startVolumePercent: number;
  startedAtMs: number;
  graceEndElapsedMs: number;
  isTest: boolean;
}

export interface NativeMathQuestion {
  active: boolean;
  solved: number;
  total: number;
  question: string;
  isBackup: boolean;
}

export interface NativeMathResult {
  correct: boolean;
  completed: boolean;
  solved?: number;
  total?: number;
  question?: string;
}

export interface StudentRoutines {
  bedtimeEnabled: boolean;
  bedtimeStartMin: number;
  bedtimeEndMin: number;
  morningLockEnabled: boolean;
  bedtimeActiveNow: boolean;
  morningLockActiveNow: boolean;
}

export interface Habit {
  id: string;
  name: string;
  note: string;
  completedDates: string[]; // logical day keys
}

export interface ExamGoal {
  id: string;
  title: string;
  targetDate: string; // YYYY-MM-DD
  dailyMinutesGoal: number;
}

export interface UpdateCheckResult {
  checked: boolean;
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion?: string;
  apkSizeBytes?: number;
  releaseNotes?: string;
  hasChecksum?: boolean;
  blockedByFreeze?: boolean;
  canInstallPackages?: boolean;
  statusMessage: string;
}

export interface UpdateDownloadProgress {
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: 'downloading' | 'verifying' | 'installing';
}
