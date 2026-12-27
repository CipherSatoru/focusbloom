import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CommitmentPlan,
  ExamGoal,
  Habit,
  InstalledApp,
  NativeSnapshot,
  PermissionStatus,
  RingingAlarmState,
  StudentAlarm,
  StudentRoutines,
  ThemeMode,
  UpdateCheckResult,
} from '@/types';
import {
  awardNativeHabitXp,
  checkForUpdates,
  checkPermissions,
  getInstalledApps,
  getNativeSnapshot,
  getRingingAlarmState,
  getStudentAlarms,
  getStudentRoutines,
} from '@/native/FocusNative';

const DEFAULT_HABITS: Habit[] = [
  {
    id: 'read-30',
    name: 'Read 30 minutes off-screen',
    note: 'Textbook, paper book, or notes without scrolling',
    completedDates: [],
  },
  {
    id: 'morning-review',
    name: 'Review today’s study plan',
    note: 'Pick the 2 most important topics before opening social apps',
    completedDates: [],
  },
  {
    id: 'phone-away-bed',
    name: 'Charge phone away from bed',
    note: 'Makes morning wake-up missions effortless',
    completedDates: [],
  },
];

interface AppStoreState {
  // User preferences & non-enforcement data persisted in AsyncStorage
  themeMode: ThemeMode;
  studyPingIntervalMin: number;
  strictFocusDefault: boolean;
  habits: Habit[];
  examGoals: ExamGoal[];
  onboardingDismissed: boolean;

  // Hydrated authoritative native state (NEVER treated as authoritative from JS storage)
  permissions: PermissionStatus;
  snapshot: NativeSnapshot;
  installedApps: InstalledApp[];
  alarms: StudentAlarm[];
  ringingAlarm: RingingAlarmState | null;
  routines: StudentRoutines;
  updateInfo: UpdateCheckResult | null;
  isHydrating: boolean;

  // Actions
  setThemeMode: (mode: ThemeMode) => void;
  setStudyPingIntervalMin: (minutes: number) => void;
  setStrictFocusDefault: (strict: boolean) => void;
  dismissOnboarding: () => void;
  hydrateFromNative: () => Promise<void>;
  refreshPermissions: () => Promise<PermissionStatus>;
  loadInstalledApps: () => Promise<void>;
  refreshAlarmsAndRoutines: () => Promise<void>;
  refreshRingingState: () => Promise<RingingAlarmState | null>;
  runUpdateCheck: () => Promise<UpdateCheckResult>;

  // Habits & Exam Countdowns
  addHabit: (name: string, note: string) => void;
  deleteHabit: (id: string) => void;
  toggleHabitToday: (id: string) => Promise<number>;
  addExamGoal: (title: string, targetDate: string, dailyMinutesGoal: number) => void;
  deleteExamGoal: (id: string) => void;
  setFallbackPlan: (plan: CommitmentPlan) => void;
}

const EMPTY_SNAPSHOT: NativeSnapshot = {
  logicalDayKey: new Date().toISOString().slice(0, 10),
  clockTampered: false,
  totalXp: 0,
  cleanStreakDays: 0,
  bestStreakDays: 0,
  blockedAttemptsToday: 0,
  blockedAttemptsTotal: 0,
  tamperEventsToday: 0,
  xpHistory: [],
  usageSecondsToday: {},
  plan: null,
  activeFocusSession: null,
};

const EMPTY_PERMS: PermissionStatus = {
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

const EMPTY_ROUTINES: StudentRoutines = {
  bedtimeEnabled: false,
  bedtimeStartMin: 23 * 60,
  bedtimeEndMin: 6 * 60 + 30,
  morningLockEnabled: false,
  bedtimeActiveNow: false,
  morningLockActiveNow: false,
};

export const useStore = create<AppStoreState>()(
  persist(
    (set, get) => ({
      themeMode: 'system',
      studyPingIntervalMin: 20,
      strictFocusDefault: true,
      habits: DEFAULT_HABITS,
      examGoals: [],
      onboardingDismissed: false,

      permissions: EMPTY_PERMS,
      snapshot: EMPTY_SNAPSHOT,
      installedApps: [],
      alarms: [],
      ringingAlarm: null,
      routines: EMPTY_ROUTINES,
      updateInfo: null,
      isHydrating: false,

      setThemeMode: (mode) => set({ themeMode: mode }),
      setStudyPingIntervalMin: (minutes) => set({ studyPingIntervalMin: minutes }),
      setStrictFocusDefault: (strict) => set({ strictFocusDefault: strict }),
      dismissOnboarding: () => set({ onboardingDismissed: true }),

      hydrateFromNative: async () => {
        set({ isHydrating: true });
        try {
          const [perms, snap, alarms, routines, ringing] = await Promise.all([
            checkPermissions(),
            getNativeSnapshot(),
            getStudentAlarms(),
            getStudentRoutines(),
            getRingingAlarmState(),
          ]);
          set((state) => ({
            permissions: perms,
            snapshot: snap ?? state.snapshot,
            alarms,
            routines,
            ringingAlarm: ringing,
            isHydrating: false,
          }));
        } catch {
          set({ isHydrating: false });
        }
      },

      refreshPermissions: async () => {
        const perms = await checkPermissions();
        set({ permissions: perms });
        return perms;
      },

      loadInstalledApps: async () => {
        const apps = await getInstalledApps();
        if (apps.length > 0) {
          apps.sort((a, b) => {
            if (a.isSocial !== b.isSocial) return a.isSocial ? -1 : 1;
            return a.name.localeCompare(b.name);
          });
          set({ installedApps: apps });
        }
      },

      refreshAlarmsAndRoutines: async () => {
        const [alarms, routines] = await Promise.all([getStudentAlarms(), getStudentRoutines()]);
        set({ alarms, routines });
      },

      refreshRingingState: async () => {
        const ringing = await getRingingAlarmState();
        set({ ringingAlarm: ringing });
        return ringing;
      },

      runUpdateCheck: async () => {
        const info = await checkForUpdates();
        set({ updateInfo: info });
        return info;
      },

      addHabit: (name, note) => {
        const cleanName = name.trim();
        if (!cleanName) return;
        const newHabit: Habit = {
          id: `habit-${Date.now()}`,
          name: cleanName,
          note: note.trim(),
          completedDates: [],
        };
        set((s) => ({ habits: [...s.habits, newHabit] }));
      },

      deleteHabit: (id) => {
        set((s) => ({ habits: s.habits.filter((h) => h.id !== id) }));
      },

      toggleHabitToday: async (id) => {
        const state = get();
        const dayKey = state.snapshot.logicalDayKey || new Date().toISOString().slice(0, 10);
        const habit = state.habits.find((h) => h.id === id);
        if (!habit) return 0;

        const alreadyDone = habit.completedDates.includes(dayKey);
        if (alreadyDone) {
          set((s) => ({
            habits: s.habits.map((h) =>
              h.id === id
                ? { ...h, completedDates: h.completedDates.filter((d) => d !== dayKey) }
                : h
            ),
          }));
          return 0;
        }

        // Complete habit -> ask native engine for anti-cheat idempotent XP
        const awarded = await awardNativeHabitXp(habit.id, habit.name);
        set((s) => ({
          habits: s.habits.map((h) =>
            h.id === id
              ? { ...h, completedDates: [...h.completedDates, dayKey] }
              : h
          ),
        }));
        const snap = await getNativeSnapshot();
        if (snap) set({ snapshot: snap });
        return awarded;
      },

      addExamGoal: (title, targetDate, dailyMinutesGoal) => {
        const clean = title.trim();
        if (!clean) return;
        const item: ExamGoal = {
          id: `exam-${Date.now()}`,
          title: clean,
          targetDate,
          dailyMinutesGoal: Math.max(15, dailyMinutesGoal),
        };
        set((s) => ({ examGoals: [...s.examGoals, item] }));
      },

      deleteExamGoal: (id) => {
        set((s) => ({ examGoals: s.examGoals.filter((e) => e.id !== id) }));
      },

      setFallbackPlan: (plan) => {
        set((s) => ({
          snapshot: { ...s.snapshot, plan },
        }));
      },
    }),
    {
      name: 'focusbloom-v2-ui-store',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        // Persist ONLY UI preferences, habits, and exam countdowns.
        // Active lock plans, usage quotas, focus locks, and XP ALWAYS hydrate from native BlockerEngine!
        themeMode: s.themeMode,
        studyPingIntervalMin: s.studyPingIntervalMin,
        strictFocusDefault: s.strictFocusDefault,
        habits: s.habits,
        examGoals: s.examGoals,
        onboardingDismissed: s.onboardingDismissed,
      }),
    }
  )
);
