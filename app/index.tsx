import React, { useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { BottomNav } from '@/components/BottomNav';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { AppAvatar } from '@/components/ui/AppAvatar';
import {
  ShieldIcon,
  SettingsIcon,
  LockIcon,
  SproutStageSvg,
  ClockIcon,
  BellIcon,
  DownloadIcon,
  AlertIcon,
  ChevronRightIcon,
  BookIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  DEFAULT_SOCIAL_APPS,
  computeShieldLevel,
  formatClockTimer,
  formatDaysRemaining,
  formatRemainingSeconds,
  getBotanicalRank,
  getDaysUntilDate,
  getStreakMultiplier,
} from '@/utils/progression';
import { formatDateShort, getDayName } from '@/utils/dateHelpers';

export default function TodayScreen() {
  const router = useRouter();
  const { colors, theme } = useTheme();

  const permissions = useStore((s) => s.permissions);
  const snapshot = useStore((s) => s.snapshot);
  const installedApps = useStore((s) => s.installedApps);
  const routines = useStore((s) => s.routines);
  const examGoals = useStore((s) => s.examGoals);
  const updateInfo = useStore((s) => s.updateInfo);
  const alarms = useStore((s) => s.alarms);

  const shield = useMemo(() => computeShieldLevel(permissions), [permissions]);
  const rank = useMemo(() => getBotanicalRank(snapshot.totalXp), [snapshot.totalXp]);
  const multiplier = useMemo(
    () => getStreakMultiplier(snapshot.cleanStreakDays),
    [snapshot.cleanStreakDays]
  );

  const plan = snapshot.plan;
  const isLocked = Boolean(plan?.isLocked && (plan?.remainingCommitmentMs ?? 0) > 0);

  const iconByPkg = useMemo(() => {
    const map: Record<string, { name: string; icon: string | null }> = {};
    for (const app of installedApps) {
      map[app.packageName] = { name: app.name, icon: app.icon };
    }
    return map;
  }, [installedApps]);

  // Build today's visible allowances list from active plan rules (or default social preview)
  const allowanceRows = useMemo(() => {
    if (!plan) return [];
    const entries: Array<{
      pkg: string;
      name: string;
      icon: string | null;
      limitSec: number;
      usedSec: number;
    }> = [];

    for (const [pkg, limitSec] of Object.entries(plan.rules)) {
      const meta = iconByPkg[pkg];
      const fallback = DEFAULT_SOCIAL_APPS.find((a) => a.packageName === pkg);
      entries.push({
        pkg,
        name: meta?.name || fallback?.name || pkg,
        icon: meta?.icon || null,
        limitSec,
        usedSec: snapshot.usageSecondsToday[pkg] || 0,
      });
    }

    // Sort: apps with daily allowances first, then fully blocked
    entries.sort((a, b) => {
      if ((a.limitSec > 0) !== (b.limitSec > 0)) return a.limitSec > 0 ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return entries.slice(0, 6);
  }, [plan, iconByPkg, snapshot.usageSecondsToday]);

  const nearestExam = useMemo(() => {
    const upcoming = examGoals
      .map((g) => ({ ...g, daysLeft: getDaysUntilDate(g.targetDate) }))
      .filter((g) => g.daysLeft >= 0)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    return upcoming[0] || null;
  }, [examGoals]);

  const enabledAlarmCount = alarms.filter((a) => a.enabled).length;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title={getDayName()}
        subtitle={formatDateShort()}
        rightAction={
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => router.push('/settings')}
              activeOpacity={0.75}
              style={[
                styles.shieldPill,
                {
                  backgroundColor:
                    shield.label === 'Setup Needed' ? colors.dangerSoft : colors.successSoft,
                  borderColor:
                    shield.label === 'Setup Needed' ? colors.danger : colors.primary,
                },
              ]}
            >
              <ShieldIcon
                size={14}
                color={shield.label === 'Setup Needed' ? colors.dangerText : colors.primaryText}
              />
              <Text
                style={[
                  styles.shieldPillText,
                  {
                    color:
                      shield.label === 'Setup Needed' ? colors.dangerText : colors.primaryText,
                    fontFamily: theme.typography.bodyMedium.fontFamily,
                  },
                ]}
              >
                {shield.label}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.push('/settings')}
              activeOpacity={0.75}
              style={[
                styles.iconBtn,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
              accessibilityLabel="Shield and Settings"
            >
              <SettingsIcon size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Clock Tamper Warning */}
        {snapshot.clockTampered && (
          <Card variant="danger" padding="md" style={styles.cardGap}>
            <View style={styles.rowStart}>
              <AlertIcon size={18} color={colors.dangerText} />
              <View style={styles.flex1}>
                <Text
                  style={[
                    styles.alertTitle,
                    { color: colors.dangerText, fontFamily: theme.typography.bodyMedium.fontFamily },
                  ]}
                >
                  Automatic date & time required
                </Text>
                <Text
                  style={[
                    styles.bodySmall,
                    { color: colors.textSecondary, fontFamily: theme.typography.body.fontFamily },
                  ]}
                >
                  A clock or timezone shift was detected. Restore Automatic date & time to resume daily allowances and XP.
                </Text>
              </View>
            </View>
          </Card>
        )}

        {/* Non-Intrusive Verified Update Available Banner */}
        {updateInfo?.updateAvailable && !updateInfo.blockedByFreeze && (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push('/settings')}
            style={styles.cardGap}
          >
            <Card variant="primary" padding="sm">
              <View style={styles.rowBetween}>
                <View style={styles.rowStart}>
                  <DownloadIcon size={17} color={colors.primaryText} />
                  <View style={styles.flex1}>
                    <Text
                      style={[
                        styles.bodyMedium,
                        { color: colors.primaryText, fontFamily: theme.typography.bodyMedium.fontFamily },
                      ]}
                    >
                      Focus Blossom v{updateInfo.latestVersion} is ready
                    </Text>
                    <Text
                      style={[
                        styles.caption,
                        { color: colors.textSecondary, fontFamily: theme.typography.body.fontFamily },
                      ]}
                    >
                      Tap to download and install inside the app
                    </Text>
                  </View>
                </View>
                <ChevronRightIcon size={16} color={colors.primaryText} />
              </View>
            </Card>
          </TouchableOpacity>
        )}

        {/* Essential Setup Callout for Non-Technical First-Time Users */}
        {shield.essentialDone < shield.essentialTotal && (
          <Card variant="soft" padding="md" style={styles.cardGap}>
            <View style={styles.rowBetween}>
              <View style={styles.flex1}>
                <Text
                  style={[
                    styles.cardTitle,
                    { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
                  ]}
                >
                  Finish 3-step Shield Setup
                </Text>
                <Text
                  style={[
                    styles.bodySmall,
                    { color: colors.textSecondary, fontFamily: theme.typography.body.fontFamily, marginTop: 4 },
                  ]}
                >
                  {shield.essentialDone} of {shield.essentialTotal} essential permissions enabled. Takes under 2 minutes.
                </Text>
              </View>
            </View>
            <Button
              title="Set Up Shield"
              onPress={() => router.push('/settings')}
              variant="primary"
              size="sm"
              style={{ alignSelf: 'flex-start', marginTop: 12 }}
            />
          </Card>
        )}

        {/* Active Strict Commitment Banner */}
        <Card
          variant={isLocked ? 'default' : 'soft'}
          padding="md"
          style={styles.cardGap}
        >
          <View style={styles.rowBetween}>
            <View style={[styles.badge, { backgroundColor: isLocked ? colors.dangerSoft : colors.ochreSoft }]}>
              <LockIcon size={13} color={isLocked ? colors.dangerText : colors.ochreText} />
              <Text
                style={[
                  styles.badgeText,
                  {
                    color: isLocked ? colors.dangerText : colors.ochreText,
                    fontFamily: theme.typography.bodyMedium.fontFamily,
                  },
                ]}
              >
                {isLocked ? 'Strict Plan Locked' : 'No Active Lock'}
              </Text>
            </View>
            {isLocked && plan && (
              <Text
                style={[
                  styles.monoSmall,
                  { color: colors.dangerText, fontFamily: theme.typography.mono.fontFamily },
                ]}
              >
                {formatDaysRemaining(plan.remainingCommitmentMs)}
              </Text>
            )}
          </View>

          <Text
            style={[
              styles.heroTitle,
              {
                color: colors.textPrimary,
                fontFamily: theme.typography.display.fontFamily,
                marginTop: 10,
              },
            ]}
          >
            {isLocked
              ? plan?.name || 'Monthly Focus Plan'
              : 'Lock your social media limits'}
          </Text>

          <Text
            style={[
              styles.bodySmall,
              {
                color: colors.textSecondary,
                fontFamily: theme.typography.body.fontFamily,
                marginTop: 4,
              },
            ]}
          >
            {isLocked
              ? plan?.blockAllSocial
                ? 'All social media apps & websites are strictly governed with zero override buttons.'
                : 'Your selected app limits are enforced continuously in the background.'
              : 'Pick a 7-day or 30-day plan — for example, Instagram 30 min/day and all other social apps blocked.'}
          </Text>

          {!isLocked ? (
            <Button
              title="Create Strict Plan"
              onPress={() => router.push('/plan')}
              variant="primary"
              size="md"
              style={{ alignSelf: 'flex-start', marginTop: 14 }}
            />
          ) : (
            <View style={styles.routinePills}>
              {routines.bedtimeEnabled && (
                <View style={[styles.tinyPill, { backgroundColor: colors.surfaceAlt }]}>
                  <Text style={[styles.tinyPillText, { color: colors.textSecondary }]}>
                    Bedtime Lock {routines.bedtimeActiveNow ? 'Active' : 'Scheduled'}
                  </Text>
                </View>
              )}
              {routines.morningLockEnabled && (
                <View style={[styles.tinyPill, { backgroundColor: colors.surfaceAlt }]}>
                  <Text style={[styles.tinyPillText, { color: colors.textSecondary }]}>
                    Morning Lock {routines.morningLockActiveNow ? 'Active' : 'Unlocked'}
                  </Text>
                </View>
              )}
            </View>
          )}
        </Card>

        {/* Active Focus Session Live Banner (if running) */}
        {snapshot.activeFocusSession && (
          <TouchableOpacity
            activeOpacity={0.82}
            onPress={() => router.push('/focus')}
            style={styles.cardGap}
          >
            <Card variant="primary" padding="md">
              <View style={styles.rowBetween}>
                <View style={styles.rowStart}>
                  <ClockIcon size={20} color={colors.primaryText} />
                  <View>
                    <Text
                      style={[
                        styles.bodyMedium,
                        { color: colors.primaryText, fontFamily: theme.typography.bodyMedium.fontFamily },
                      ]}
                    >
                      Focus Session in progress
                    </Text>
                    <Text
                      style={[
                        styles.caption,
                        { color: colors.textSecondary, fontFamily: theme.typography.body.fontFamily },
                      ]}
                    >
                      Daily social minutes are paused
                    </Text>
                  </View>
                </View>
                <Text
                  style={[
                    styles.monoLarge,
                    { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily },
                  ]}
                >
                  {formatClockTimer(snapshot.activeFocusSession.remainingSeconds)}
                </Text>
              </View>
            </Card>
          </TouchableOpacity>
        )}

        {/* Botanical Growth & XP Card */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/progress')}
          style={styles.cardGap}
        >
          <Card padding="md">
            <View style={styles.xpRow}>
              <SproutStageSvg
                level={rank.stage.level}
                size={48}
                primaryColor={colors.primaryText}
                accentColor={colors.ochre}
              />
              <View style={styles.flex1}>
                <View style={styles.rowBetween}>
                  <Text
                    style={[
                      styles.cardTitle,
                      { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
                    ]}
                  >
                    Lv. {rank.stage.level} · {rank.stage.name}
                  </Text>
                  <Text
                    style={[
                      styles.monoSmall,
                      { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily },
                    ]}
                  >
                    {snapshot.totalXp} XP
                  </Text>
                </View>
                <ProgressBar
                  progress={rank.progressPercent}
                  height={6}
                  color={colors.primaryText}
                  style={{ marginTop: 8, marginBottom: 6 }}
                />
                <View style={styles.rowBetween}>
                  <Text style={[styles.caption, { color: colors.textMuted }]}>
                    {rank.stage.nextMinXp
                      ? `${rank.xpNeededForNext} XP to next stage`
                      : 'Highest botanical stage reached'}
                  </Text>
                  <Text
                    style={[
                      styles.caption,
                      { color: colors.ochreText, fontFamily: theme.typography.bodyMedium.fontFamily },
                    ]}
                  >
                    {snapshot.cleanStreakDays}d streak · {multiplier.toFixed(1)}x
                  </Text>
                </View>
              </View>
            </View>
          </Card>
        </TouchableOpacity>

        {/* Today's App Allowances */}
        <View style={styles.sectionHeader}>
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
            ]}
          >
            Today’s Limits
          </Text>
          <TouchableOpacity onPress={() => router.push('/plan')} activeOpacity={0.7}>
            <Text style={[styles.linkText, { color: colors.primaryText }]}>
              {isLocked ? 'View / Tighten' : 'Configure'}
            </Text>
          </TouchableOpacity>
        </View>

        <Card padding="sm" style={styles.cardGap}>
          {allowanceRows.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
                {plan?.blockAllSocial
                  ? 'All social media apps are completely blocked today (0m/day).'
                  : 'No app limits set yet. Open Plan to set daily limits like Instagram 30m/day.'}
              </Text>
            </View>
          ) : (
            allowanceRows.map((row, idx) => {
              const remainingSec = Math.max(0, row.limitSec - row.usedSec);
              const pct = row.limitSec > 0 ? Math.min(100, (row.usedSec / row.limitSec) * 100) : 100;
              const exhausted = row.limitSec === 0 || remainingSec === 0;
              return (
                <View
                  key={row.pkg}
                  style={[
                    styles.appRow,
                    idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                  ]}
                >
                  <AppAvatar name={row.name} iconUri={row.icon} size={34} />
                  <View style={styles.flex1}>
                    <View style={styles.rowBetween}>
                      <Text
                        style={[
                          styles.bodyMedium,
                          { color: colors.textPrimary, fontFamily: theme.typography.bodyMedium.fontFamily },
                        ]}
                        numberOfLines={1}
                      >
                        {row.name}
                      </Text>
                      <Text
                        style={[
                          styles.monoSmall,
                          {
                            color: exhausted ? colors.dangerText : colors.primaryText,
                            fontFamily: theme.typography.mono.fontFamily,
                          },
                        ]}
                      >
                        {row.limitSec === 0
                          ? 'Blocked'
                          : exhausted
                            ? 'Time up'
                            : `${formatRemainingSeconds(remainingSec)} left`}
                      </Text>
                    </View>
                    {row.limitSec > 0 && (
                      <ProgressBar
                        progress={pct}
                        height={4}
                        color={exhausted ? colors.danger : colors.primary}
                        style={{ marginTop: 6 }}
                      />
                    )}
                  </View>
                </View>
              );
            })
          )}
          {plan && Object.keys(plan.rules).length > allowanceRows.length && (
            <TouchableOpacity
              onPress={() => router.push('/plan')}
              activeOpacity={0.7}
              style={{
                borderTopWidth: 1,
                borderTopColor: colors.border,
                paddingTop: 10,
                paddingHorizontal: 4,
              }}
            >
              <Text style={[styles.caption, { color: colors.textMuted }]}>
                +{Object.keys(plan.rules).length - allowanceRows.length} more apps governed in Plan
              </Text>
            </TouchableOpacity>
          )}
        </Card>

        {/* Nearest Exam Countdown (Student Best Friend) */}
        {nearestExam && (
          <TouchableOpacity
            activeOpacity={0.82}
            onPress={() => router.push('/focus')}
            style={styles.cardGap}
          >
            <Card padding="md">
              <View style={styles.rowBetween}>
                <View style={styles.rowStart}>
                  <BookIcon size={18} color={colors.ochreText} />
                  <View>
                    <Text
                      style={[
                        styles.bodyMedium,
                        { color: colors.textPrimary, fontFamily: theme.typography.bodyMedium.fontFamily },
                      ]}
                    >
                      {nearestExam.title}
                    </Text>
                    <Text style={[styles.caption, { color: colors.textSecondary }]}>
                      Target: {nearestExam.dailyMinutesGoal}m study/day
                    </Text>
                  </View>
                </View>
                <Text
                  style={[
                    styles.monoSmall,
                    { color: colors.ochreText, fontFamily: theme.typography.mono.fontFamily },
                  ]}
                >
                  {nearestExam.daysLeft === 0
                    ? 'Today'
                    : `${nearestExam.daysLeft}d left`}
                </Text>
              </View>
            </Card>
          </TouchableOpacity>
        )}

        {/* Quick Student Actions */}
        <View style={styles.quickRow}>
          <TouchableOpacity
            onPress={() => router.push('/focus')}
            activeOpacity={0.78}
            style={[
              styles.quickTile,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <ClockIcon size={20} color={colors.primaryText} />
            <Text
              style={[
                styles.quickTitle,
                { color: colors.textPrimary, fontFamily: theme.typography.bodyMedium.fontFamily },
              ]}
            >
              Study Session
            </Text>
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              With stay-awake ping
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => router.push('/focus?tab=alarms')}
            activeOpacity={0.78}
            style={[
              styles.quickTile,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <BellIcon size={20} color={colors.ochreText} />
            <Text
              style={[
                styles.quickTitle,
                { color: colors.textPrimary, fontFamily: theme.typography.bodyMedium.fontFamily },
              ]}
            >
              Wake Alarms
            </Text>
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              {enabledAlarmCount > 0 ? `${enabledAlarmCount} active` : 'QR, math & typing'}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <BottomNav />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingBottom: 28 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shieldPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  shieldPillText: { fontSize: 12, fontWeight: '600' },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardGap: { marginBottom: 14 },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  flex1: { flex: 1 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: { fontSize: 12, fontWeight: '600' },
  heroTitle: { fontSize: 21, lineHeight: 26 },
  cardTitle: { fontSize: 16, lineHeight: 21 },
  alertTitle: { fontSize: 14, fontWeight: '600', marginBottom: 2 },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  bodySmall: { fontSize: 13, lineHeight: 19 },
  caption: { fontSize: 12, lineHeight: 16 },
  monoSmall: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  monoLarge: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  xpRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 17 },
  linkText: { fontSize: 13, fontWeight: '600' },
  emptyBox: { padding: 8 },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  routinePills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  tinyPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  tinyPillText: { fontSize: 11, fontWeight: '500' },
  quickRow: { flexDirection: 'row', gap: 12, marginTop: 2 },
  quickTile: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  quickTitle: { fontSize: 14, fontWeight: '600', marginTop: 4 },
});
