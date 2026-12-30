import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AutoUpdateStatus,
  CommitmentPlan,
  DailyAppUsage,
  ExamCountdown,
  Habit,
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
import {
  EMPTY_ROUTINES,
  EMPTY_SNAPSHOT,
  EMPTY_STUDY_PING,
  awardHabitXp,
  checkAutoUpdateBackground,
  checkCanScheduleExactAlarms,
  checkForAppUpdates,
  checkPermissions,
  claimDailyQuestXp,
  getActiveDownloadStatus,
  getAutoUpdateStatus,
  getDailyAppUsage,
  getInstalledApps,
  getNativeSnapshot,
  getRingingAlarmState,
  getStudentAlarms,
  getStudentRoutines,
  getStudyPingStatus,
  getUpdateExpiryStatus,
  getWeeklyUsageTotals,
  isAndroidNative,
  startBlockingService,
  triggerAutoUpdateCheckAndInstall,
} from '@/native/FocusNative';

export function hasAllCoreProtections(perms: PermissionStatus): boolean {
  return Boolean(
    perms.deviceAdmin &&
      perms.usageAccess &&
      perms.overlay &&
      perms.accessibility &&
      perms.batteryOptimizationExempt
  );
}

export function countMissingCoreProtections(perms: PermissionStatus): number {
  let missing = 0;
  if (!perms.deviceAdmin) missing++;
  if (!perms.usageAccess) missing++;
  if (!perms.overlay) missing++;
  if (!perms.accessibility) missing++;
  if (!perms.batteryOptimizationExempt) missing++;
  return missing;
}

interface AppState {
  snapshot: NativeSnapshot;
  permissions: PermissionStatus;
  canScheduleExactAlarms: boolean;
  installedApps: InstalledAppInfo[];
  lastInstalledAppsVersion: number;
  dailyUsage: DailyAppUsage[];
  weeklyUsage: Array<{ date: string; minutes: number }>;
  updateInfo: UpdateCheckResult | null;
  updateExpiry: UpdateExpiryStatus | null;
  autoUpdateStatus: AutoUpdateStatus;
  updateDownload: UpdateDownloadProgress | null;
  alarms: WakeAlarm[];
  ringingAlarm: RingingAlarmState | null;
  studyPing: StudyPingConfig;
  routines: StudentRoutines;
  habits: Habit[];
  examCountdowns: ExamCountdown[];
  onboardingSeen: boolean;
  drawerOpen: boolean;
  guideModalOpen: boolean;
  restrictedGuideOpen: boolean;
  setupWizardOpen: boolean;
  setupWizardReason: string | null;
  themeMode: 'system' | 'light' | 'dark';
  hydrating: boolean;
  lastHydratedAt: number;
  lastSilentUpdateCheckMs: number;

  // Actions
  hydrateFromNative: () => Promise<void>;
  refreshPermissions: () => Promise<PermissionStatus>;
  refreshUpdateExpiry: () => Promise<UpdateExpiryStatus | null>;
  refreshAlarmsAndStudentState: () => Promise<void>;
  loadInstalledApps: (force?: boolean) => Promise<void>;
  checkUpdates: (silent?: boolean) => Promise<UpdateCheckResult | null>;
  setUpdateDownload: (progress: UpdateDownloadProgress | null) => void;
  syncActiveDownloadStatus: () => Promise<UpdateDownloadProgress | null>;
  runBackgroundAutoUpdateCheck: () => Promise<void>;
  runAutoUpdateCheck: () => Promise<{ prompted: boolean; needsInstallPermission: boolean; readyVersionName: string }>;
  addHabit: (name: string) => void;
  deleteHabit: (id: string) => void;
  toggleHabitToday: (id: string) => Promise<number>;
  claimQuest: (questId: string, label: string, amount: number) => Promise<number>;
  addExamCountdown: (title: string, dateIso: string) => void;
  deleteExamCountdown: (id: string) => void;
  setFallbackPlan: (plan: CommitmentPlan | null) => void;
  setOnboardingSeen: (seen: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setGuideModalOpen: (open: boolean) => void;
  setRestrictedGuideOpen: (open: boolean) => void;
  openSetupWizard: (reason?: string | null) => void;
  closeSetupWizard: () => void;
  setThemeMode: (mode: 'system' | 'light' | 'dark') => void;
}

const DEFAULT_HABITS: Habit[] = [
  { id: 'h-morning-study', name: 'First 30 minutes phone-free', completedDates: [] },
  { id: 'h-deep-work', name: 'Complete one focused study block', completedDates: [] },
  { id: 'h-night-winddown', name: 'Put phone away before bed', completedDates: [] },
];

const INITIAL_PERMISSIONS: PermissionStatus = {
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

const INITIAL_AUTO_UPDATE: AutoUpdateStatus = {
  autoUpdateEnabled: true,
  hasReadyApk: false,
  readyVersionName: '',
  readyVersionCode: 0,
};

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      snapshot: EMPTY_SNAPSHOT,
      permissions: INITIAL_PERMISSIONS,
      canScheduleExactAlarms: true,
      installedApps: [],
      lastInstalledAppsVersion: 0,
      dailyUsage: [],
      weeklyUsage: [],
      updateInfo: null,
      updateExpiry: null,
      autoUpdateStatus: INITIAL_AUTO_UPDATE,
      updateDownload: null,
      alarms: [],
      ringingAlarm: null,
      studyPing: EMPTY_STUDY_PING,
      routines: EMPTY_ROUTINES,
      habits: DEFAULT_HABITS,
      examCountdowns: [],
      onboardingSeen: false,
      drawerOpen: false,
      guideModalOpen: false,
      restrictedGuideOpen: false,
      setupWizardOpen: false,
      setupWizardReason: null,
      themeMode: 'system',
      hydrating: false,
      lastHydratedAt: 0,
      lastSilentUpdateCheckMs: 0,

      hydrateFromNative: async () => {
        set({ hydrating: true });
        try {
          const [perms, snap, daily, weekly, alarms, ringing, ping, routines, exactOk, autoUpd, expiry, activeDl] =
            await Promise.all([
              checkPermissions(),
              getNativeSnapshot(),
              getDailyAppUsage(),
              getWeeklyUsageTotals(),
              getStudentAlarms(),
              getRingingAlarmState(),
              getStudyPingStatus(),
              getStudentRoutines(),
              checkCanScheduleExactAlarms(),
              getAutoUpdateStatus(),
              getUpdateExpiryStatus(),
              getActiveDownloadStatus(),
            ]);

          if (
            isAndroidNative &&
            (snap.plan?.isLocked ||
              snap.plan?.blockAllSocial ||
              (snap.plan && Object.keys(snap.plan.rules || {}).length > 0) ||
              snap.activeFocusSession)
          ) {
            startBlockingService().catch(() => {});
          }

          const prevAppsVer = get().lastInstalledAppsVersion;
          const nextAppsVer = snap.installedAppsVersion ?? prevAppsVer;

          set((state) => ({
            permissions: perms,
            canScheduleExactAlarms: exactOk,
            snapshot: isAndroidNative ? snap : { ...state.snapshot, ...snap, plan: state.snapshot.plan },
            lastInstalledAppsVersion: nextAppsVer,
            dailyUsage: daily,
            weeklyUsage: weekly,
            alarms,
            ringingAlarm: ringing,
            studyPing: ping,
            routines,
            autoUpdateStatus: autoUpd,
            updateExpiry: expiry,
            updateDownload:
              activeDl && (activeDl.active || activeDl.stage === 'error')
                ? activeDl
                : state.updateDownload?.active
                  ? activeDl
                  : state.updateDownload,
            lastHydratedAt: Date.now(),
          }));

          // Automatically refresh installed apps whenever an app was installed or uninstalled!
          if (prevAppsVer > 0 && nextAppsVer !== prevAppsVer) {
            get().loadInstalledApps(true).catch(() => {});
          }
        } finally {
          set({ hydrating: false });
        }
      },

      refreshPermissions: async () => {
        const [perms, exactOk] = await Promise.all([
          checkPermissions(),
          checkCanScheduleExactAlarms(),
        ]);
        set({ permissions: perms, canScheduleExactAlarms: exactOk });
        return perms;
      },

      refreshUpdateExpiry: async () => {
        try {
          const expiry = await getUpdateExpiryStatus();
          set({ updateExpiry: expiry });
          return expiry;
        } catch {
          return null;
        }
      },

      refreshAlarmsAndStudentState: async () => {
        const [alarms, ringing, ping, routines] = await Promise.all([
          getStudentAlarms(),
          getRingingAlarmState(),
          getStudyPingStatus(),
          getStudentRoutines(),
        ]);
        set({ alarms, ringingAlarm: ringing, studyPing: ping, routines });
      },

      loadInstalledApps: async (force = false) => {
        if (!force && get().installedApps.length > 0) return;
        const apps = await getInstalledApps();
        apps.sort((a, b) => {
          if (a.isSocial !== b.isSocial) return a.isSocial ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        set({ installedApps: apps });
      },

      checkUpdates: async (silent = false) => {
        const now = Date.now();
        if (silent && now - get().lastSilentUpdateCheckMs < 60 * 60 * 1000) {
          return get().updateInfo;
        }
        try {
          const [res, autoUpd, expiry] = await Promise.all([
            checkForAppUpdates(),
            getAutoUpdateStatus(),
            getUpdateExpiryStatus(),
          ]);
          set({
            updateInfo: res,
            autoUpdateStatus: autoUpd,
            updateExpiry: expiry,
            ...(silent ? { lastSilentUpdateCheckMs: now } : {}),
          });
          return res;
        } catch {
          return null;
        }
      },

      setUpdateDownload: (progress) => {
        set({ updateDownload: progress });
        if (progress && (progress.stage === 'ready' || progress.stage === 'installing')) {
          getAutoUpdateStatus()
            .then((autoUpd) => set({ autoUpdateStatus: autoUpd }))
            .catch(() => {});
        }
      },

      syncActiveDownloadStatus: async () => {
        try {
          const [status, autoUpd] = await Promise.all([
            getActiveDownloadStatus(),
            getAutoUpdateStatus(),
          ]);
          set({
            autoUpdateStatus: autoUpd,
            updateDownload:
              status && status.stage !== 'idle'
                ? status
                : null,
          });
          return status;
        } catch {
          return null;
        }
      },

      runBackgroundAutoUpdateCheck: async () => {
        try {
          await checkAutoUpdateBackground();
          const [autoUpd, expiry] = await Promise.all([
            getAutoUpdateStatus(),
            getUpdateExpiryStatus(),
          ]);
          set({ autoUpdateStatus: autoUpd, updateExpiry: expiry });
        } catch {
          // Ignore network errors silently
        }
      },

      runAutoUpdateCheck: async () => {
        const res = await triggerAutoUpdateCheckAndInstall();
        const [autoUpd, expiry] = await Promise.all([
          getAutoUpdateStatus(),
          getUpdateExpiryStatus(),
        ]);
        set({ autoUpdateStatus: autoUpd, updateExpiry: expiry });
        return res;
      },

      addHabit: (name: string) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        set((state) => ({
          habits: [
            ...state.habits,
            { id: `h-${Date.now()}`, name: trimmed, completedDates: [] },
          ],
        }));
      },

      deleteHabit: (id: string) => {
        set((state) => ({
          habits: state.habits.filter((h) => h.id !== id),
        }));
      },

      toggleHabitToday: async (id: string) => {
        const state = get();
        const today = state.snapshot.logicalDayKey || new Date().toISOString().slice(0, 10);
        const target = state.habits.find((h) => h.id === id);
        if (!target) return 0;

        const alreadyDone = target.completedDates.includes(today);
        const updatedHabits = state.habits.map((h) => {
          if (h.id !== id) return h;
          return {
            ...h,
            completedDates: alreadyDone
              ? h.completedDates.filter((d) => d !== today)
              : [...h.completedDates, today],
          };
        });
        set({ habits: updatedHabits });

        if (!alreadyDone) {
          const awarded = await awardHabitXp(target.id, target.name);
          if (awarded > 0) {
            await get().hydrateFromNative();
          }
          return awarded;
        }
        return 0;
      },

      claimQuest: async (questId: string, label: string, amount: number) => {
        const awarded = await claimDailyQuestXp(questId, label, amount);
        if (awarded > 0) {
          await get().hydrateFromNative();
        }
        return awarded;
      },

      addExamCountdown: (title: string, dateIso: string) => {
        const cleanTitle = title.trim();
        if (!cleanTitle || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
        set((state) => ({
          examCountdowns: [
            ...state.examCountdowns,
            { id: `exam-${Date.now()}`, title: cleanTitle, dateIso },
          ].sort((a, b) => a.dateIso.localeCompare(b.dateIso)),
        }));
      },

      deleteExamCountdown: (id: string) => {
        set((state) => ({
          examCountdowns: state.examCountdowns.filter((e) => e.id !== id),
        }));
      },

      setFallbackPlan: (plan) => {
        set((state) => ({
          snapshot: { ...state.snapshot, plan },
        }));
      },

      setOnboardingSeen: (seen: boolean) => set({ onboardingSeen: seen }),
      setDrawerOpen: (open: boolean) => set({ drawerOpen: open }),
      setGuideModalOpen: (open: boolean) => set({ guideModalOpen: open }),
      setRestrictedGuideOpen: (open: boolean) => set({ restrictedGuideOpen: open }),
      openSetupWizard: (reason = null) =>
        set({ setupWizardOpen: true, setupWizardReason: reason ?? null }),
      closeSetupWizard: () =>
        set({ setupWizardOpen: false, setupWizardReason: null }),
      setThemeMode: (mode: 'system' | 'light' | 'dark') => set({ themeMode: mode }),
    }),
    {
      name: 'focusbloom-ui-store-v3',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        habits: state.habits,
        examCountdowns: state.examCountdowns,
        onboardingSeen: state.onboardingSeen,
        themeMode: state.themeMode,
      }),
    }
  )
);
