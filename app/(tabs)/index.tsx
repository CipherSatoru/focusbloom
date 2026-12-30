import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  RefreshControl,
  Modal,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { AppAvatar } from '@/components/ui/AppAvatar';
import { TimeDurationPicker } from '@/components/ui/TimeDurationPicker';
import {
  ShieldIcon,
  LockIcon,
  ClockIcon,
  FlameIcon,
  ZapIcon,
  DownloadIcon,
  ChevronRightIcon,
  AlertIcon,
  TrophyIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  DEFAULT_SOCIAL_APPS,
  GOLD_COIN_EXCHANGE_COST,
  computeDemotionStatus,
  computeDisciplineGrade,
  computeLevelFromXp,
  computePlanProgress,
  computeShieldLevel,
  formatCountdownClock,
  formatDaysRemaining,
  formatDurationShort,
  formatMinutesLabel,
  getBotanicalRank,
  getStreakMultiplier,
} from '@/utils/progression';
import {
  downloadAndInstallUpdate,
  openInstallUnknownAppsSettings,
  redeemGoldCoinsForExtraMinute,
  startFocusSessionSeconds,
  triggerAutoUpdateCheckAndInstall,
} from '@/native/FocusNative';

export default function HomeScreen() {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const snapshot = useStore((s) => s.snapshot);
  const permissions = useStore((s) => s.permissions);
  const installedApps = useStore((s) => s.installedApps);
  const updateInfo = useStore((s) => s.updateInfo);
  const updateExpiry = useStore((s) => s.updateExpiry);
  const autoUpdateStatus = useStore((s) => s.autoUpdateStatus);
  const updateDownload = useStore((s) => s.updateDownload);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const loadInstalledApps = useStore((s) => s.loadInstalledApps);
  const checkUpdates = useStore((s) => s.checkUpdates);
  const setGuideModalOpen = useStore((s) => s.setGuideModalOpen);
  const openSetupWizard = useStore((s) => s.openSetupWizard);
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    try {
      await Promise.all([hydrateFromNative(), loadInstalledApps(true)]);
    } finally {
      setManualRefreshing(false);
    }
  };

  // Quick Emergency Instant Lock modal state
  const [quickLockOpen, setQuickLockOpen] = useState(false);
  const [qlHours, setQlHours] = useState(0);
  const [qlMinutes, setQlMinutes] = useState(30);
  const [qlSeconds, setQlSeconds] = useState(0);
  const [startingQuick, setStartingQuick] = useState(false);

  const shield = computeShieldLevel(permissions);
  const rank = getBotanicalRank(snapshot.totalXp);
  const levelInfo = computeLevelFromXp(snapshot.totalXp);
  const gradeInfo = useMemo(() => computeDisciplineGrade(snapshot), [snapshot]);
  const demotion = useMemo(() => computeDemotionStatus(snapshot), [snapshot]);
  const multiplier = getStreakMultiplier(snapshot.cleanStreakDays);
  const goldCoins = snapshot.goldCoins || 0;
  const plan = snapshot.plan;
  const isLocked = Boolean(plan?.isLocked && plan.remainingCommitmentMs > 0);
  const planProgress = useMemo(() => {
    if (!plan || !isLocked) return null;
    return computePlanProgress(plan.durationDays, plan.remainingCommitmentMs);
  }, [plan, isLocked]);

  const handleRedeemExtraMinute = (pkg: string, appName: string) => {
    Alert.alert(
      `Spend ${GOLD_COIN_EXCHANGE_COST} Gold Coins?`,
      `Unlock +1 extra minute for ${appName} today. Gold Coins are scarce—you currently have ${goldCoins}.`,
      [
        { text: 'Save My Coins', style: 'cancel' },
        {
          text: `Use ${GOLD_COIN_EXCHANGE_COST} Coins (+1m)`,
          onPress: async () => {
            const res = await redeemGoldCoinsForExtraMinute(pkg);
            await hydrateFromNative();
            if (res.success) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            }
            Alert.alert(res.success ? 'Extra Minute Unlocked' : 'Cannot Redeem', res.message);
          },
        },
      ]
    );
  };

  const installedByPkg = useMemo(() => {
    const map: Record<string, { name: string; icon: string | null }> = {};
    for (const a of installedApps) {
      map[a.packageName] = { name: a.name, icon: a.icon };
    }
    return map;
  }, [installedApps]);

  const defaultSocialNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of DEFAULT_SOCIAL_APPS) {
      map[a.packageName] = a.name;
    }
    return map;
  }, []);

  const activeRuleEntries = useMemo(() => {
    if (!plan) return [];
    const uninstalledSet = new Set(snapshot.uninstalledGuardedPackages || []);
    return Object.entries(plan.rules)
      .filter(([pkg]) => {
        const meta = installedByPkg[pkg];
        const isUninstalled =
          uninstalledSet.has(pkg) || (installedApps.length > 0 && !meta);
        return !isUninstalled;
      })
      .map(([pkg, limitSec]) => {
        const usedSec = snapshot.usageSecondsToday[pkg] || 0;
        const meta = installedByPkg[pkg];
        return {
          packageName: pkg,
          name: meta?.name || defaultSocialNames[pkg] || pkg.split('.').pop() || pkg,
          icon: meta?.icon || null,
          limitSec,
          usedSec,
        };
      });
  }, [
    plan,
    snapshot.usageSecondsToday,
    snapshot.uninstalledGuardedPackages,
    installedByPkg,
    defaultSocialNames,
    installedApps.length,
  ]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const isBgDownloading = Boolean(
    updateDownload?.active ||
      updateDownload?.stage === 'downloading' ||
      updateDownload?.stage === 'verifying'
  );

  const handleInstallReadyUpdate = async () => {
    if (isBgDownloading) {
      router.push('/settings');
      return;
    }
    if (autoUpdateStatus.hasReadyApk) {
      const res = await triggerAutoUpdateCheckAndInstall();
      if (res.needsInstallPermission) {
        Alert.alert(
          'Allow App Installs',
          'Enable "Allow from this source" for FocusBloom, then tap Install again.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => openInstallUnknownAppsSettings() },
          ]
        );
        return;
      }
      if (res.prompted) return;
    }
    if (!updateInfo?.updateAvailable || !updateInfo?.checked) {
      await checkUpdates(false);
    }
    const dlRes = await downloadAndInstallUpdate();
    if (dlRes.needsInstallPermission) {
      Alert.alert(
        'Allow App Installs',
        dlRes.message,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => openInstallUnknownAppsSettings() },
        ]
      );
    } else if (!dlRes.success) {
      Alert.alert('Update Notice', dlRes.message);
    }
  };

  const handleStartQuickLock = async () => {
    const totalSec = qlHours * 3600 + qlMinutes * 60 + qlSeconds;
    if (totalSec < 30) {
      Alert.alert('Choose a duration', 'Set at least 30 seconds for an Instant Focus Lock.');
      return;
    }
    setStartingQuick(true);
    try {
      await startFocusSessionSeconds(totalSec, true);
      await hydrateFromNative();
      setQuickLockOpen(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } finally {
      setStartingQuick(false);
    }
  };

  const estimatedSavedMins = (snapshot.blockedAttemptsToday || 0) * 3;
  const showUnifiedUpdateBanner =
    !updateExpiry?.expired &&
    Boolean(
      isBgDownloading ||
        autoUpdateStatus.hasReadyApk ||
        updateInfo?.updateAvailable ||
        updateExpiry?.hasPendingUpdate
    );
  const bannerIsRollback = Boolean(
    updateDownload?.isRollback || updateInfo?.isRollback || updateExpiry?.isRollback
  );
  const bannerTargetVersion =
    (isBgDownloading ? updateDownload?.versionName : '') ||
    (autoUpdateStatus.hasReadyApk ? autoUpdateStatus.readyVersionName : '') ||
    updateInfo?.latestVersion ||
    updateExpiry?.targetVersion ||
    '';

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="FocusBloom"
        rightSlot={
          <TouchableOpacity
            onPress={() => router.push('/settings')}
            activeOpacity={0.75}
            style={[
              styles.shieldChip,
              {
                backgroundColor:
                  shield.level === 'setup' ? colors.warningSoft : colors.successSoft,
              },
            ]}
          >
            <ShieldIcon
              size={14}
              color={shield.level === 'setup' ? colors.warningText : colors.successText}
            />
            <Text
              style={[
                styles.shieldChipText,
                {
                  color:
                    shield.level === 'setup' ? colors.warningText : colors.successText,
                },
              ]}
            >
              {shield.level === 'setup' ? `${shield.activeCount}/${shield.totalCore}` : shield.label}
            </Text>
          </TouchableOpacity>
        }
        menuItems={[
          {
            id: 'quick-lock',
            label: 'Instant Focus Lock',
            subtitle: 'Lock distractions right now for custom time',
            onPress: () => setQuickLockOpen(true),
          },
          {
            id: 'shields',
            label: 'Protection & Permissions',
            subtitle: `${shield.activeCount}/${shield.totalCore} core shields active`,
            onPress: () => router.push('/settings'),
          },
          {
            id: 'guide',
            label: 'Open App Guide',
            subtitle: 'Walkthrough & setup steps',
            onPress: () => setGuideModalOpen(true),
          },
        ]}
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
        {/* Clean Gemini-style display greeting */}
        <View style={styles.greetingBlock}>
          <Text
            style={[
              styles.greeting,
              { color: colors.textPrimary, fontFamily: theme.typography.display.fontFamily },
            ]}
          >
            {greeting}
          </Text>
          <Text style={[styles.greetingSub, { color: colors.textSecondary }]}>
            {isLocked
              ? 'Your strict commitment is active and guarded.'
              : 'Stay intentional with only the limits you choose.'}
          </Text>
        </View>

        {/* Single Unified Update / Rollback / Background Download Banner */}
        {showUnifiedUpdateBanner && (
          <TouchableOpacity
            onPress={handleInstallReadyUpdate}
            activeOpacity={0.8}
            style={[styles.updateBanner, { backgroundColor: colors.primarySoft }]}
          >
            <DownloadIcon size={18} color={colors.primaryText} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.bannerTitle, { color: colors.primaryText }]}>
                {isBgDownloading
                  ? updateDownload?.stage === 'verifying'
                    ? `Verifying FocusBloom v${bannerTargetVersion}…`
                    : `Downloading FocusBloom v${bannerTargetVersion} · ${Math.round(updateDownload?.progress || 0)}%`
                  : autoUpdateStatus.hasReadyApk
                    ? bannerIsRollback
                      ? `Stable Rollback v${bannerTargetVersion} ready`
                      : `FocusBloom v${bannerTargetVersion} downloaded`
                    : bannerIsRollback
                      ? `Stable Rollback v${bannerTargetVersion} available`
                      : `FocusBloom v${bannerTargetVersion} available`}
              </Text>
              <Text style={[styles.bannerSub, { color: colors.textSecondary }]}>
                {isBgDownloading
                  ? 'Continues in the background if you switch tabs or leave the app.'
                  : autoUpdateStatus.hasReadyApk
                    ? updateExpiry?.hasPendingUpdate
                      ? `Verified & ready — tap to install (${updateExpiry.daysRemaining}d grace left).`
                      : 'Verified and ready — tap to install now.'
                    : updateExpiry?.hasPendingUpdate
                      ? `Tap to download in background (${updateExpiry.daysRemaining}d grace left).`
                      : 'Tap to download and install automatically.'}
              </Text>
              {isBgDownloading && (
                <View style={{ marginTop: 6 }}>
                  <ProgressBar progress={(updateDownload?.progress || 0) / 100} height={5} />
                </View>
              )}
            </View>
            <ChevronRightIcon size={16} color={colors.primaryText} />
          </TouchableOpacity>
        )}

        {/* Clock Tamper Warning */}
        {snapshot.clockTampered && (
          <Card variant="danger" padding="md" style={styles.gap}>
            <View style={styles.rowStart}>
              <AlertIcon size={18} color={colors.dangerText} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: colors.dangerText }]}>
                  Automatic Date & Time Required
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                  Restore Automatic Date & Time in Android Settings to resume allowed minutes.
                </Text>
              </View>
            </View>
          </Card>
        )}

        {/* Android Paused Accessibility After Stop Warning */}
        {permissions.accessibilityNeedsRebind && (
          <Card variant="danger" padding="md" style={styles.gap}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.cardTitle, { color: colors.dangerText }]}>
                  Focus Shield Paused by Android
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 3 }]}>
                  Background Shield is still blocking restricted apps. Toggle FocusBloom Shield OFF and ON once in Accessibility to restore instant tamper guard.
                </Text>
              </View>
              <Button
                title="Fix Now"
                size="sm"
                variant="danger"
                onPress={() => router.push('/settings')}
              />
            </View>
          </Card>
        )}

        {/* Guided Shield Setup Prompt (shown whenever any of the 5 core protections are off) */}
        {(!permissions.deviceAdmin ||
          !permissions.usageAccess ||
          !permissions.overlay ||
          !permissions.accessibility ||
          !permissions.batteryOptimizationExempt) &&
          !permissions.accessibilityNeedsRebind && (
            <Card variant="accent" padding="md" style={styles.gap}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text style={[styles.cardTitle, { color: colors.primaryText }]}>
                    Quick Setup (
                    {[
                      permissions.deviceAdmin,
                      permissions.usageAccess,
                      permissions.overlay,
                      permissions.accessibility,
                      permissions.batteryOptimizationExempt,
                    ].filter(Boolean).length}
                    /5 ready)
                  </Text>
                  <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 3 }]}>
                    Step-by-step guided setup opens each toggle directly—no hunting through Settings.
                  </Text>
                </View>
                <Button
                  title="Start Setup"
                  size="sm"
                  onPress={() =>
                    openSetupWizard(
                      'Enable all 5 protections so FocusBloom can enforce strict plans and block uninstalling.'
                    )
                  }
                />
              </View>
            </Card>
          )}

        {/* Visual Locked Commitment Plan Progress Bar & Live Timer */}
        {isLocked && plan && planProgress ? (
          <Card padding="lg" style={styles.gap}>
            <View style={styles.rowBetween}>
              <View style={styles.rowStart}>
                <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
                  <LockIcon size={16} color={colors.primaryText} />
                </View>
                <View>
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                    {plan.name}
                  </Text>
                  <Text style={[styles.caption, { color: colors.textMuted }]}>
                    Day {Math.min(planProgress.totalDays, planProgress.elapsedDays + 1)} of{' '}
                    {planProgress.totalDays}
                  </Text>
                </View>
              </View>
              <View style={[styles.timerPill, { backgroundColor: colors.primarySoft }]}>
                <Text
                  style={[
                    styles.timerPillText,
                    { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily },
                  ]}
                >
                  {formatDaysRemaining(plan.remainingCommitmentMs)}
                </Text>
              </View>
            </View>

            <View style={{ marginTop: 14 }}>
              <ProgressBar
                progress={Math.max(0.03, planProgress.percent)}
                height={10}
                color={colors.primary}
              />
              <View style={[styles.rowBetween, { marginTop: 8 }]}>
                <Text style={[styles.caption, { color: colors.textMuted }]}>
                  {Math.round(planProgress.percent * 100)}% completed
                </Text>
                <TouchableOpacity onPress={() => router.navigate('/plan')}>
                  <Text style={[styles.linkText, { color: colors.primaryText }]}>
                    View or tighten
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </Card>
        ) : (
          <Card padding="lg" style={styles.gap}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
              No strict plan locked yet
            </Text>
            <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 4 }]}>
              Pick the exact apps you want to limit or block, choose your days, and lock it in.
            </Text>
            <View style={[styles.rowStart, { marginTop: 14, gap: 10 }]}>
              <Button
                title="Create Strict Plan"
                onPress={() => router.navigate('/plan')}
                style={{ flex: 1 }}
              />
              <Button
                title="Instant Lock"
                variant="secondary"
                onPress={() => setQuickLockOpen(true)}
              />
            </View>
          </Card>
        )}

        {/* Active Focus Session Countdown */}
        {snapshot.activeFocusSession && (
          <Card variant="accent" padding="md" style={styles.gap}>
            <View style={styles.rowBetween}>
              <View style={styles.rowStart}>
                <ClockIcon size={18} color={colors.primaryText} />
                <View>
                  <Text style={[styles.cardTitle, { color: colors.primaryText }]}>
                    Focus Session Active
                  </Text>
                  <Text style={[styles.caption, { color: colors.textSecondary }]}>
                    {snapshot.activeFocusSession.strict ? 'Strict lock' : 'Standard'} · Daily allowance paused
                  </Text>
                </View>
              </View>
              <Text
                style={[
                  styles.countdownMono,
                  { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily },
                ]}
              >
                {formatCountdownClock(snapshot.activeFocusSession.remainingSeconds)}
              </Text>
            </View>
          </Card>
        )}

        {/* Clean 3-Metric Tonal Glance Strip: Rank/Grade · Streak · Gold Coins */}
        <View style={[styles.metricsRow, styles.gap]}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.navigate('/progress')}
            style={[
              styles.metricTile,
              { backgroundColor: demotion.isBelowPeak ? colors.dangerSoft : colors.surface },
            ]}
          >
            <ZapIcon
              size={16}
              color={demotion.isBelowPeak ? colors.dangerText : colors.primaryText}
            />
            <Text
              style={[
                styles.metricValue,
                { color: demotion.isBelowPeak ? colors.dangerText : colors.textPrimary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              Lv.{levelInfo.level} · {gradeInfo.grade}
            </Text>
            <Text
              style={[
                styles.metricLabel,
                { color: demotion.isBelowPeak ? colors.dangerText : colors.textMuted },
              ]}
              numberOfLines={1}
            >
              {demotion.isBelowPeak ? `Reclaim Lv.${demotion.peakLevel}` : rank.league}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.navigate('/progress')}
            style={[styles.metricTile, { backgroundColor: colors.surface }]}
          >
            <FlameIcon size={16} color={colors.warningText} />
            <Text
              style={[styles.metricValue, { color: colors.textPrimary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {snapshot.cleanStreakDays}d
            </Text>
            <Text style={[styles.metricLabel, { color: colors.textMuted }]} numberOfLines={1}>
              {multiplier.toFixed(1)}x streak
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.navigate('/progress')}
            style={[styles.metricTile, { backgroundColor: colors.surface }]}
          >
            <TrophyIcon size={16} color={colors.warningText} />
            <Text
              style={[styles.metricValue, { color: colors.textPrimary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {goldCoins}
            </Text>
            <Text style={[styles.metricLabel, { color: colors.textMuted }]} numberOfLines={1}>
              Gold Coins
            </Text>
          </TouchableOpacity>
        </View>

        {/* Quick Actions Row */}
        {isLocked && (
          <View style={[styles.quickRow, styles.gap]}>
            <Button
              title="Instant Focus Lock"
              variant="secondary"
              onPress={() => setQuickLockOpen(true)}
              style={{ flex: 1 }}
            />
            <Button
              title="Study Mode"
              variant="outline"
              onPress={() => router.navigate('/focus')}
              style={{ flex: 1 }}
            />
          </View>
        )}

        {/* Today's Governed App Allowances */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Your Active Limits
          </Text>
          <TouchableOpacity onPress={() => router.navigate('/plan')}>
            <Text style={[styles.linkText, { color: colors.primaryText }]}>Manage</Text>
          </TouchableOpacity>
        </View>

        {activeRuleEntries.length === 0 ? (
          <Card padding="md" style={styles.gap}>
            <Text style={[styles.caption, { color: colors.textSecondary }]}>
              {plan?.blockAllSocial
                ? 'All social media apps & domains are currently blocked with no exceptions.'
                : 'No specific apps added yet. Open Plan to select the apps you want FocusBloom to guard.'}
            </Text>
          </Card>
        ) : (
          <Card padding="sm" style={styles.gap}>
            {activeRuleEntries.map((item, idx) => {
              const isBlocked = item.limitSec === 0;
              const bonusSec = snapshot.bonusSecondsToday?.[item.packageName] || 0;
              const effectiveLimitSec = item.limitSec + bonusSec;
              const progress = isBlocked
                ? 1
                : Math.min(1, item.usedSec / Math.max(1, effectiveLimitSec));
              const remainingSec = Math.max(0, effectiveLimitSec - item.usedSec);
              const redemptionsUsed = snapshot.coinRedemptionsToday?.[item.packageName] || 0;
              const canSpendCoins =
                !isBlocked &&
                remainingSec === 0 &&
                !snapshot.activeFocusSession &&
                !snapshot.clockTampered &&
                goldCoins >= GOLD_COIN_EXCHANGE_COST &&
                redemptionsUsed < 5;

              return (
                <View
                  key={item.packageName}
                  style={[
                    styles.appRow,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                  ]}
                >
                  <AppAvatar name={item.name} iconUri={item.icon} size={34} />
                  <View style={{ flex: 1 }}>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.appName, { color: colors.textPrimary }]} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text
                        style={[
                          styles.appStatus,
                          {
                            color:
                              isBlocked || remainingSec === 0
                                ? colors.dangerText
                                : colors.primaryText,
                          },
                        ]}
                      >
                        {isBlocked
                          ? 'Blocked'
                          : remainingSec === 0
                            ? 'Time up'
                            : `${formatDurationShort(remainingSec)} left`}
                      </Text>
                    </View>
                    <View style={{ marginTop: 6 }}>
                      <ProgressBar
                        progress={progress}
                        height={6}
                        color={
                          isBlocked || remainingSec === 0 ? colors.danger : colors.primary
                        }
                      />
                    </View>
                    <View style={[styles.rowBetween, { marginTop: 4 }]}>
                      <Text
                        style={[
                          styles.microSub,
                          { color: colors.textMuted, marginTop: 0, flex: 1, marginRight: 8 },
                        ]}
                      >
                        {isBlocked
                          ? 'Strictly blocked today'
                          : `${formatDurationShort(item.usedSec)} used of ${formatMinutesLabel(Math.round(effectiveLimitSec / 60))}${bonusSec > 0 ? ` (+${Math.round(bonusSec / 60)}m coin)` : ''}`}
                      </Text>
                      {canSpendCoins && (
                        <TouchableOpacity
                          onPress={() => handleRedeemExtraMinute(item.packageName, item.name)}
                          activeOpacity={0.75}
                          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                          style={{
                            flexShrink: 0,
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 999,
                            backgroundColor: colors.warningSoft,
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.warningText }}>
                            +1m ({GOLD_COIN_EXCHANGE_COST} Coins)
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                </View>
              );
            })}
          </Card>
        )}
      </ScrollView>

      {/* Instant Focus Lock Modal */}
      <Modal
        visible={quickLockOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setQuickLockOpen(false)}
      >
        <Pressable
          style={[styles.modalScrim, { backgroundColor: colors.scrim }]}
          onPress={() => setQuickLockOpen(false)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              styles.modalSheet,
              {
                backgroundColor: colors.surfaceElevated,
                paddingBottom: Math.max(insets.bottom, 20) + 12,
              },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              Instant Focus Lock
            </Text>
            <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 4, marginBottom: 16 }]}>
              Type or roll any duration. Your selected distracting apps will lock strictly until the timer finishes.
            </Text>

            <TimeDurationPicker
              fields={[
                { key: 'hours', label: 'Hours', value: qlHours, min: 0, max: 12 },
                { key: 'minutes', label: 'Minutes', value: qlMinutes, min: 0, max: 59 },
                { key: 'seconds', label: 'Seconds', value: qlSeconds, min: 0, max: 59, step: 10 },
              ]}
              onChange={(key, val) => {
                if (key === 'hours') setQlHours(val);
                if (key === 'minutes') setQlMinutes(val);
                if (key === 'seconds') setQlSeconds(val);
              }}
            />

            <View style={[styles.rowStart, { marginTop: 18, gap: 10 }]}>
              <Button
                title="Cancel"
                variant="outline"
                onPress={() => setQuickLockOpen(false)}
                style={{ flex: 1 }}
              />
              <Button
                title="Lock Now"
                loading={startingQuick}
                onPress={handleStartQuickLock}
                style={{ flex: 1.4 }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32 },
  gap: { marginBottom: 14 },
  greetingBlock: { marginTop: 4, marginBottom: 18 },
  greeting: { fontSize: 30, lineHeight: 36, letterSpacing: -0.5 },
  greetingSub: { fontSize: 14, marginTop: 4, lineHeight: 20 },
  shieldChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  shieldChipText: { fontSize: 12, fontWeight: '600' },
  updateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 20,
    marginBottom: 14,
  },
  bannerTitle: { fontSize: 14, fontWeight: '600' },
  bannerSub: { fontSize: 12, marginTop: 2 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18 },
  timerPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  timerPillText: { fontSize: 12, fontWeight: '700' },
  linkText: { fontSize: 13, fontWeight: '600' },
  countdownMono: { fontSize: 20, fontWeight: '700' },
  metricsRow: { flexDirection: 'row', gap: 10 },
  metricTile: {
    flex: 1,
    borderRadius: 20,
    paddingVertical: 13,
    paddingHorizontal: 10,
    gap: 5,
  },
  metricValue: { fontSize: 17, fontWeight: '700', marginTop: 2 },
  metricLabel: { fontSize: 12 },
  quickRow: { flexDirection: 'row', gap: 10 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  sectionTitle: { fontSize: 16, fontWeight: '600' },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 6,
  },
  appName: { fontSize: 14, fontWeight: '600', flex: 1, marginRight: 8 },
  appStatus: { fontSize: 12, fontWeight: '600' },
  microSub: { fontSize: 11, marginTop: 4 },
  modalScrim: { flex: 1, justifyContent: 'flex-end' },
  modalSheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 22,
    paddingBottom: 32,
  },
  modalTitle: { fontSize: 20, fontWeight: '600' },
});
