import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { BottomNav } from '@/components/BottomNav';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { AppAvatar } from '@/components/ui/AppAvatar';
import {
  SproutStageSvg,
  FlameIcon,
  ShieldIcon,
  TrophyIcon,
  CheckIcon,
  ZapIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  buildAchievementBadges,
  buildDailyQuests,
  computeLevelFromXp,
  formatDurationShort,
  getBotanicalRank,
  getStreakMultiplier,
} from '@/utils/progression';

export default function LevelsScreen() {
  const { colors, theme } = useTheme();
  const snapshot = useStore((s) => s.snapshot);
  const permissions = useStore((s) => s.permissions);
  const habits = useStore((s) => s.habits);
  const alarms = useStore((s) => s.alarms);
  const dailyUsage = useStore((s) => s.dailyUsage);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const claimQuest = useStore((s) => s.claimQuest);

  const [tab, setTab] = useState<'quests' | 'badges' | 'stats'>('quests');
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    try {
      await hydrateFromNative();
    } finally {
      setManualRefreshing(false);
    }
  };

  const rank = getBotanicalRank(snapshot.totalXp);
  const levelInfo = computeLevelFromXp(snapshot.totalXp);
  const multiplier = getStreakMultiplier(snapshot.cleanStreakDays);
  const todayKey = snapshot.logicalDayKey || new Date().toISOString().slice(0, 10);
  const habitsDoneToday = useMemo(
    () => habits.filter((h) => h.completedDates.includes(todayKey)).length,
    [habits, todayKey]
  );

  const quests = useMemo(
    () => buildDailyQuests(snapshot, permissions, habitsDoneToday),
    [snapshot, permissions, habitsDoneToday]
  );

  const badges = useMemo(
    () => buildAchievementBadges(snapshot, permissions, alarms.length),
    [snapshot, permissions, alarms.length]
  );

  const unlockedCount = badges.filter((b) => b.unlocked).length;

  const handleClaim = async (questId: string, title: string, reward: number) => {
    setClaimingId(questId);
    try {
      const granted = await claimQuest(questId, title, reward);
      if (granted > 0) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Levels & XP"
        subtitle={`${rank.league} League · ${snapshot.totalXp.toLocaleString()} XP`}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={manualRefreshing}
            onRefresh={handleManualRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {/* Level, League & Botanical Stage Hero Card */}
        <Card padding="lg" style={styles.gap}>
          <View style={styles.rowBetween}>
            <View style={styles.rowStart}>
              <View style={[styles.stageBox, { backgroundColor: colors.primarySoft }]}>
                <SproutStageSvg
                  level={rank.stageIndex + 1}
                  size={44}
                  primaryColor={colors.primaryText}
                  accentColor={colors.primary}
                />
              </View>
              <View>
                <View style={styles.rowStart}>
                  <Text style={[styles.levelBig, { color: colors.textPrimary }]}>
                    Level {levelInfo.level}
                  </Text>
                  <View style={[styles.leaguePill, { backgroundColor: colors.accentSoft }]}>
                    <Text style={[styles.leagueText, { color: colors.accentText }]}>
                      {rank.league}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  {rank.name} · {snapshot.totalXp.toLocaleString()} total XP
                </Text>
              </View>
            </View>
          </View>

          <View style={{ marginTop: 14 }}>
            <ProgressBar progress={levelInfo.levelProgress} height={10} color={colors.primary} />
            <View style={[styles.rowBetween, { marginTop: 6 }]}>
              <Text style={[styles.micro, { color: colors.textMuted }]}>
                {levelInfo.level >= 50
                  ? 'Max Level reached · Level 50'
                  : `${levelInfo.xpIntoLevel} / ${levelInfo.xpNeededForLevel} XP to Level ${levelInfo.level + 1}`}
              </Text>
              <Text style={[styles.micro, { color: colors.primaryText, fontWeight: '600' }]}>
                {multiplier.toFixed(1)}x Streak Bonus
              </Text>
            </View>
          </View>

          {/* Streak + Freeze Shields + Lifetime Blocks Strip */}
          <View style={styles.subMetricsRow}>
            <View style={[styles.subMetric, { backgroundColor: colors.surfaceAlt }]}>
              <FlameIcon size={15} color={colors.warningText} />
              <Text style={[styles.subMetricVal, { color: colors.textPrimary }]}>
                {snapshot.cleanStreakDays}d
              </Text>
              <Text style={[styles.micro, { color: colors.textMuted }]}>
                Best {snapshot.bestStreakDays}d
              </Text>
            </View>
            <View style={[styles.subMetric, { backgroundColor: colors.surfaceAlt }]}>
              <ShieldIcon size={15} color={colors.primaryText} />
              <Text style={[styles.subMetricVal, { color: colors.textPrimary }]}>
                {snapshot.streakFreezeTokens}/3
              </Text>
              <Text style={[styles.micro, { color: colors.textMuted }]}>Freeze Shields</Text>
            </View>
            <View style={[styles.subMetric, { backgroundColor: colors.surfaceAlt }]}>
              <TrophyIcon size={15} color={colors.successText} />
              <Text style={[styles.subMetricVal, { color: colors.textPrimary }]}>
                {snapshot.blockedAttemptsTotal}
              </Text>
              <Text style={[styles.micro, { color: colors.textMuted }]}>Total Blocked</Text>
            </View>
          </View>
        </Card>

        {/* Clean Segmented Sub-Tabs */}
        <View style={[styles.segmentBar, { backgroundColor: colors.surface }, styles.gap]}>
          {[
            { id: 'quests' as const, label: 'Daily Quests' },
            { id: 'badges' as const, label: `Badges (${unlockedCount}/${badges.length})` },
            { id: 'stats' as const, label: 'Activity' },
          ].map((t) => {
            const active = tab === t.id;
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setTab(t.id);
                }}
                style={[styles.segmentBtn, active && { backgroundColor: colors.primary }]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: active ? colors.onPrimary : colors.textSecondary },
                  ]}
                >
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* TAB 1: DAILY QUESTS */}
        {tab === 'quests' && (
          <View style={{ gap: 10 }}>
            {quests.map((q) => (
              <Card key={q.id} padding="md">
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <View style={styles.rowStart}>
                      <ZapIcon
                        size={15}
                        color={q.claimed ? colors.successText : colors.primaryText}
                      />
                      <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                        {q.title}
                      </Text>
                    </View>
                    <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 3 }]}>
                      {q.description}
                    </Text>
                  </View>

                  {q.claimed ? (
                    <View style={[styles.claimedPill, { backgroundColor: colors.successSoft }]}>
                      <CheckIcon size={13} color={colors.successText} />
                      <Text style={[styles.claimedText, { color: colors.successText }]}>
                        Claimed
                      </Text>
                    </View>
                  ) : q.completed ? (
                    <Button
                      title={`+${q.xpReward} XP`}
                      size="sm"
                      loading={claimingId === q.id}
                      onPress={() => handleClaim(q.id, q.title, q.xpReward)}
                    />
                  ) : (
                    <View style={[styles.xpRewardPill, { backgroundColor: colors.surfaceAlt }]}>
                      <Text style={[styles.xpRewardText, { color: colors.textSecondary }]}>
                        +{q.xpReward} XP
                      </Text>
                    </View>
                  )}
                </View>

                <View style={{ marginTop: 10 }}>
                  <ProgressBar
                    progress={q.progress / Math.max(1, q.target)}
                    height={6}
                    color={q.claimed || q.completed ? colors.success : colors.primary}
                  />
                </View>
              </Card>
            ))}
          </View>
        )}

        {/* TAB 2: ACHIEVEMENT BADGES */}
        {tab === 'badges' && (
          <View style={styles.badgeGrid}>
            {badges.map((b) => {
              const badgeColor =
                b.tier === 'emerald'
                  ? colors.successText
                  : b.tier === 'gold'
                    ? colors.warningText
                    : b.tier === 'silver'
                      ? colors.primaryText
                      : colors.accentText;
              const badgeSoft =
                b.tier === 'emerald'
                  ? colors.successSoft
                  : b.tier === 'gold'
                    ? colors.warningSoft
                    : b.tier === 'silver'
                      ? colors.primarySoft
                      : colors.accentSoft;

              return (
                <View
                  key={b.id}
                  style={[
                    styles.badgeCard,
                    {
                      backgroundColor: b.unlocked ? colors.surface : colors.surfaceAlt,
                      borderColor: b.unlocked ? colors.border : 'transparent',
                      borderWidth: b.unlocked ? StyleSheet.hairlineWidth : 0,
                    },
                  ]}
                >
                  <View style={[styles.badgeIcon, { backgroundColor: b.unlocked ? badgeSoft : colors.surface }]}>
                    {b.unlocked ? (
                      <TrophyIcon size={18} color={badgeColor} />
                    ) : (
                      <ShieldIcon size={18} color={colors.textMuted} />
                    )}
                  </View>
                  <Text style={[styles.badgeTitle, { color: colors.textPrimary }]}>
                    {b.title}
                  </Text>
                  <Text style={[styles.badgeDesc, { color: colors.textSecondary }]}>
                    {b.description}
                  </Text>
                  <Text
                    style={[
                      styles.badgeProg,
                      { color: b.unlocked ? badgeColor : colors.textMuted },
                    ]}
                  >
                    {b.progressLabel}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {/* TAB 3: USAGE & XP HISTORY */}
        {tab === 'stats' && (
          <>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 8 }]}>
              Today's Screen Time
            </Text>
            <Card padding="sm" style={styles.gap}>
              {dailyUsage.length === 0 ? (
                <Text style={[styles.caption, { color: colors.textMuted, padding: 8 }]}>
                  Grant Usage Access in Protection Settings to see real per-app usage here.
                </Text>
              ) : (
                dailyUsage.slice(0, 8).map((u, idx) => (
                  <View
                    key={u.packageName}
                    style={[
                      styles.usageRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: colors.border,
                      },
                    ]}
                  >
                    <AppAvatar name={u.name} iconUri={u.icon} size={30} />
                    <Text
                      style={[styles.bodyMedium, { color: colors.textPrimary, flex: 1 }]}
                      numberOfLines={1}
                    >
                      {u.name}
                    </Text>
                    <Text
                      style={[
                        styles.monoSmall,
                        { color: colors.textSecondary, fontFamily: theme.typography.mono.fontFamily },
                      ]}
                    >
                      {formatDurationShort(u.seconds)}
                    </Text>
                  </View>
                ))
              )}
            </Card>

            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 8 }]}>
              Recent XP Ledger
            </Text>
            <Card padding="sm" style={styles.gap}>
              {snapshot.xpHistory.length === 0 ? (
                <Text style={[styles.caption, { color: colors.textMuted, padding: 8 }]}>
                  Claim Daily Quests, finish a Focus Session, or complete a clean day to earn XP.
                </Text>
              ) : (
                snapshot.xpHistory.slice(0, 15).map((ev, idx) => (
                  <View
                    key={ev.id}
                    style={[
                      styles.usageRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: colors.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                        {ev.label}
                      </Text>
                      <Text style={[styles.micro, { color: colors.textMuted }]}>{ev.date}</Text>
                    </View>
                    <Text style={[styles.xpDelta, { color: colors.successText }]}>
                      +{ev.amount} XP
                    </Text>
                  </View>
                ))
              )}
            </Card>
          </>
        )}
      </ScrollView>

      <BottomNav />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32 },
  gap: { marginBottom: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stageBox: {
    width: 60,
    height: 60,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelBig: { fontSize: 22, fontWeight: '700' },
  leaguePill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  leagueText: { fontSize: 11, fontWeight: '700' },
  caption: { fontSize: 13, lineHeight: 18 },
  micro: { fontSize: 11 },
  subMetricsRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  subMetric: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 3,
  },
  subMetricVal: { fontSize: 16, fontWeight: '700' },
  segmentBar: { flexDirection: 'row', borderRadius: 999, padding: 4, gap: 4 },
  segmentBtn: { flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: 'center' },
  segmentText: { fontSize: 12, fontWeight: '600' },
  cardTitle: { fontSize: 14, fontWeight: '600' },
  claimedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  claimedText: { fontSize: 12, fontWeight: '600' },
  xpRewardPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  xpRewardText: { fontSize: 12, fontWeight: '600' },
  badgeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  badgeCard: {
    flexBasis: '47%',
    flexGrow: 1,
    borderRadius: 20,
    padding: 14,
    gap: 6,
  },
  badgeIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  badgeTitle: { fontSize: 14, fontWeight: '600' },
  badgeDesc: { fontSize: 12, lineHeight: 16 },
  badgeProg: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  sectionTitle: { fontSize: 15, fontWeight: '600' },
  usageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  bodyMedium: { fontSize: 14, fontWeight: '500' },
  monoSmall: { fontSize: 13, fontWeight: '600' },
  xpDelta: { fontSize: 13, fontWeight: '700' },
});
