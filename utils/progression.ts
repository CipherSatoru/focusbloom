/**
 * Pure domain helpers for Focus Blossom:
 * - 10-Stage Botanical XP Progression & Streak Multipliers
 * - Built-in Social Media Catalog (mirrors native SocialCatalog.kt)
 * - Plain-English Commitment Summary & Monotonic Lock Validation
 * - Formatting helpers for allowances, exam countdowns, and alarm times
 */

export interface BotanicalStage {
  level: number;
  name: string;
  minXp: number;
  nextMinXp: number | null;
}

export const BOTANICAL_STAGES: BotanicalStage[] = [
  { level: 1, name: 'Seed', minXp: 0, nextMinXp: 250 },
  { level: 2, name: 'Sprout', minXp: 250, nextMinXp: 650 },
  { level: 3, name: 'Sapling', minXp: 650, nextMinXp: 1200 },
  { level: 4, name: 'Budding', minXp: 1200, nextMinXp: 2000 },
  { level: 5, name: 'Rooted', minXp: 2000, nextMinXp: 3200 },
  { level: 6, name: 'Blooming', minXp: 3200, nextMinXp: 4800 },
  { level: 7, name: 'Evergreen', minXp: 4800, nextMinXp: 7000 },
  { level: 8, name: 'Canopy', minXp: 7000, nextMinXp: 10000 },
  { level: 9, name: 'Ancient Oak', minXp: 10000, nextMinXp: 15000 },
  { level: 10, name: 'Still Forest', minXp: 15000, nextMinXp: null },
];

export interface RankProgress {
  stage: BotanicalStage;
  xpInLevel: number;
  xpNeededForNext: number;
  progressPercent: number;
}

export function getBotanicalRank(totalXp: number): RankProgress {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let stage = BOTANICAL_STAGES[0];
  for (const s of BOTANICAL_STAGES) {
    if (safeXp >= s.minXp) stage = s;
  }
  if (stage.nextMinXp === null) {
    return {
      stage,
      xpInLevel: safeXp - stage.minXp,
      xpNeededForNext: 0,
      progressPercent: 100,
    };
  }
  const span = stage.nextMinXp - stage.minXp;
  const inLevel = safeXp - stage.minXp;
  return {
    stage,
    xpInLevel: inLevel,
    xpNeededForNext: Math.max(0, stage.nextMinXp - safeXp),
    progressPercent: Math.min(100, Math.round((inLevel / span) * 100)),
  };
}

export function getStreakMultiplier(streakDays: number): number {
  const safe = Math.max(0, Math.floor(streakDays));
  if (safe <= 1) return 1.0;
  return Math.min(2.0, Number((1.0 + (safe - 1) * 0.1).toFixed(1)));
}

export interface DefaultSocialApp {
  groupId: string;
  packageName: string;
  name: string;
  shortCode: string;
  domains: string[];
}

export const DEFAULT_SOCIAL_APPS: DefaultSocialApp[] = [
  { groupId: 'instagram', packageName: 'com.instagram.android', name: 'Instagram', shortCode: 'IG', domains: ['instagram.com', 'threads.net'] },
  { groupId: 'tiktok', packageName: 'com.zhiliaoapp.musically', name: 'TikTok', shortCode: 'TT', domains: ['tiktok.com'] },
  { groupId: 'youtube', packageName: 'com.google.android.youtube', name: 'YouTube', shortCode: 'YT', domains: ['youtube.com', 'youtu.be'] },
  { groupId: 'twitter', packageName: 'com.twitter.android', name: 'X / Twitter', shortCode: 'X', domains: ['x.com', 'twitter.com'] },
  { groupId: 'facebook', packageName: 'com.facebook.katana', name: 'Facebook', shortCode: 'FB', domains: ['facebook.com', 'fb.com'] },
  { groupId: 'snapchat', packageName: 'com.snapchat.android', name: 'Snapchat', shortCode: 'SC', domains: ['snapchat.com'] },
  { groupId: 'reddit', packageName: 'com.reddit.frontpage', name: 'Reddit', shortCode: 'RD', domains: ['reddit.com'] },
  { groupId: 'pinterest', packageName: 'com.pinterest', name: 'Pinterest', shortCode: 'PI', domains: ['pinterest.com'] },
  { groupId: 'twitch', packageName: 'tv.twitch.android.app', name: 'Twitch', shortCode: 'TW', domains: ['twitch.tv'] },
  { groupId: 'bluesky', packageName: 'xyz.blueskyweb.app', name: 'Bluesky', shortCode: 'BS', domains: ['bsky.app'] },
];

export function formatMinutesLabel(minutes: number): string {
  if (minutes <= 0) return 'Blocked';
  if (minutes < 60) return `${minutes}m/day`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}m/day` : `${h}h/day`;
}

export function formatRemainingSeconds(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe === 0) return '0m';
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${secs}s`;
}

export function formatClockTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatAlarmTime(hour: number, minute: number): string {
  const h = ((hour % 24) + 24) % 24;
  const m = ((minute % 60) + 60) % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 === 0 ? 12 : h % 12;
  return `${displayH}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatMinutesOfDay(totalMinutes: number): string {
  const safe = ((totalMinutes % 1440) + 1440) % 1440;
  return formatAlarmTime(Math.floor(safe / 60), safe % 60);
}

export function formatDaysRemaining(remainingMs: number): string {
  if (remainingMs <= 0) return 'Unlocked';
  const totalHours = Math.ceil(remainingMs / 3_600_000);
  if (totalHours < 24) {
    return `${totalHours} hour${totalHours === 1 ? '' : 's'} left`;
  }
  const days = Math.ceil(remainingMs / 86_400_000);
  return `${days} day${days === 1 ? '' : 's'} left`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export function getDaysUntilDate(targetDateYmd: string, fromDate: Date = new Date()): number {
  const parts = targetDateYmd.split('-').map((p) => Number(p));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return 0;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const start = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  return Math.ceil((target.getTime() - start.getTime()) / 86_400_000);
}

export function buildPlainEnglishPlanSummary(params: {
  durationDays: number;
  blockAllSocial: boolean;
  rules: Record<string, number>;
  appNamesByPackage: Record<string, string>;
}): string {
  const { durationDays, blockAllSocial, rules, appNamesByPackage } = params;
  const limitedDescriptions: string[] = [];
  let blockedCount = 0;

  for (const [pkg, sec] of Object.entries(rules)) {
    const label =
      appNamesByPackage[pkg] ||
      DEFAULT_SOCIAL_APPS.find((a) => a.packageName === pkg)?.name ||
      pkg;
    if (sec > 0) {
      limitedDescriptions.push(`${label} (${Math.round(sec / 60)} min/day)`);
    } else {
      blockedCount++;
    }
  }

  const endDate = new Date(Date.now() + durationDays * 86_400_000);
  const endDateStr = endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const durationPhrase =
    durationDays === 1
      ? 'Today (24 hours)'
      : `For the next ${durationDays} days (until ${endDateStr})`;

  const allowancePart =
    limitedDescriptions.length > 0
      ? `${limitedDescriptions.join(', ')} allowed within daily limits`
      : 'no daily social media allowances';

  const blockPart = blockAllSocial
    ? 'all other social apps and web versions are completely blocked'
    : blockedCount > 0
      ? `${blockedCount} selected app${blockedCount === 1 ? ' is' : 's are'} completely blocked`
      : 'selected apps are governed strictly';

  return `${durationPhrase}, ${allowancePart}, and ${blockPart}. You can tighten rules anytime, but you cannot pause, loosen, or delete this plan until ${endDateStr}.`;
}

export function computeShieldLevel(perms: {
  usageAccess: boolean;
  accessibility: boolean;
  overlay: boolean;
  deviceAdmin: boolean;
  notificationAccess: boolean;
  batteryOptimizationExempt: boolean;
  deviceOwner: boolean;
}): {
  label: 'Setup Needed' | 'Basic' | 'Full' | 'Computer-Proof';
  essentialDone: number;
  essentialTotal: number;
  extraDone: number;
  extraTotal: number;
} {
  const essentialDone = [perms.usageAccess, perms.accessibility, perms.overlay].filter(Boolean).length;
  const extraDone = [perms.deviceAdmin, perms.notificationAccess, perms.batteryOptimizationExempt].filter(Boolean).length;

  let label: 'Setup Needed' | 'Basic' | 'Full' | 'Computer-Proof' = 'Setup Needed';
  if (perms.deviceOwner && essentialDone === 3) {
    label = 'Computer-Proof';
  } else if (essentialDone === 3 && extraDone >= 2) {
    label = 'Full';
  } else if (essentialDone === 3) {
    label = 'Basic';
  }
  return { label, essentialDone, essentialTotal: 3, extraDone, extraTotal: 3 };
}
