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
  rules: Record<string, number>; // packageName -> dailyLimitSeconds (0 = fully blocked)
  customBlockedDomains: string[];
  mutedNotificationPackages?: string[];
}

export interface ActiveFocusSession {
  sessionId: string;
  strict: boolean;
  targetDurationSeconds: number;
  remainingSeconds: number;
}

export type PenaltySeverity = 'reward' | 'minor' | 'moderate' | 'severe' | 'critical';

export interface XpEvent {
  id: string;
  amount: number;
  label: string;
  date: string;
  timestamp: number;
  category?: 'reward' | 'penalty';
  severity?: PenaltySeverity;
}

export interface CoinEvent {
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
  peakXp?: number;
  peakLevel?: number;
  goldCoins?: number;
  goldCoinsEarnedTotal?: number;
  goldCoinsSpentTotal?: number;
  coinHistory?: CoinEvent[];
  bonusSecondsToday?: Record<string, number>;
  coinRedemptionsToday?: Record<string, number>;
  xpGainedToday?: number;
  xpLostToday?: number;
  xpLostTotal?: number;
  penaltiesToday?: number;
  penaltiesTotal?: number;
  focusMinutesToday?: number;
  strictSessionsToday?: number;
  strictSessionsTotal?: number;
  lastDemotionFromLevel?: number;
  lastDemotionToLevel?: number;
  lastDemotionAtMs?: number;
  comebacksCompleted?: number;
  cleanStreakDays: number;
  bestStreakDays: number;
  streakFreezeTokens: number;
  blockedAttemptsToday: number;
  blockedAttemptsTotal: number;
  tamperEventsToday: number;
  xpHistory: XpEvent[];
  claimedQuestIdsToday: string[];
  onlineDomainCount: number;
  onlineDomainLastSyncMs: number;
  onlineDomainSyncEnabled: boolean;
  onlineDomainSourceName: string;
  installedAppsVersion?: number;
  uninstalledGuardedPackages?: string[];
  usageSecondsToday: Record<string, number>;
  plan: CommitmentPlan | null;
  activeFocusSession: ActiveFocusSession | null;
}

export interface PermissionStatus {
  usageAccess: boolean;
  accessibility: boolean;
  accessibilityNeedsRebind?: boolean;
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

export interface InstalledAppInfo {
  packageName: string;
  name: string;
  icon: string | null;
  isSocial: boolean;
  groupId: string;
}

export interface DailyAppUsage {
  packageName: string;
  name: string;
  icon: string | null;
  seconds: number;
  minutes: number;
}

export interface Habit {
  id: string;
  name: string;
  completedDates: string[];
}

export interface ExamCountdown {
  id: string;
  title: string;
  dateIso: string; // YYYY-MM-DD
}

export type ThemeMode = 'system' | 'light' | 'dark';

export type AlarmMissionType = 'math' | 'typing' | 'qr' | 'captcha';
export type AlarmDifficulty = 'easy' | 'medium' | 'hard';

export interface WakeAlarm {
  id: string;
  label: string;
  hour: number;
  minute: number;
  daysOfWeek: number[]; // 1=Sun..7=Sat, empty = one-shot
  enabled: boolean;
  missionType: 'math' | 'typing' | 'qr';
  mathDifficulty: AlarmDifficulty;
  mathCount: number;
  typingPhrase: string;
  qrTargetValue: string;
  qrTargetLabel: string;
  escalatingVolume: boolean;
  startVolumePercent: number;
}

export interface RingingAlarmState {
  active?: boolean;
  alarmId: string;
  kind: 'wake_alarm' | 'study_ping';
  label: string;
  missionType: AlarmMissionType;
  mathDifficulty: AlarmDifficulty;
  mathCount: number;
  typingPhrase: string;
  qrTargetLabel: string;
  captchaCode: string;
  escalatingVolume: boolean;
  startVolumePercent: number;
  startedAtMs: number;
  graceEndElapsedMs: number;
  isTest: boolean;
}

export interface NativeMathQuestion {
  active: boolean;
  question: string;
  solved: number;
  total: number;
  isBackup: boolean;
}

export interface StudyPingConfig {
  enabled: boolean;
  intervalMinutes: number;
  activeChallengeCode: string;
  challengePending: boolean;
  challengeDeadlineMs: number;
  missedCount: number;
}

export interface StudentRoutines {
  bedtimeEnabled: boolean;
  bedtimeStartMin: number;
  bedtimeEndMin: number;
  morningLockEnabled: boolean;
  morningCompletedDayKey?: string;
  bedtimeActiveNow?: boolean;
  morningLockActiveNow?: boolean;
}

export interface UpdateCheckResult {
  checked: boolean;
  updateAvailable: boolean;
  isRollback?: boolean;
  mandatoryExpired?: boolean;
  daysUntilMandatory?: number;
  requiresManualDowngrade?: boolean;
  currentVersion: string;
  latestVersion: string;
  apkSizeBytes: number;
  releaseNotes: string;
  hasChecksum: boolean;
  frozenByPlan: boolean;
  canInstallNow: boolean;
  statusMessage: string;
}

export interface UpdateExpiryStatus {
  hasPendingUpdate: boolean;
  expired: boolean;
  isRollback: boolean;
  targetVersion: string;
  targetVersionCode: number;
  daysRemaining: number;
  msRemaining: number;
  currentVersion: string;
  currentVersionCode: number;
  canInstallNow: boolean;
}

export interface AutoUpdateStatus {
  autoUpdateEnabled: boolean;
  hasReadyApk: boolean;
  readyVersionName: string;
  readyVersionCode: number;
}

export interface UpdateDownloadProgress {
  active?: boolean;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: 'idle' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error' | string;
  versionName?: string;
  versionCode?: number;
  isRollback?: boolean;
  errorMessage?: string;
}

export interface DailyQuestItem {
  id: string;
  title: string;
  description: string;
  xpReward: number;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
}

export interface AchievementBadge {
  id: string;
  title: string;
  description: string;
  tier: 'bronze' | 'silver' | 'gold' | 'emerald';
  unlocked: boolean;
  progressLabel: string;
}
