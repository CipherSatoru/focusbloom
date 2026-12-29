import type {
  AchievementBadge,
  DailyQuestItem,
  NativeSnapshot,
  PermissionStatus,
} from '@/types';

export interface BotanicalRank {
  stageIndex: number; // 0..9
  name: string;
  league: string;
  minXp: number;
  nextMinXp: number | null;
  progress: number; // 0..1
  xpToNext: number;
  level: number;
}

export const BOTANICAL_STAGES: Array<{ name: string; league: string; minXp: number }> = [
  { name: 'Seed', league: 'Starter', minXp: 0 },
  { name: 'Root', league: 'Starter', minXp: 250 },
  { name: 'Sprout', league: 'Bronze', minXp: 600 },
  { name: 'Seedling', league: 'Bronze', minXp: 1100 },
  { name: 'Stem', league: 'Silver', minXp: 1800 },
  { name: 'Bud', league: 'Silver', minXp: 2700 },
  { name: 'Blossom', league: 'Gold', minXp: 3800 },
  { name: 'Branch', league: 'Gold', minXp: 5200 },
  { name: 'Canopy', league: 'Emerald', minXp: 7000 },
  { name: 'Still Forest', league: 'Summit', minXp: 9500 },
];

export const DEFAULT_SOCIAL_APPS: Array<{
  packageName: string;
  name: string;
  groupId: string;
}> = [
  { packageName: 'com.instagram.android', name: 'Instagram', groupId: 'instagram' },
  { packageName: 'com.zhiliaoapp.musically', name: 'TikTok', groupId: 'tiktok' },
  { packageName: 'com.twitter.android', name: 'X / Twitter', groupId: 'twitter' },
  { packageName: 'com.facebook.katana', name: 'Facebook', groupId: 'facebook' },
  { packageName: 'com.snapchat.android', name: 'Snapchat', groupId: 'snapchat' },
  { packageName: 'com.reddit.frontpage', name: 'Reddit', groupId: 'reddit' },
  { packageName: 'com.google.android.youtube', name: 'YouTube', groupId: 'youtube' },
];

export function computeLevelFromXp(totalXp: number): {
  level: number;
  levelStartXp: number;
  nextLevelXp: number;
  levelProgress: number;
  xpIntoLevel: number;
  xpNeededForLevel: number;
} {
  const safeXp = Math.max(0, Math.floor(totalXp));
  // Smooth quadratic progression: Level 1 = 0, Level 2 = 120, Level 3 = 270, Level 4 = 450...
  let level = 1;
  let threshold = 0;
  let step = 120;
  while (level < 50 && safeXp >= threshold + step) {
    threshold += step;
    level += 1;
    step += 30;
  }
  const nextLevelXp = threshold + step;
  const xpIntoLevel = safeXp - threshold;
  const levelProgress = Math.max(0, Math.min(1, xpIntoLevel / step));
  return {
    level,
    levelStartXp: threshold,
    nextLevelXp,
    levelProgress,
    xpIntoLevel,
    xpNeededForLevel: step,
  };
}

export function getBotanicalRank(totalXp: number): BotanicalRank {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let idx = 0;
  for (let i = BOTANICAL_STAGES.length - 1; i >= 0; i--) {
    if (safeXp >= BOTANICAL_STAGES[i].minXp) {
      idx = i;
      break;
    }
  }
  const current = BOTANICAL_STAGES[idx];
  const next = idx + 1 < BOTANICAL_STAGES.length ? BOTANICAL_STAGES[idx + 1] : null;
  const progress = next
    ? Math.max(0, Math.min(1, (safeXp - current.minXp) / (next.minXp - current.minXp)))
    : 1;
  const xpToNext = next ? Math.max(0, next.minXp - safeXp) : 0;
  const lvl = computeLevelFromXp(safeXp);

  return {
    stageIndex: idx,
    name: current.name,
    league: current.league,
    minXp: current.minXp,
    nextMinXp: next ? next.minXp : null,
    progress,
    xpToNext,
    level: lvl.level,
  };
}

export function getStreakMultiplier(cleanStreakDays: number): number {
  const days = Math.max(0, cleanStreakDays);
  return Math.min(2.0, Number((1.0 + days * 0.1).toFixed(1)));
}

export function buildDailyQuests(
  snapshot: NativeSnapshot,
  permissions: PermissionStatus,
  habitsCompletedToday: number
): DailyQuestItem[] {
  const claimed = new Set(snapshot.claimedQuestIdsToday || []);
  const shieldReady = permissions.accessibility && permissions.usageAccess;
  const hasLockedPlan = Boolean(snapshot.plan?.isLocked && snapshot.plan.remainingCommitmentMs > 0);
  const focusSessionsToday = (snapshot.xpHistory || []).filter(
    (e) => e.date === snapshot.logicalDayKey && e.id.startsWith('focus:')
  ).length;
  const blocksToday = snapshot.blockedAttemptsToday || 0;

  return [
    {
      id: 'shield_active',
      title: 'Keep Shield Active',
      description: 'Have Focus Shield and Usage Access active today.',
      xpReward: 35,
      progress: shieldReady ? 1 : 0,
      target: 1,
      completed: shieldReady,
      claimed: claimed.has('shield_active'),
    },
    {
      id: 'focus_sprint',
      title: 'Complete a Focus Session',
      description: 'Finish at least one timed Study or Focus block today.',
      xpReward: 60,
      progress: Math.min(1, focusSessionsToday),
      target: 1,
      completed: focusSessionsToday >= 1,
      claimed: claimed.has('focus_sprint'),
    },
    {
      id: 'habit_builder',
      title: 'Check Off a Daily Habit',
      description: 'Complete at least one daily habit in Focus.',
      xpReward: 45,
      progress: Math.min(1, habitsCompletedToday),
      target: 1,
      completed: habitsCompletedToday >= 1,
      claimed: claimed.has('habit_builder'),
    },
    {
      id: 'commitment_keeper',
      title: 'Stay Locked In',
      description: 'Hold an active locked plan with zero tamper events today.',
      xpReward: 50,
      progress: hasLockedPlan && snapshot.tamperEventsToday === 0 ? 1 : 0,
      target: 1,
      completed: hasLockedPlan && snapshot.tamperEventsToday === 0,
      claimed: claimed.has('commitment_keeper'),
    },
    {
      id: 'impulse_resisted',
      title: 'Resist 3 Distractions',
      description: 'Let FocusBloom catch and stop 3 impulse opens today.',
      xpReward: 40,
      progress: Math.min(3, blocksToday),
      target: 3,
      completed: blocksToday >= 3,
      claimed: claimed.has('impulse_resisted'),
    },
  ];
}

export function buildAchievementBadges(
  snapshot: NativeSnapshot,
  permissions: PermissionStatus,
  alarmCount: number
): AchievementBadge[] {
  const streak = Math.max(snapshot.cleanStreakDays, snapshot.bestStreakDays);
  const totalBlocks = snapshot.blockedAttemptsTotal || 0;
  const totalXp = snapshot.totalXp || 0;
  const hasLockedPlan = Boolean(snapshot.plan?.isLocked && snapshot.plan.remainingCommitmentMs > 0);
  const focusCount = (snapshot.xpHistory || []).filter((e) => e.id.startsWith('focus:')).length;

  return [
    {
      id: 'first_lock',
      title: 'First Commitment',
      description: 'Lock your first strict focus plan.',
      tier: 'bronze',
      unlocked: hasLockedPlan || totalXp >= 100,
      progressLabel: hasLockedPlan ? 'Unlocked' : 'Lock a plan',
    },
    {
      id: 'shield_fortress',
      title: 'Fortress Shield',
      description: 'Enable Accessibility, Usage Access, Overlay & Uninstall Guard.',
      tier: 'silver',
      unlocked:
        permissions.accessibility &&
        permissions.usageAccess &&
        permissions.overlay &&
        permissions.deviceAdmin,
      progressLabel: `${
        [
          permissions.accessibility,
          permissions.usageAccess,
          permissions.overlay,
          permissions.deviceAdmin,
        ].filter(Boolean).length
      }/4 active`,
    },
    {
      id: 'week_warrior',
      title: '7-Day Streak',
      description: 'Keep 7 consecutive clean days without tampering.',
      tier: 'silver',
      unlocked: streak >= 7,
      progressLabel: `${Math.min(streak, 7)}/7 days`,
    },
    {
      id: 'iron_month',
      title: 'Iron Month',
      description: 'Reach a 30-day clean streak.',
      tier: 'gold',
      unlocked: streak >= 30,
      progressLabel: `${Math.min(streak, 30)}/30 days`,
    },
    {
      id: 'impulse_slayer',
      title: 'Impulse Slayer',
      description: 'Block 25 distraction attempts.',
      tier: 'bronze',
      unlocked: totalBlocks >= 25,
      progressLabel: `${Math.min(totalBlocks, 25)}/25 blocked`,
    },
    {
      id: 'deep_scholar',
      title: 'Deep Scholar',
      description: 'Complete 5 timed Focus sessions.',
      tier: 'silver',
      unlocked: focusCount >= 5,
      progressLabel: `${Math.min(focusCount, 5)}/5 sessions`,
    },
    {
      id: 'early_riser',
      title: 'Mission Waker',
      description: 'Set up an unstoppable Wake-Up Alarm mission.',
      tier: 'bronze',
      unlocked: alarmCount > 0,
      progressLabel: alarmCount > 0 ? 'Unlocked' : 'Add an alarm',
    },
    {
      id: 'xp_summit',
      title: 'Summit Scholar',
      description: 'Accumulate 5,000 total XP.',
      tier: 'emerald',
      unlocked: totalXp >= 5000,
      progressLabel: `${Math.min(totalXp, 5000)}/5,000 XP`,
    },
  ];
}

export function formatMinutesLabel(minutes: number): string {
  if (minutes <= 0) return 'Blocked';
  if (minutes < 60) return `${minutes}m/day`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h/day` : `${h}h ${m}m/day`;
}

export function formatDurationShort(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM === 0 ? `${h}h` : `${h}h ${remM}m`;
}

export function formatCountdownClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatDaysRemaining(remainingMs: number): string {
  if (remainingMs <= 0) return 'Unlocked';
  const totalMins = Math.ceil(remainingMs / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days >= 1) {
    return `${days}d ${hours}h left`;
  }
  if (hours >= 1) {
    return `${hours}h ${mins}m left`;
  }
  return `${Math.max(1, mins)}m left`;
}

export function computePlanProgress(durationDays: number, remainingCommitmentMs: number): {
  percent: number;
  elapsedDays: number;
  totalDays: number;
} {
  const totalDays = Math.max(1, durationDays);
  const totalMs = totalDays * 86_400_000;
  const clampedRem = Math.max(0, Math.min(totalMs, remainingCommitmentMs));
  const elapsedMs = totalMs - clampedRem;
  const percent = Math.max(0, Math.min(1, elapsedMs / totalMs));
  const elapsedDays = Math.floor(elapsedMs / 86_400_000);
  return { percent, elapsedDays, totalDays };
}

export function formatTime12h(hour: number, minute: number): string {
  const h24 = ((hour % 24) + 24) % 24;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

export function formatMinutesOfDay(totalMinutes: number): string {
  const m = ((totalMinutes % 1440) + 1440) % 1440;
  return formatTime12h(Math.floor(m / 60), m % 60);
}

export function daysUntilIsoDate(dateIso: string): number {
  const parts = dateIso.split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return 0;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.ceil((target.getTime() - today.getTime()) / 86_400_000);
}

export function computeShieldLevel(perms: PermissionStatus): {
  level: 'setup' | 'standard' | 'strict' | 'computer_proof';
  label: string;
  activeCount: number;
  totalCore: number;
} {
  const core = [
    perms.accessibility,
    perms.usageAccess,
    perms.overlay,
    perms.deviceAdmin,
    perms.batteryOptimizationExempt,
  ];
  const activeCount = core.filter(Boolean).length;

  if (perms.deviceOwner && perms.accessibility && perms.usageAccess) {
    return { level: 'computer_proof', label: 'Computer-Proof', activeCount, totalCore: 5 };
  }
  if (activeCount === 5) {
    return { level: 'strict', label: 'Strict Shield', activeCount, totalCore: 5 };
  }
  if (perms.accessibility && perms.usageAccess && perms.overlay) {
    return { level: 'standard', label: 'Active Shield', activeCount, totalCore: 5 };
  }
  return { level: 'setup', label: 'Setup Needed', activeCount, totalCore: 5 };
}

export function buildPlainEnglishPlanSummary(params: {
  durationDays: number;
  blockAllSocial: boolean;
  rules: Record<string, number>;
  appNamesByPackage: Record<string, string>;
}): string {
  const { durationDays, blockAllSocial, rules, appNamesByPackage } = params;
  const allowances: string[] = [];
  const fullBlocks: string[] = [];

  for (const [pkg, sec] of Object.entries(rules)) {
    const name = appNamesByPackage[pkg] || pkg.split('.').pop() || 'App';
    if (sec > 0) {
      allowances.push(`${name} (${Math.round(sec / 60)}m/day)`);
    } else {
      fullBlocks.push(name);
    }
  }

  const period =
    durationDays === 1
      ? 'today'
      : durationDays === 7
        ? 'the next 7 days'
        : durationDays === 30
          ? 'the next 30 days'
          : `the next ${durationDays} days`;

  if (blockAllSocial && allowances.length > 0) {
    return `For ${period}: allow ${allowances.join(', ')}, and block all other social media apps & sites.`;
  }
  if (blockAllSocial) {
    return `For ${period}: block all social media apps & websites completely.`;
  }
  if (allowances.length > 0 && fullBlocks.length > 0) {
    return `For ${period}: allow ${allowances.join(', ')} and block ${fullBlocks.join(', ')}. Other apps stay untouched.`;
  }
  if (allowances.length > 0) {
    return `For ${period}: limit ${allowances.join(', ')}. All other apps stay untouched.`;
  }
  if (fullBlocks.length > 0) {
    return `For ${period}: strictly block ${fullBlocks.join(', ')}. All other apps stay untouched.`;
  }
  return 'Pick the apps or websites you want to manage, then lock your commitment.';
}
