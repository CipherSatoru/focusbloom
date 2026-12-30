import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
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
  AlertIcon,
  ChevronDownIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  GOLD_COIN_EXCHANGE_COST,
  GOLD_COIN_SOURCES,
  PENALTY_TIERS,
  buildAchievementBadges,
  buildDailyQuests,
  computeDemotionStatus,
  computeDisciplineGrade,
  computeLevelFromXp,
  formatDurationShort,
  getBotanicalRank,
  getStreakMultiplier,
} from '@/utils/progression';

export default function LevelsScreen() {
  const { colors, theme } = useTheme();
  const router = useRouter();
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
  const [showRulesDrawer, setShowRulesDrawer] = useState(false);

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
  const gradeInfo = useMemo(() => computeDisciplineGrade(snapshot), [snapshot]);
  const demotion = useMemo(() => computeDemotionStatus(snapshot), [snapshot]);
  const goldCoins = snapshot.goldCoins || 0;
  const netXpToday = (snapshot.xpGainedToday || 0) - (snapshot.xpLostToday || 0);
  const penaltiesToday = snapshot.penaltiesToday || 0;

  const todayKey = snapshot.logicalDayKey || new Date().toISOString().slice(0, 10);
  const habitsDoneToday = useMemo(
    () => habits.filter((h) => h.completedDates.includes(todayKey)).length,
    [habits, todayKey]
  );

  const quests = useMemo(
    () => buildDailyQuests(snapshot, permissions, habitsDoneToday),
    [snapshot, permissions, habitsDoneToday]
  );
  const claimedQuestsCount = quests.filter((q) => q.claimed).length;

  const badges = useMemo(
    () => buildAchievementBadges(snapshot, permissions, alarms.length),
    [snapshot, permissions, alarms.length]
  );
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  const gradeColors =
    gradeInfo.tone === 'success'
      ? { bg: colors.successSoft, fg: colors.successText }
      : gradeInfo.tone === 'danger'
        ? { bg: colors.dangerSoft, fg: colors.dangerText }
        : gradeInfo.tone === 'warning'
          ? { bg: colors.warningSoft, fg: colors.warningText }
          : { bg: colors.primarySoft, fg: colors.primaryText };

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

  const severityLabel = (sev?: string) => {
    switch (sev) {
      case 'critical':
        return 'Critical Tamper';
      case 'severe':
        return 'Severe Penalty';
      case 'moderate':
        return 'Moderate Slip';
      case 'minor':
        return 'Impulse Slip';
      default:
        return 'Penalty';
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Levels & Stakes"
        subtitle={`${rank.league} League · ${snapshot.totalXp.toLocaleString()} XP · ${goldCoins} Gold Coins`}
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
        {/* Level, League, Discipline Grade & Botanical Stage Hero Card */}
        <Card padding="lg" style={styles.gap}>
          <View style={styles.rowBetween}>
            <View style={[styles.rowStart, { flex: 1 }]}>
              <View style={[styles.stageBox, { backgroundColor: colors.primarySoft }]}>
                <SproutStageSvg
                  level={rank.stageIndex + 1}
                  size={44}
                  primaryColor={colors.primaryText}
                  accentColor={colors.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <View style={[styles.rowStart, { gap: 6, flexWrap: 'wrap' }]}>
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
                  {rank.name} · {snapshot.totalXp.toLocaleString()} XP
                  {netXpToday !== 0
                    ? ` · ${netXpToday > 0 ? '+' : '−'}${Math.abs(netXpToday)} today`
                    : ''}
                </Text>
              </View>
            </View>

            {/* Discipline Grade Badge (S / A / B / C / D) */}
            <View style={[styles.gradeBox, { backgroundColor: gradeColors.bg }]}>
              <Text style={[styles.gradeLetter, { color: gradeColors.fg }]}>
                {gradeInfo.grade}
              </Text>
              <Text style={[styles.gradeSub, { color: gradeColors.fg }]}>
                {gradeInfo.label}
              </Text>
            </View>
          </View>

          <View style={{ marginTop: 14 }}>
            <ProgressBar
              progress={levelInfo.levelProgress}
              height={10}
              color={demotion.isBelowPeak || demotion.atDemotionRisk ? colors.warning : colors.primary}
            />
            <View style={[styles.rowBetween, { marginTop: 6 }]}>
              <Text style={[styles.micro, { color: colors.textMuted }]}>
                {levelInfo.level >= 50
                  ? 'Max Level reached · Apex Level 50'
                  : `${levelInfo.xpIntoLevel.toLocaleString()} / ${levelInfo.xpNeededForLevel.toLocaleString()} XP to Lv.${levelInfo.level + 1}`}
              </Text>
              <Text style={[styles.micro, { color: colors.primaryText, fontWeight: '600' }]}>
                {multiplier.toFixed(1)}x Streak
              </Text>
            </View>
          </View>

          {/* Subtle Demotion Risk Warning inside Hero Card */}
          {!demotion.isBelowPeak && demotion.atDemotionRisk && (
            <View style={[styles.riskStrip, { backgroundColor: colors.warningSoft }]}>
              <AlertIcon size={14} color={colors.warningText} />
              <Text style={[styles.micro, { color: colors.warningText, flex: 1, fontWeight: '600' }]}>
                Demotion Risk: only {demotion.bufferXp} XP above Lv.{demotion.dropTargetLevel}. One moderate slip drops your rank.
              </Text>
            </View>
          )}

          {/* 4-Metric Tonal Strip: Streak · Gold Coins · Freeze Shields · Penalties */}
          <View style={styles.subMetricsRow}>
            <View style={[styles.subMetric, { backgroundColor: colors.surfaceAlt }]}>
              <FlameIcon size={15} color={colors.warningText} />
              <Text style={[styles.subMetricVal, { color: colors.textPrimary }]}>
                {snapshot.cleanStreakDays}d
              </Text>
              <Text
                style={[styles.micro, { color: colors.textMuted, textAlign: 'center' }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                Best {snapshot.bestStreakDays}d
              </Text>
            </View>
            <View style={[styles.subMetric, { backgroundColor: colors.warningSoft }]}>
              <TrophyIcon size={15} color={colors.warningText} />
              <Text style={[styles.subMetricVal, { color: colors.warningText }]}>
                {goldCoins}
              </Text>
              <Text
                style={[styles.micro, { color: colors.warningText, textAlign: 'center' }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                Coins
              </Text>
            </View>
            <View style={[styles.subMetric, { backgroundColor: colors.surfaceAlt }]}>
              <ShieldIcon size={15} color={colors.primaryText} />
              <Text style={[styles.subMetricVal, { color: colors.textPrimary }]}>
                {snapshot.streakFreezeTokens}/3
              </Text>
              <Text
                style={[styles.micro, { color: colors.textMuted, textAlign: 'center' }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                Freezes
              </Text>
            </View>
            <View
              style={[
                styles.subMetric,
                { backgroundColor: penaltiesToday > 0 ? colors.dangerSoft : colors.surfaceAlt },
              ]}
            >
              <AlertIcon
                size={15}
                color={penaltiesToday > 0 ? colors.dangerText : colors.textMuted}
              />
              <Text
                style={[
                  styles.subMetricVal,
                  { color: penaltiesToday > 0 ? colors.dangerText : colors.textPrimary },
                ]}
              >
                {penaltiesToday}
              </Text>
              <Text
                style={[
                  styles.micro,
                  {
                    color: penaltiesToday > 0 ? colors.dangerText : colors.textMuted,
                    textAlign: 'center',
                  },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                Slips
              </Text>
            </View>
          </View>
        </Card>

        {/* Demotion Reclaim Banner (High-Motivation Comeback Loop) */}
        {demotion.isBelowPeak && (
          <Card variant="danger" padding="md" style={styles.gap}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.cardTitle, { color: colors.dangerText }]}>
                  Rank Dropped · Peak Lv.{demotion.peakLevel}
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                  Earn +{demotion.xpToReclaimPeak.toLocaleString()} XP to reclaim Level{' '}
                  {demotion.peakLevel}. Strict Focus sessions give +35% bonus XP.
                </Text>
              </View>
              <Button
                title="Reclaim"
                size="sm"
                onPress={() => router.navigate('/focus')}
              />
            </View>
          </Card>
        )}

        {/* Expandable Penalties & Scarce Gold Coins Rules Accordion */}
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setShowRulesDrawer((v) => !v);
          }}
          activeOpacity={0.75}
          style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
        >
          <ZapIcon size={17} color={colors.primaryText} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
              Penalties & Gold Coin Rules
            </Text>
            <Text style={[styles.micro, { color: colors.textMuted }]}>
              4 penalty tiers chip XP/levels · {GOLD_COIN_EXCHANGE_COST} Gold Coins = +1 extra app min
            </Text>
          </View>
          <View style={{ transform: [{ rotate: showRulesDrawer ? '180deg' : '0deg' }] }}>
            <ChevronDownIcon size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {showRulesDrawer && (
          <Card padding="md" style={styles.accordionBody}>
            <Text style={[styles.sectionSubLabel, { color: colors.dangerText }]}>
              PENALTY TIERS (CAN DEMOTE YOUR LEVEL)
            </Text>
            <View style={{ gap: 10, marginBottom: 16 }}>
              {PENALTY_TIERS.map((tier) => (
                <View
                  key={tier.severity}
                  style={[styles.ruleBox, { backgroundColor: colors.surfaceAlt }]}
                >
                  <View style={[styles.rowBetween, { alignItems: 'flex-start' }]}>
                    <Text
                      style={[
                        styles.bodyMedium,
                        { color: colors.textPrimary, flex: 1, marginRight: 8 },
                      ]}
                    >
                      {tier.title}
                    </Text>
                    <Text style={[styles.penaltyAmtText, { color: colors.dangerText }]}>
                      {tier.xpRange}
                    </Text>
                  </View>
                  <Text style={[styles.micro, { color: colors.textSecondary, marginTop: 3 }]}>
                    {tier.trigger}
                  </Text>
                  {tier.extraEffect && (
                    <Text style={[styles.micro, { color: colors.dangerText, marginTop: 3, fontWeight: '600' }]}>
                      {tier.extraEffect}
                    </Text>
                  )}
                </View>
              ))}
            </View>

            <Text style={[styles.sectionSubLabel, { color: colors.warningText }]}>
              SCARCE GOLD COINS ({GOLD_COIN_EXCHANGE_COST} COINS = +1 EXTRA MIN)
            </Text>
            <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 10 }]}>
              When a timed app runs out of daily minutes, spend {GOLD_COIN_EXCHANGE_COST} Gold Coins to unlock +1 extra minute (max 5/day per app; never unlocks 0m blocked apps or Focus Sessions).
            </Text>
            <View style={{ gap: 8 }}>
              {GOLD_COIN_SOURCES.map((src) => (
                <View
                  key={src.title}
                  style={[styles.ruleBox, { backgroundColor: colors.warningSoft }]}
                >
                  <View style={[styles.rowBetween, { alignItems: 'flex-start' }]}>
                    <Text
                      style={[
                        styles.bodyMedium,
                        { color: colors.textPrimary, flex: 1, marginRight: 8 },
                      ]}
                    >
                      {src.title}
                    </Text>
                    <Text style={[styles.penaltyAmtText, { color: colors.warningText }]}>
                      {src.coins}
                    </Text>
                  </View>
                  <Text style={[styles.micro, { color: colors.textSecondary, marginTop: 2 }]}>
                    {src.detail}
                  </Text>
                </View>
              ))}
            </View>
          </Card>
        )}

        {/* Clean Segmented Sub-Tabs */}
        <View style={[styles.segmentBar, { backgroundColor: colors.surface }, styles.gap]}>
          {[
            { id: 'quests' as const, label: `Quests (${claimedQuestsCount}/5)` },
            { id: 'badges' as const, label: `Badges (${unlockedCount}/${badges.length})` },
            { id: 'stats' as const, label: 'Ledger' },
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

        {/* TAB 1: DAILY QUESTS + ALL-CLEAR DAILY SWEEP JACKPOT */}
        {tab === 'quests' && (
          <View style={{ gap: 10 }}>
            <Card variant="accent" padding="md">
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={[styles.cardTitle, { color: colors.primaryText }]}>
                    All-Clear Daily Sweep ({claimedQuestsCount}/5)
                  </Text>
                  <Text style={[styles.micro, { color: colors.textSecondary, marginTop: 2 }]}>
                    {claimedQuestsCount >= 5
                      ? 'Jackpot unlocked today: +100 XP & +1 Gold Coin earned!'
                      : 'Claim all 5 daily quests today for +100 Bonus XP & +1 Gold Coin.'}
                  </Text>
                </View>
                <View
                  style={[
                    styles.claimedPill,
                    {
                      backgroundColor:
                        claimedQuestsCount >= 5 ? colors.successSoft : colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.claimedText,
                      {
                        color:
                          claimedQuestsCount >= 5 ? colors.successText : colors.primaryText,
                      },
                    ]}
                  >
                    {claimedQuestsCount >= 5 ? 'Unlocked' : '+100 XP · +1 Coin'}
                  </Text>
                </View>
              </View>
              <View style={{ marginTop: 10 }}>
                <ProgressBar
                  progress={claimedQuestsCount / 5}
                  height={7}
                  color={claimedQuestsCount >= 5 ? colors.success : colors.primary}
                />
              </View>
            </Card>

            {quests.map((q) => (
              <Card key={q.id} padding="md">
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <View style={styles.rowStart}>
                      <ZapIcon
                        size={15}
                        color={q.claimed ? colors.successText : colors.primaryText}
                      />
                      <Text style={[styles.cardTitle, { color: colors.textPrimary, flex: 1 }]}>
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

        {/* TAB 3: XP, PENALTY & COIN LEDGER + SCREEN TIME */}
        {tab === 'stats' && (
          <>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 8 }]}>
              XP & Penalty Ledger
            </Text>
            <Card padding="sm" style={styles.gap}>
              {snapshot.xpHistory.length === 0 ? (
                <Text style={[styles.caption, { color: colors.textMuted, padding: 8 }]}>
                  Complete Strict Focus sessions, claim Daily Quests, or finish a clean day to earn XP. Penalties appear in red if you slip.
                </Text>
              ) : (
                snapshot.xpHistory.slice(0, 20).map((ev, idx) => {
                  const isPenalty = ev.amount < 0 || ev.category === 'penalty';
                  return (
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
                        <Text style={[styles.micro, { color: isPenalty ? colors.dangerText : colors.textMuted }]}>
                          {ev.date}
                          {isPenalty ? ` · ${severityLabel(ev.severity)}` : ''}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.xpDelta,
                          { color: isPenalty ? colors.dangerText : colors.successText },
                        ]}
                      >
                        {isPenalty ? `−${Math.abs(ev.amount)}` : `+${ev.amount}`} XP
                      </Text>
                    </View>
                  );
                })
              )}
            </Card>

            {(snapshot.coinHistory?.length || 0) > 0 && (
              <>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 8 }]}>
                  Gold Coin Treasury ({goldCoins} balance)
                </Text>
                <Card padding="sm" style={styles.gap}>
                  {(snapshot.coinHistory || []).slice(0, 12).map((ev, idx) => {
                    const isSpend = ev.amount < 0;
                    return (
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
                        <Text
                          style={[
                            styles.xpDelta,
                            { color: isSpend ? colors.dangerText : colors.warningText },
                          ]}
                        >
                          {isSpend ? `−${Math.abs(ev.amount)}` : `+${ev.amount}`}{' '}
                          {Math.abs(ev.amount) === 1 ? 'Coin' : 'Coins'}
                        </Text>
                      </View>
                    );
                  })}
                </Card>
              </>
            )}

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
          </>
        )}
      </ScrollView>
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
    width: 58,
    height: 58,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelBig: { fontSize: 22, fontWeight: '700' },
  leaguePill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  leagueText: { fontSize: 11, fontWeight: '700' },
  gradeBox: {
    minWidth: 66,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 16,
    alignItems: 'center',
    marginLeft: 8,
  },
  gradeLetter: { fontSize: 20, fontWeight: '800', lineHeight: 22 },
  gradeSub: { fontSize: 10, fontWeight: '600', marginTop: 1 },
  caption: { fontSize: 13, lineHeight: 18 },
  micro: { fontSize: 11, lineHeight: 15 },
  riskStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 10,
  },
  subMetricsRow: { flexDirection: 'row', gap: 6, marginTop: 14 },
  subMetric: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    gap: 2,
  },
  subMetricVal: { fontSize: 15, fontWeight: '700' },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 14,
  },
  accordionBody: { marginTop: -8, marginBottom: 14 },
  sectionSubLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  ruleBox: {
    borderRadius: 14,
    padding: 12,
  },
  penaltyAmtText: { fontSize: 12, fontWeight: '700' },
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
  claimedText: { fontSize: 11, fontWeight: '700' },
  xpRewardPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  xpRewardText: { fontSize: 12, fontWeight: '700' },
  badgeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  badgeCard: {
    width: '48.2%',
    borderRadius: 20,
    padding: 14,
  },
  badgeIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  badgeTitle: { fontSize: 14, fontWeight: '700' },
  badgeDesc: { fontSize: 12, lineHeight: 16, marginTop: 3 },
  badgeProg: { fontSize: 11, fontWeight: '700', marginTop: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700', paddingHorizontal: 4 },
  usageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  monoSmall: { fontSize: 13, fontWeight: '600' },
  xpDelta: { fontSize: 13, fontWeight: '700', marginLeft: 8 },
});
