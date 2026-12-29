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
  getAutoUpdateStatus,
  getDailyAppUsage,
  getInstalledApps,
  getNativeSnapshot,
  getRingingAlarmState,
  getStudentAlarms,
  getStudentRoutines,
  getStudyPingStatus,
  getWeeklyUsageTotals,
  isAndroidNative,
  startBlockingService,
  triggerAutoUpdateCheckAndInstall,
} from '@/native/FocusNative';

interface AppState {
  snapshot: NativeSnapshot;
  permissions: PermissionStatus;
  canScheduleExactAlarms: boolean;
  installedApps: InstalledAppInfo[];
  dailyUsage: DailyAppUsage[];
  weeklyUsage: Array<{ date: string; minutes: number }>;
  updateInfo: UpdateCheckResult | null;
  autoUpdateStatus: AutoUpdateStatus;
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
  themeMode: 'system' | 'light' | 'dark';
  hydrating: boolean;
  lastHydratedAt: number;

  // Actions
  hydrateFromNative: () => Promise<void>;
  refreshPermissions: () => Promise<PermissionStatus>;
  refreshAlarmsAndStudentState: () => Promise<void>;
  loadInstalledApps: () => Promise<void>;
  checkUpdates: (silent?: boolean) => Promise<UpdateCheckResult | null>;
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
      dailyUsage: [],
      weeklyUsage: [],
      updateInfo: null,
      autoUpdateStatus: INITIAL_AUTO_UPDATE,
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
      themeMode: 'system',
      hydrating: false,
      lastHydratedAt: 0,

      hydrateFromNative: async () => {
        set({ hydrating: true });
        try {
          const [perms, snap, daily, weekly, alarms, ringing, ping, routines, exactOk, autoUpd] =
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

          set((state) => ({
            permissions: perms,
            canScheduleExactAlarms: exactOk,
            snapshot: isAndroidNative ? snap : { ...state.snapshot, ...snap, plan: state.snapshot.plan },
            dailyUsage: daily,
            weeklyUsage: weekly,
            alarms,
            ringingAlarm: ringing,
            studyPing: ping,
            routines,
            autoUpdateStatus: autoUpd,
            lastHydratedAt: Date.now(),
          }));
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

      refreshAlarmsAndStudentState: async () => {
        const [alarms, ringing, ping, routines] = await Promise.all([
          getStudentAlarms(),
          getRingingAlarmState(),
          getStudyPingStatus(),
          getStudentRoutines(),
        ]);
        set({ alarms, ringingAlarm: ringing, studyPing: ping, routines });
      },

      loadInstalledApps: async () => {
        if (get().installedApps.length > 0) return;
        const apps = await getInstalledApps();
        apps.sort((a, b) => {
          if (a.isSocial !== b.isSocial) return a.isSocial ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        set({ installedApps: apps });
      },

      checkUpdates: async () => {
        try {
          const [res, autoUpd] = await Promise.all([
            checkForAppUpdates(),
            getAutoUpdateStatus(),
          ]);
          set({ updateInfo: res, autoUpdateStatus: autoUpd });
          return res;
        } catch {
          return null;
        }
      },

      runBackgroundAutoUpdateCheck: async () => {
        try {
          await checkAutoUpdateBackground();
          const autoUpd = await getAutoUpdateStatus();
          set({ autoUpdateStatus: autoUpd });
        } catch {
          // Ignore network errors silently
        }
      },

      runAutoUpdateCheck: async () => {
        const res = await triggerAutoUpdateCheckAndInstall();
        const autoUpd = await getAutoUpdateStatus();
        set({ autoUpdateStatus: autoUpd });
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
