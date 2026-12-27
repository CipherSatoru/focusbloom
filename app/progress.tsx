import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { BottomNav } from '@/components/BottomNav';
import { Card } from '@/components/ui/Card';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { AppAvatar } from '@/components/ui/AppAvatar';
import { SproutStageSvg, FlameIcon } from '@/components/icons/Icons';
import { useStore } from '@/store';
import { getTodayUsage, getWeeklySocialUsage } from '@/native/FocusNative';
import { AppUsageRow, WeeklySocialDay } from '@/types';
import {
  BOTANICAL_STAGES,
  formatRemainingSeconds,
  getBotanicalRank,
  getStreakMultiplier,
} from '@/utils/progression';

export default function ProgressScreen() {
  const { colors, theme } = useTheme();
  const snapshot = useStore((s) => s.snapshot);
  const installedApps = useStore((s) => s.installedApps);

  const [todayUsage, setTodayUsage] = useState<AppUsageRow[]>([]);
  const [weeklySocial, setWeeklySocial] = useState<WeeklySocialDay[]>([]);

  useEffect(() => {
    getTodayUsage().then(setTodayUsage).catch(() => {});
    getWeeklySocialUsage().then(setWeeklySocial).catch(() => {});
  }, [snapshot.logicalDayKey]);

  const rank = useMemo(() => getBotanicalRank(snapshot.totalXp), [snapshot.totalXp]);
  const multiplier = useMemo(
    () => getStreakMultiplier(snapshot.cleanStreakDays),
    [snapshot.cleanStreakDays]
  );

  const iconByPkg = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const app of installedApps) map[app.packageName] = app.icon;
    return map;
  }, [installedApps]);

  const maxWeeklyMin = useMemo(() => {
    const m = Math.max(30, ...weeklySocial.map((d) => d.socialMinutes));
    return m;
  }, [weeklySocial]);

  const dayShort = (ymd: string) => {
    const parts = ymd.split('-').map(Number);
    if (parts.length !== 3) return '';
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Progress"
        subtitle="Botanical growth, XP & real screen time"
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Botanical Rank Hero Card */}
        <Card padding="lg" style={styles.gap}>
          <View style={styles.heroRow}>
            <SproutStageSvg
              level={rank.stage.level}
              size={64}
              primaryColor={colors.primaryText}
              accentColor={colors.ochre}
            />
            <View style={styles.flex1}>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                STAGE {rank.stage.level} OF {BOTANICAL_STAGES.length}
              </Text>
              <Text
                style={[
                  styles.rankName,
                  { color: colors.textPrimary, fontFamily: theme.typography.display.fontFamily },
                ]}
              >
                {rank.stage.name}
              </Text>
              <Text
                style={[
                  styles.monoLarge,
                  { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily },
                ]}
              >
                {snapshot.totalXp} XP
              </Text>
            </View>
          </View>

          <ProgressBar
            progress={rank.progressPercent}
            height={8}
            color={colors.primaryText}
            style={{ marginTop: 14, marginBottom: 8 }}
          />
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            {rank.stage.nextMinXp
              ? `${rank.xpNeededForNext} XP until ${BOTANICAL_STAGES[rank.stage.level]?.name}`
              : 'You have reached Still Forest — the highest stage.'}
          </Text>
        </Card>

        {/* Key Numbers — Asymmetric 2-Card Row */}
        <View style={[styles.statsRow, styles.gap]}>
          <Card padding="md" style={{ flex: 1.15 }}>
            <View style={styles.rowStart}>
              <FlameIcon size={18} color={colors.ochreText} />
              <Text style={[styles.caption, { color: colors.textSecondary }]}>Clean Streak</Text>
            </View>
            <Text
              style={[
                styles.statValue,
                { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
              ]}
            >
              {snapshot.cleanStreakDays}d
            </Text>
            <Text style={[styles.caption, { color: colors.ochreText }]}>
              {multiplier.toFixed(1)}x XP · Best {snapshot.bestStreakDays}d
            </Text>
          </Card>

          <Card padding="md" style={{ flex: 1 }}>
            <Text style={[styles.caption, { color: colors.textSecondary }]}>Urges Blocked</Text>
            <Text
              style={[
                styles.statValue,
                { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily },
              ]}
            >
              {snapshot.blockedAttemptsToday}
            </Text>
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              Today · {snapshot.blockedAttemptsTotal} total
            </Text>
          </Card>
        </View>

        {/* How Daily XP Works */}
        <Card variant="soft" header="How You Earn XP" padding="md" style={styles.gap}>
          <View style={{ gap: 6 }}>
            <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
              • Daily plan kept (zero tamper events): +100 XP × streak multiplier (up to 2.0x)
            </Text>
            <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
              • Focus session completed (10+ min): +25 XP + 1 XP per minute
            </Text>
            <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
              • Daily habit or wake-up alarm mission: +30 XP each
            </Text>
            <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
              • 7-day (+300 XP), 14-day (+600 XP), and 30-day monthly plan (+2,000 XP) milestones
            </Text>
          </View>
        </Card>

        {/* 7-Day Social Screen Time Chart (Real UsageStatsManager.queryEvents) */}
        <Card header="7-Day Social Screen Time" padding="md" style={styles.gap}>
          {weeklySocial.length === 0 ? (
            <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
              Enable App Time Tracking in Shield Setup to view your 7-day social screen time trend.
            </Text>
          ) : (
            <View style={styles.chartRow}>
              {weeklySocial.map((d, idx) => {
                const h = Math.max(6, Math.round((d.socialMinutes / maxWeeklyMin) * 96));
                const isToday = idx === weeklySocial.length - 1;
                return (
                  <View key={d.date} style={styles.barCol}>
                    <Text style={[styles.barVal, { color: colors.textMuted, fontFamily: theme.typography.mono.fontFamily }]}>
                      {d.socialMinutes}m
                    </Text>
                    <View
                      style={{
                        width: 22,
                        height: h,
                        borderRadius: 4,
                        backgroundColor: isToday ? colors.primary : colors.ochre,
                        opacity: isToday ? 1 : 0.72,
                      }}
                    />
                    <Text style={[styles.caption, { color: isToday ? colors.textPrimary : colors.textMuted, marginTop: 6 }]}>
                      {dayShort(d.date)}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </Card>

        {/* Today's Real App Usage */}
        <Card header="Today’s App Usage" padding="md" style={styles.gap}>
          {todayUsage.length === 0 ? (
            <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
              No usage recorded yet today (or App Time Tracking permission has not been granted).
            </Text>
          ) : (
            todayUsage.slice(0, 8).map((row, idx) => (
              <View
                key={row.packageName}
                style={[
                  styles.usageRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                ]}
              >
                <AppAvatar name={row.appName} iconUri={iconByPkg[row.packageName]} size={30} />
                <View style={styles.flex1}>
                  <Text style={[styles.bodyMedium, { color: colors.textPrimary }]} numberOfLines={1}>
                    {row.appName}
                  </Text>
                  <Text style={[styles.caption, { color: row.category === 'social' ? colors.dangerText : colors.textMuted }]}>
                    {row.category === 'social' ? 'Social media' : 'Other app'}
                  </Text>
                </View>
                <Text style={[styles.monoSmall, { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily }]}>
                  {formatRemainingSeconds(row.timeSpentSeconds)}
                </Text>
              </View>
            ))
          )}
        </Card>

        {/* Native XP Ledger */}
        <Card header="Recent XP Ledger" padding="md" style={styles.gap}>
          {snapshot.xpHistory.length === 0 ? (
            <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
              Complete a habit, focus session, wake-up mission, or keep today’s plan to earn your first XP.
            </Text>
          ) : (
            snapshot.xpHistory.slice(0, 15).map((item, idx) => (
              <View
                key={item.id}
                style={[
                  styles.usageRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                ]}
              >
                <View style={styles.flex1}>
                  <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>{item.label}</Text>
                  <Text style={[styles.caption, { color: colors.textMuted }]}>{item.date}</Text>
                </View>
                <Text style={[styles.monoSmall, { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily }]}>
                  +{item.amount} XP
                </Text>
              </View>
            ))
          )}
        </Card>
      </ScrollView>

      <BottomNav />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingBottom: 28 },
  gap: { marginBottom: 14 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  flex1: { flex: 1 },
  rankName: { fontSize: 24, lineHeight: 28, marginTop: 2 },
  monoLarge: { fontSize: 17, fontWeight: '700', marginTop: 4, fontVariant: ['tabular-nums'] },
  monoSmall: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  statsRow: { flexDirection: 'row', gap: 12 },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statValue: { fontSize: 28, fontWeight: '700', marginVertical: 4, fontVariant: ['tabular-nums'] },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  bodySmall: { fontSize: 13, lineHeight: 19 },
  caption: { fontSize: 12, lineHeight: 16 },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 132,
    paddingTop: 12,
  },
  barCol: { alignItems: 'center', flex: 1 },
  barVal: { fontSize: 10, marginBottom: 4 },
  usageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
});
