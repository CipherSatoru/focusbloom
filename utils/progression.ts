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
  { name: 'Root', league: 'Bronze', minXp: 520 },
  { name: 'Sprout', league: 'Bronze', minXp: 1400 },
  { name: 'Seedling', league: 'Silver', minXp: 3400 },
  { name: 'Stem', league: 'Silver', minXp: 7000 },
  { name: 'Bud', league: 'Gold', minXp: 13000 },
  { name: 'Blossom', league: 'Platinum', minXp: 23000 },
  { name: 'Branch', league: 'Emerald', minXp: 40000 },
  { name: 'Canopy', league: 'Diamond', minXp: 75000 },
  { name: 'Still Forest', league: 'Summit', minXp: 140000 },
];

export interface PenaltyTierInfo {
  severity: 'minor' | 'moderate' | 'severe' | 'critical';
  title: string;
  xpRange: string;
  trigger: string;
  extraEffect?: string;
}

export const PENALTY_TIERS: PenaltyTierInfo[] = [
  {
    severity: 'minor',
    title: 'Tier 1 · Impulse Slip',
    xpRange: '−20 XP',
    trigger: 'Opening blocked apps or social sites 3+ times in a day (first 2 are warnings).',
  },
  {
    severity: 'moderate',
    title: 'Tier 2 · Broken Focus / Snoozed Alarm',
    xpRange: '−65 to −75 XP',
    trigger: 'Quitting a Focus Session early (−65 XP), missing a Stay-Awake Check-In (−75 XP), or ignoring an alarm for 5 min (−75 XP auto-snooze).',
  },
  {
    severity: 'severe',
    title: 'Tier 3 · Decay / Abandoned Alarm',
    xpRange: '−120 to −240 XP',
    trigger: 'Ending a day without an active plan (−120 to −240 XP; Freeze Shield cuts decay 50%) or abandoning a ringing alarm through 30m of snoozes (−200 XP).',
    extraEffect: 'Resets clean streak to 0d',
  },
  {
    severity: 'critical',
    title: 'Tier 4 · Tamper Violation',
    xpRange: '−220 to −350 XP',
    trigger: 'Disabling shields (−220 XP), uninstall/reinstall bypass (−300 XP), or changing clock/timezone (−350 XP).',
    extraEffect: 'Resets streak to 0d · Confiscates 1 Gold Coin · Can demote Level',
  },
];

export const GOLD_COIN_EXCHANGE_COST = 3;

export const GOLD_COIN_SOURCES: Array<{ title: string; coins: string; detail: string }> = [
  {
    title: '45m+ Strict Focus Session',
    coins: '+1 Coin',
    detail: 'Complete a non-cancellable Strict Focus block of 45+ minutes (max 1/day).',
  },
  {
    title: 'All-Clear Daily Sweep (5/5)',
    coins: '+1 Coin',
    detail: 'Finish and claim all 5 Daily Quests in a single day (max 1/day).',
  },
  {
    title: 'Clean Streak Milestones',
    coins: '+1 / +2 Coins',
    detail: 'Every 3rd clean day earns +1 Coin; every 7-day milestone earns +2 Coins.',
  },
  {
    title: 'Every 5th Level & Long Plans',
    coins: '+2 to +5 Coins',
    detail: 'Lv.5/10/15… milestones earn +2 Coins once ever; 14d (+3) and 30d (+5) strict plans.',
  },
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

/**
 * Exact XP threshold required to reach a given level (1..50).
 * Matches native Kotlin `BlockerEngine.computeLevelForXp` bit-for-bit:
 * Step(L) = 220 + (L - 1) * 75 + (L - 1)^2 * 4
 */
export function getXpThresholdForLevel(targetLevel: number): number {
  const clamped = Math.max(1, Math.min(50, Math.floor(targetLevel)));
  let threshold = 0;
  for (let lvl = 1; lvl < clamped; lvl++) {
    const idx = lvl - 1;
    threshold += 220 + idx * 75 + idx * idx * 4;
  }
  return threshold;
}

export function computeLevelFromXp(totalXp: number): {
  level: number;
  levelStartXp: number;
  nextLevelXp: number;
  levelProgress: number;
  xpIntoLevel: number;
  xpNeededForLevel: number;
} {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  let threshold = 0;
  let step = 220;
  while (level < 50) {
    const idx = level - 1;
    step = 220 + idx * 75 + idx * idx * 4;
    if (safeXp < threshold + step) break;
    threshold += step;
    level += 1;
  }
  const currentIdx = level - 1;
  const currentStep = 220 + currentIdx * 75 + currentIdx * currentIdx * 4;
  const nextLevelXp = threshold + currentStep;
  const xpIntoLevel = safeXp - threshold;
  const levelProgress =
    level >= 50 ? 1 : Math.max(0, Math.min(1, xpIntoLevel / currentStep));
  return {
    level,
    levelStartXp: threshold,
    nextLevelXp,
    levelProgress,
    xpIntoLevel,
    xpNeededForLevel: currentStep,
  };
}

export function estimateFocusSessionXp(minutes: number, strict: boolean): number {
  const safeMins = Math.floor(minutes);
  if (safeMins < 5) return 0;
  const baseXp = 20 + safeMins * 2;
  const raw = strict ? Math.floor((baseXp * 135) / 100) : baseXp;
  return Math.min(450, raw);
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
  return Math.min(2.5, Number((1.0 + days * 0.1).toFixed(1)));
}

export interface DisciplineGradeResult {
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  label: string;
  tone: 'success' | 'primary' | 'warning' | 'danger';
}

export function computeDisciplineGrade(snapshot: NativeSnapshot): DisciplineGradeResult {
  const penaltiesToday = snapshot.penaltiesToday || 0;
  const xpLostToday = snapshot.xpLostToday || 0;
  const focusMins = snapshot.focusMinutesToday || 0;
  const isLocked = Boolean(snapshot.plan?.isLocked && snapshot.plan.remainingCommitmentMs > 0);

  if (snapshot.tamperEventsToday > 0 || penaltiesToday >= 3 || xpLostToday >= 200) {
    return { grade: 'D', label: 'Under Penalty', tone: 'danger' };
  }
  if (penaltiesToday >= 2 || xpLostToday >= 65) {
    return { grade: 'C', label: 'Slipping', tone: 'warning' };
  }
  if (penaltiesToday === 1) {
    return { grade: 'B', label: 'Watchful', tone: 'warning' };
  }
  if (
    (isLocked && snapshot.cleanStreakDays >= 7 && focusMins >= 25) ||
    (snapshot.cleanStreakDays >= 14 && isLocked)
  ) {
    return { grade: 'S', label: 'Apex Focus', tone: 'success' };
  }
  if (isLocked || snapshot.cleanStreakDays >= 3 || focusMins >= 25) {
    return { grade: 'A', label: 'Disciplined', tone: 'primary' };
  }
  return { grade: 'B', label: 'Building', tone: 'primary' };
}

export interface DemotionStatus {
  isBelowPeak: boolean;
  peakLevel: number;
  xpToReclaimPeak: number;
  atDemotionRisk: boolean;
  bufferXp: number;
  dropTargetLevel: number;
}

export function computeDemotionStatus(snapshot: NativeSnapshot): DemotionStatus {
  const safeXp = Math.max(0, Math.floor(snapshot.totalXp || 0));
  const levelInfo = computeLevelFromXp(safeXp);
  const peakLevel = Math.max(levelInfo.level, snapshot.peakLevel || levelInfo.level);
  const isBelowPeak = levelInfo.level < peakLevel;
  const xpToReclaimPeak = isBelowPeak
    ? Math.max(1, getXpThresholdForLevel(peakLevel) - safeXp)
    : 0;
  const atDemotionRisk = levelInfo.level > 1 && levelInfo.xpIntoLevel <= 80;

  return {
    isBelowPeak,
    peakLevel,
    xpToReclaimPeak,
    atDemotionRisk,
    bufferXp: levelInfo.xpIntoLevel,
    dropTargetLevel: Math.max(1, levelInfo.level - 1),
  };
}

export function buildDailyQuests(
  snapshot: NativeSnapshot,
  permissions: PermissionStatus,
  habitsCompletedToday: number
): DailyQuestItem[] {
  const claimed = new Set(snapshot.claimedQuestIdsToday || []);
  const shieldReady =
    permissions.accessibility &&
    permissions.usageAccess &&
    permissions.overlay &&
    permissions.deviceAdmin;
  const hasLockedPlan = Boolean(snapshot.plan?.isLocked && snapshot.plan.remainingCommitmentMs > 0);
  const focusSessionsToday = (snapshot.xpHistory || []).filter(
    (e) => e.date === snapshot.logicalDayKey && e.id.startsWith('focus:')
  ).length;
  const focusMinutesToday = snapshot.focusMinutesToday || 0;
  const cleanToday = (snapshot.penaltiesToday || 0) === 0 && snapshot.tamperEventsToday === 0;

  return [
    {
      id: 'shield_active',
      title: 'Fortress Active',
      description: 'Keep Accessibility, Usage Access, Overlay & Uninstall Guard active.',
      xpReward: 30,
      progress: shieldReady ? 1 : 0,
      target: 1,
      completed: shieldReady,
      claimed: claimed.has('shield_active'),
    },
    {
      id: 'focus_sprint',
      title: 'First Focus Block',
      description: 'Finish at least one timed Focus session (5+ min) today.',
      xpReward: 65,
      progress: Math.min(1, focusSessionsToday),
      target: 1,
      completed: focusSessionsToday >= 1,
      claimed: claimed.has('focus_sprint'),
    },
    {
      id: 'deep_study_45',
      title: 'Deep Study Sprint (45m)',
      description: 'Log 45+ total minutes of completed Focus sessions today.',
      xpReward: 95,
      progress: Math.min(45, focusMinutesToday),
      target: 45,
      completed: focusMinutesToday >= 45,
      claimed: claimed.has('deep_study_45'),
    },
    {
      id: 'commitment_keeper',
      title: 'Zero-Slip Commitment',
      description: 'Hold an active locked plan with zero penalties or tamper events today.',
      xpReward: 70,
      progress: hasLockedPlan && cleanToday ? 1 : 0,
      target: 1,
      completed: hasLockedPlan && cleanToday,
      claimed: claimed.has('commitment_keeper'),
    },
    {
      id: 'habit_builder',
      title: 'Check Off a Daily Habit',
      description: 'Complete at least one daily habit in Focus.',
      xpReward: 40,
      progress: Math.min(1, habitsCompletedToday),
      target: 1,
      completed: habitsCompletedToday >= 1,
      claimed: claimed.has('habit_builder'),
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
  const levelInfo = computeLevelFromXp(totalXp);
  const peakLevel = Math.max(levelInfo.level, snapshot.peakLevel || levelInfo.level);
  const hasLockedPlan = Boolean(snapshot.plan?.isLocked && snapshot.plan.remainingCommitmentMs > 0);
  const focusCount = (snapshot.xpHistory || []).filter((e) => e.id.startsWith('focus:')).length;
  const strictCount = snapshot.strictSessionsTotal || 0;
  const comebacks = snapshot.comebacksCompleted || 0;

  return [
    {
      id: 'first_lock',
      title: 'First Commitment',
      description: 'Lock your first strict focus plan.',
      tier: 'bronze',
      unlocked: hasLockedPlan || totalXp >= 220,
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
      description: 'Reach a 30-day clean streak (2.5x multiplier unlocked).',
      tier: 'gold',
      unlocked: streak >= 30,
      progressLabel: `${Math.min(streak, 30)}/30 days`,
    },
    {
      id: 'strict_master',
      title: 'Iron Will',
      description: 'Complete 10 Strict Mode Focus sessions without quitting.',
      tier: 'gold',
      unlocked: strictCount >= 10,
      progressLabel: `${Math.min(strictCount, 10)}/10 strict`,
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
      id: 'level_10_vet',
      title: 'Silver Veteran',
      description: 'Climb to Level 10 and defend your rank.',
      tier: 'silver',
      unlocked: peakLevel >= 10,
      progressLabel: `Lv.${Math.min(peakLevel, 10)}/10`,
    },
    {
      id: 'comeback_king',
      title: 'Rank Reclaimed',
      description: 'Recover from a level demotion and win your lost rank back.',
      tier: 'gold',
      unlocked: comebacks >= 1,
      progressLabel: comebacks >= 1 ? `${comebacks}x reclaimed` : 'Reclaim a lost level',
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
      id: 'impulse_slayer',
      title: 'Gatekeeper',
      description: 'Let FocusBloom block 25 distraction attempts.',
      tier: 'bronze',
      unlocked: totalBlocks >= 25,
      progressLabel: `${Math.min(totalBlocks, 25)}/25 blocked`,
    },
    {
      id: 'xp_summit',
      title: 'Gold Bud Scholar',
      description: 'Reach Gold League (13,000 total XP).',
      tier: 'emerald',
      unlocked: totalXp >= 13000,
      progressLabel: `${Math.min(totalXp, 13000).toLocaleString()}/13,000 XP`,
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
